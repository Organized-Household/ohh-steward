/**
 * S11.7 CSV import: reads a file written to the template (DIP-S11.7 B-2), checks each row (B-3)
 * and adds the good rows to the household's review list in one insert (STEW-140 D-3), where a
 * parent picks categories and approves them (lib/import-review.ts). Nothing in the file is ever
 * run: it is read as text, split into fields and checked. The template's columns live in
 * TEMPLATE_COLUMNS only, so a change from the owner is one edit here.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { AMOUNT_MAX, formatSigned } from './money';
import {
  DESCRIPTION_MAX,
  ENTRY_MESSAGES,
  messageFor,
  type Direction,
  type EntryAccount,
} from './transactions';

/**
 * The template's columns, in order (B-2; STEW-140 D-1: no category column, categories are picked in
 * review). STEW-169 (owner, Dec 18): no type column; the amount's sign says which way the money went,
 * as banks write it: "-" is spent, no sign or "+" is money in.
 */
export const TEMPLATE_COLUMNS = ['date', 'description', 'amount'] as const;

/** The first template, with a type column (S11.7). Files written to it are still read. */
export const LEGACY_COLUMNS = ['date', 'description', 'amount', 'type'] as const;

/** The words the type column takes, in any capital letters. */
export const TYPE_WORDS: Readonly<Record<string, Direction>> = { spent: 'expense', in: 'income' };

/** The Import screen's address (B-5: parents, from the menu). */
export const IMPORT_PATH = '/import';

export const IMPORT_ROWS_MAX = 200;
export const IMPORT_BYTES_MAX = 100 * 1024;

/** The template file's text: the header and two invented rows (also in documentation/). */
export const TEMPLATE_TEXT = [
  TEMPLATE_COLUMNS.join(','),
  '2026-12-01,Groceries,-54.20',
  '2026-12-02,"Birthday money, from Grandma",20.00',
].join('\n');

export const IMPORT_TEXT = {
  title: 'Import',
  intro: 'Add many entries at once from a CSV file written to the template. The rows wait in a review list until you approve them.',
  /** STEW-179 (owner, Dec 20): how to bring in a Google Sheet; no Drive button. */
  driveHelp:
    'From Google Sheets: save the sheet as a CSV file in Google Drive (on a computer, File > Download > Comma-separated values, then upload it to Drive). Then tap Pick a file and choose Drive.',
  pickFile: 'Pick a file',
  pickAnother: 'Pick another file',
  pickFailed: 'Couldn’t open your files. Try again.',
  readFailed: 'Couldn’t read that file. Try again.',
  fileLine: (name: string) => `File: ${name}`,
  chooseBudget: 'Choose a budget',
  templateHeading: 'The template',
  templateColumns: `Columns: ${TEMPLATE_COLUMNS.join(', ')}`,
  shareTemplate: 'Share template',
  shareFailed: 'Couldn’t open sharing. Try again.',
  account: 'Add to',
  cancel: 'Cancel',
  adding: 'Adding…',
  /** STEW-176: asked when no date in the file shows which comes first, the month or the day. */
  dateQuestion: 'Which way are the dates in this file written?',
  dateExample: (example: string) => `For example, ${example} is:`,
  monthFirstOption: (inWords: string) => `Month/Day/Year (${inWords})`,
  dayFirstOption: (inWords: string) => `Day/Month/Year (${inWords})`,
  /** Shown above the preview once the person picked, with a way to change the pick. */
  dateOrderLine: (order: DateOrder) =>
    order === 'month-first' ? 'Dates read as Month/Day/Year.' : 'Dates read as Day/Month/Year.',
  dateOrderChange: 'Change',
} as const;

/** Why a whole file is refused (B-3). */
export const FILE_MESSAGES = {
  header: `The first row must be the template's columns: ${TEMPLATE_COLUMNS.join(',')}.`,
  notText: 'This file isn’t a text CSV file.',
  tooBig: 'This file is over 100 KB. Split it into smaller files.',
  tooManyRows: `This file has more than ${IMPORT_ROWS_MAX} rows. Split it into smaller files.`,
  empty: 'This file has no rows to add.',
  quotes: 'A quote in this file is never closed, so it can’t be read.',
  mixedDates: 'Some dates in this file put the day first and others put the month first, so they can’t be read safely.',
} as const;

/** Why one row is refused (B-3). */
export const ROW_REASONS = {
  fieldCount: `It doesn’t have ${TEMPLATE_COLUMNS.length} columns.`,
  fieldCountLegacy: `It doesn’t have ${LEGACY_COLUMNS.length} columns.`,
  quotes: 'Its quotes don’t match the template.',
  formula: 'It starts a field with = + - @ or a tab, which could be a formula.',
  digits: 'It looks like an account or card number.',
  date: 'The date isn’t a real date, like 2026-12-01 or 12/01/2026.',
  futureDate: 'The date is after today.',
  description: `The description must be 1 to ${DESCRIPTION_MAX} characters.`,
  amount: 'The amount must be a number like 54.20, with no sign, symbol or commas.',
  signedAmount: 'The amount must be a number like -54.20 for spending or 20.00 for money in, with no symbol or commas.',
  amountRange: `The amount must be more than 0 and at most ${AMOUNT_MAX.toLocaleString('en-US')}.`,
  type: 'The type must be spent or in.',
} as const;

/** A row ready to save. `line` is its line in the file (the header is line 1). */
export interface ImportDraft {
  line: number;
  occurredOn: string;
  description: string;
  amount: number;
  direction: Direction;
}

export interface RefusedRow {
  line: number;
  reason: string;
}

/** STEW-176: which number comes first in a date like 03/04/2026. */
export type DateOrder = 'month-first' | 'day-first';

/**
 * How the file's dates were read (STEW-176): the order used, and whether the person picked it because
 * the file couldn't show it. Null when no date in the file puts the day or month first.
 */
export interface DateReading {
  order: DateOrder;
  /** True when the person picked the order, so the review can offer to switch it. */
  picked: boolean;
}

export type ImportRead =
  | { ok: false; message: string; dateQuestion?: DateQuestion }
  | { ok: true; drafts: ImportDraft[]; refused: RefusedRow[]; dates: DateReading | null };

// --- Reading the text ----------------------------------------------------------------------

interface RawRecord {
  line: number;
  fields: { raw: string; quoted: boolean }[];
  badQuotes: boolean;
}

/** The file's size in UTF-8 bytes, without needing TextEncoder. */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * Splits CSV text into records: commas between fields, a field may be in double quotes (a doubled
 * quote inside is one quote, and a quoted field may hold commas and line breaks), lines end in LF
 * or CRLF. Returns null when a quote is never closed.
 */
export function splitCsv(text: string): RawRecord[] | null {
  const records: RawRecord[] = [];
  let line = 1;
  let record: RawRecord = { line, fields: [], badQuotes: false };
  let field = '';
  let quoted = false;
  let inQuotes = false;
  let afterQuote = false;
  let fieldStarted = false;

  const endField = () => {
    record.fields.push({ raw: field, quoted });
    field = '';
    quoted = false;
    afterQuote = false;
    fieldStarted = false;
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = { line, fields: [], badQuotes: false };
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        if (ch === '\n') line += 1;
        field += ch;
      }
      continue;
    }
    if (ch === ',') {
      endField();
      continue;
    }
    if (ch === '\r' && text[i + 1] === '\n') continue;
    if (ch === '\n') {
      line += 1;
      endRecord();
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      quoted = true;
      fieldStarted = true;
      continue;
    }
    if (afterQuote || ch === '"') record.badQuotes = true;
    field += ch;
    fieldStarted = true;
  }
  if (inQuotes) return null;
  // The last line, unless the file ended with a line break.
  if (fieldStarted || record.fields.length > 0 || field !== '') endRecord();
  return records;
}

const isBlank = (r: RawRecord) => {
  const only = r.fields.length === 1 ? r.fields[0] : undefined;
  return only !== undefined && !only.quoted && only.raw.trim() === '';
};

// --- Checking a row --------------------------------------------------------------------------

/** A field that a spreadsheet could run as a formula (B-3). Tested before and after trimming. */
export function looksLikeFormula(raw: string): boolean {
  if (raw.startsWith('\t') || raw.startsWith('\r')) return true;
  return /^[=+\-@]/.test(raw.trim());
}

/** Eight or more digits in a row, also when split by spaces or dashes (B-3, PIB C8). */
export function looksLikeAccountNumber(text: string): boolean {
  return /\d{8,}/.test(text.replace(/[\s-]/g, ''));
}

/** A real date written as YYYY-MM-DD. */
export function isRealDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= days;
}

// --- Dates in other formats (STEW-176) ------------------------------------------------------

/** Year first: 2026-12-01, 2026/12/1, 2026.12.01 (one separator throughout). */
const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/;
/**
 * Day or month first: 12/01/2026, 1-12-2026, 01.12.2026. A 2-digit year only with / or . (12/01/26),
 * so a short year-first date like 26-12-01 is never read as the 26th.
 */
const PART_FIRST = /^(\d{1,2})(?:([-/.])(\d{1,2})\2(\d{4})|([/.])(\d{1,2})\5(\d{2}))$/;

/** The two leading numbers of a day-or-month-first date, or null for any other text. */
function leadingParts(text: string): { first: number; second: number; year: number } | null {
  const m = PART_FIRST.exec(text);
  if (!m) return null;
  const first = Number(m[1]);
  if (m[4] !== undefined) return { first, second: Number(m[3]), year: Number(m[4]) };
  return { first, second: Number(m[6]), year: 2000 + Number(m[7]) };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD when the parts make a real date, else null. */
function realDate(year: number, month: number, day: number): string | null {
  const text = `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
  return isRealDate(text) ? text : null;
}

/**
 * Reads one date as YYYY-MM-DD, or null when it isn't a real date. A day-or-month-first date takes
 * the file's order (decided once for the whole file by dateOrderFor), never a guess per row.
 */
export function readDate(text: string, order: DateOrder): string | null {
  const y = YEAR_FIRST.exec(text);
  if (y) return realDate(Number(y[1]), Number(y[3]), Number(y[4]));
  const parts = leadingParts(text);
  if (!parts) return null;
  return order === 'month-first'
    ? realDate(parts.year, parts.first, parts.second)
    : realDate(parts.year, parts.second, parts.first);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "March 4, 2026" for a YYYY-MM-DD date, in words, so the two readings can't be confused. */
export function dateInWords(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** The question asked when the file can't show its date order (STEW-176, owner Dec 20). */
export interface DateQuestion {
  /** A date from the file, as written. */
  example: string;
  /** That date read month first, then day first, in words. */
  monthFirst: string;
  dayFirst: string;
}

/**
 * Looks at every day-or-month-first date in the file to decide its order once (STEW-176). A first
 * number over 12 in any date means day first; a second number over 12 means month first. When no date
 * settles it and the two readings differ for some date, the person is asked ('ask', with that date).
 * Dates pointing both ways: 'mixed'. Null when no date puts the day or month first.
 */
export function dateOrderFor(
  dates: readonly string[],
): { kind: 'clear'; order: DateOrder } | { kind: 'ask'; question: DateQuestion } | { kind: 'mixed' } | null {
  let dayFirst = false;
  let monthFirst = false;
  let any = false;
  let example: { text: string; parts: { first: number; second: number; year: number } } | null = null;
  for (const text of dates) {
    const parts = leadingParts(text);
    // A date that is no date either way (13/13/2026) says nothing about the order; its row is refused.
    if (!parts || (parts.first > 12 && parts.second > 12)) continue;
    any = true;
    if (parts.first > 12) dayFirst = true;
    if (parts.second > 12) monthFirst = true;
    if (!example && parts.first !== parts.second && parts.first <= 12 && parts.second <= 12) example = { text, parts };
  }
  if (!any) return null;
  if (dayFirst && monthFirst) return { kind: 'mixed' };
  if (dayFirst) return { kind: 'clear', order: 'day-first' };
  if (monthFirst) return { kind: 'clear', order: 'month-first' };
  // Every date reads the same both ways (like 05/05/2026), so there's nothing to ask.
  if (!example) return { kind: 'clear', order: 'month-first' };
  const { first, second, year } = example.parts;
  return {
    kind: 'ask',
    question: {
      example: example.text,
      monthFirst: dateInWords(realDate(year, first, second)!),
      dayFirst: dateInWords(realDate(year, second, first)!),
    },
  };
}

/** The template's amount: digits, then at most 2 decimals after a dot; no sign, symbol or commas. */
export function readTemplateAmount(text: string): { ok: true; value: number } | { ok: false; reason: string } {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, reason: ROW_REASONS.amount };
  const value = Number(text);
  if (!(value > 0) || value > AMOUNT_MAX) return { ok: false, reason: ROW_REASONS.amountRange };
  return { ok: true, value };
}

/** STEW-169: a bank's signed amount: "-" is spent, no sign or "+" is money in; at most 2 decimals. */
const SIGNED_AMOUNT = /^[+-]?\d+(\.\d{1,2})?$/;
export function readSignedAmount(
  text: string,
): { ok: true; value: number; direction: Direction } | { ok: false; reason: string } {
  if (!SIGNED_AMOUNT.test(text)) return { ok: false, reason: ROW_REASONS.signedAmount };
  const unsigned = readTemplateAmount(text.replace(/^[+-]/, ''));
  if (!unsigned.ok) return unsigned;
  return { ok: true, value: unsigned.value, direction: text.startsWith('-') ? 'expense' : 'income' };
}

/**
 * STEW-169: a description with commas and no quotes, as banks write it, spills into extra fields.
 * The date is always first and the amount (and type) always last, so the fields between them are
 * joined back with commas. Only unquoted fields are joined; anything else keeps the count check.
 */
function joinDescription(record: RawRecord, columns: number): RawRecord['fields'] | null {
  const fields = record.fields;
  if (fields.length === columns) return fields;
  if (fields.length < columns) return null;
  const tail = columns - 2;
  const middle = fields.slice(1, fields.length - tail);
  if (middle.some((f) => f.quoted)) return null;
  // A whole number just before the amount may be an amount split by a decimal comma ("12,50"):
  // refuse rather than guess, so 12,50 is never read as 50.
  if (/^\s*[+-]?\d+\s*$/.test(middle[middle.length - 1]!.raw)) return null;
  return [fields[0]!, { raw: middle.map((f) => f.raw).join(','), quoted: false }, ...fields.slice(fields.length - tail)];
}

function checkRow(
  record: RawRecord,
  today: string,
  legacy: boolean,
  order: DateOrder,
): { draft: ImportDraft } | { refused: RefusedRow } {
  const refuse = (reason: string) => ({ refused: { line: record.line, reason } });
  const columns = legacy ? LEGACY_COLUMNS.length : TEMPLATE_COLUMNS.length;
  const fields = joinDescription(record, columns);
  if (!fields) return refuse(legacy ? ROW_REASONS.fieldCountLegacy : ROW_REASONS.fieldCount);
  if (record.badQuotes) return refuse(ROW_REASONS.quotes);
  // A signed amount isn't a formula (STEW-169): it is read as a number and never stored as text.
  if (fields.some((f, i) => looksLikeFormula(f.raw) && !(i === 2 && !legacy && SIGNED_AMOUNT.test(f.raw.trim())))) {
    return refuse(ROW_REASONS.formula);
  }

  const [dateText = '', description = '', amountText = '', typeText = ''] = fields.map((f) => f.raw.trim());
  if (looksLikeAccountNumber(description)) return refuse(ROW_REASONS.digits);
  const date = readDate(dateText, order);
  if (!date) return refuse(ROW_REASONS.date);
  if (date > today) return refuse(ROW_REASONS.futureDate);
  if (description.length < 1 || description.length > DESCRIPTION_MAX) return refuse(ROW_REASONS.description);
  let direction: Direction | undefined;
  let amount: { ok: true; value: number } | { ok: false; reason: string };
  if (legacy) {
    amount = readTemplateAmount(amountText);
    if (!amount.ok) return refuse(amount.reason);
    direction = TYPE_WORDS[typeText.toLowerCase()];
    if (!direction) return refuse(ROW_REASONS.type);
  } else {
    const signed = readSignedAmount(amountText);
    if (!signed.ok) return refuse(signed.reason);
    amount = signed;
    direction = signed.direction;
  }
  return {
    draft: {
      line: record.line,
      occurredOn: date,
      description,
      amount: amount.value,
      direction,
    },
  };
}

/**
 * Reads the file's text into drafts and refused rows (D-2), or refuses the whole file (B-3).
 * `today` is the household's date (YYYY-MM-DD). `order` is the person's pick when the file's dates
 * could be read either way (STEW-176); a file whose dates show their order ignores it.
 */
export function readImportFile(text: string, today: string, order: DateOrder | null = null): ImportRead {
  if (text.includes('\u0000') || text.includes('�')) return { ok: false, message: FILE_MESSAGES.notText };
  if (utf8Bytes(text) > IMPORT_BYTES_MAX) return { ok: false, message: FILE_MESSAGES.tooBig };
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const records = splitCsv(body);
  if (!records) return { ok: false, message: FILE_MESSAGES.quotes };
  const rows = records.filter((r) => !isBlank(r));
  const [header, ...data] = rows;
  if (!header) return { ok: false, message: FILE_MESSAGES.empty };
  const names = header.fields.map((f) => f.raw.trim().toLowerCase());
  const matches = (columns: readonly string[]) => names.length === columns.length && names.every((n, i) => n === columns[i]);
  const legacy = matches(LEGACY_COLUMNS);
  if (!legacy && !matches(TEMPLATE_COLUMNS)) return { ok: false, message: FILE_MESSAGES.header };
  if (data.length === 0) return { ok: false, message: FILE_MESSAGES.empty };
  if (data.length > IMPORT_ROWS_MAX) return { ok: false, message: FILE_MESSAGES.tooManyRows };

  const found = dateOrderFor(data.map((r) => r.fields[0]?.raw.trim() ?? ''));
  if (found?.kind === 'mixed') return { ok: false, message: FILE_MESSAGES.mixedDates };
  // Owner (Dec 20): when the whole file can't show the order, ask; never guess.
  if (found?.kind === 'ask' && !order) {
    return { ok: false, message: IMPORT_TEXT.dateQuestion, dateQuestion: found.question };
  }
  const dates: DateReading | null =
    found === null ? null : found.kind === 'clear' ? { order: found.order, picked: false } : { order: order!, picked: true };

  const drafts: ImportDraft[] = [];
  const refused: RefusedRow[] = [];
  for (const record of data) {
    const result = checkRow(record, today, legacy, dates?.order ?? 'month-first');
    if ('draft' in result) drafts.push(result.draft);
    else refused.push(result.refused);
  }
  return { ok: true, drafts, refused, dates };
}

/** React Native's Share.share, or a stand-in in tests. */
export type Sharer = (content: { message: string; title?: string }) => Promise<unknown>;

/**
 * Opens the phone's share sheet with the template's text, so a parent can send it to mail, notes or
 * files (no clipboard module needed). Returns false when the sheet couldn't open.
 */
export async function shareTemplate(share: Sharer): Promise<boolean> {
  try {
    await share({ message: TEMPLATE_TEXT, title: 'steward-import-template.csv' });
    return true;
  } catch {
    return false;
  }
}

// --- Picking the file (B-1 (a)) ------------------------------------------------------------

/** The kinds of file the picker offers. Phones label CSV files in several ways; the header check decides. */
export const IMPORT_FILE_TYPES = [
  'text/csv',
  'text/comma-separated-values',
  'application/csv',
  'text/plain',
  'application/vnd.ms-excel',
] as const;

/** A file the person picked: the app's own copy of it, its name, and its size when the phone knows it. */
export interface PickedFile {
  uri: string;
  name: string;
  size: number | null;
}

/** The phone's file picker and file reading (lib/import-files.ts), or a stand-in in tests. */
export interface ImportFiles {
  /** Opens the picker; null when the person backs out. */
  pick(): Promise<PickedFile | null>;
  /** The copy's size in bytes, or null when it can't be told. */
  size(uri: string): number | null;
  /** The copy's text. */
  text(uri: string): Promise<string>;
  /** Removes the app's copy once it has been read (or couldn't be). */
  remove(uri: string): void;
}

export type PickResult =
  | { status: 'canceled' }
  | { status: 'refused'; message: string }
  | { status: 'read'; name: string; text: string };

/**
 * Opens the picker and reads the picked file as text. A file over the size limit is refused before it
 * is read. The app's copy is removed afterwards either way, so the file's rows stay only on the screen.
 */
export async function pickImportFile(files: ImportFiles): Promise<PickResult> {
  let picked: PickedFile | null;
  try {
    picked = await files.pick();
  } catch {
    return { status: 'refused', message: IMPORT_TEXT.pickFailed };
  }
  if (!picked) return { status: 'canceled' };
  try {
    const size = picked.size ?? files.size(picked.uri);
    if (size !== null && size > IMPORT_BYTES_MAX) return { status: 'refused', message: FILE_MESSAGES.tooBig };
    const text = await files.text(picked.uri);
    return { status: 'read', name: picked.name, text };
  } catch {
    return { status: 'refused', message: IMPORT_TEXT.readFailed };
  } finally {
    try {
      files.remove(picked.uri);
    } catch {
      // A copy left in the app's cache is cleared by the phone; nothing to tell the person.
    }
  }
}

// --- The preview's words ---------------------------------------------------------------------

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 rows to add, 2 refused" (D-3). */
export function countLine(read: { drafts: readonly unknown[]; refused: readonly unknown[] }): string {
  const add = plural(read.drafts.length, 'row to add', 'rows to add');
  return read.refused.length > 0 ? `${add}, ${read.refused.length} refused` : add;
}

/** "Add 12 rows to the review list" (STEW-140 D-3). */
export function addLabel(count: number): string {
  return `Add ${plural(count, 'row', 'rows')} to the review list`;
}

/** The amount with its sign, as the preview shows it. */
export function draftAmountLabel(draft: ImportDraft, currency: string, locale?: string): string {
  return formatSigned(draft.amount, currency, draft.direction === 'income', locale);
}

/** "Row 5: It starts a field with = …" */
export function refusedLabel(row: RefusedRow): string {
  return `Row ${row.line}: ${row.reason}`;
}

// --- Saving to the review list (STEW-140 D-3) -------------------------------------------------

/** A review-list row as the phone sends it. The category is picked in review; the database fills in
 * a remembered one and who added the row. */
export interface NewImportRow {
  household_id: string;
  budget_id: string;
  balance_record_id: string;
  direction: Direction;
  amount: number;
  description: string;
  occurred_on: string;
}

/** The rows to insert: only the columns the phone may send, into the account picked (AC1). */
export function toImportRows(account: EntryAccount, drafts: readonly ImportDraft[]): NewImportRow[] {
  return drafts.map((d) => ({
    household_id: account.householdId,
    budget_id: account.budgetId,
    balance_record_id: account.id,
    direction: d.direction,
    amount: d.amount,
    description: d.description,
    occurred_on: d.occurredOn,
  }));
}

type DbError = { code?: string; message?: string };

/** The one call this file makes; the Supabase client provides it. */
export interface ImportClient {
  from(table: 'import_rows'): {
    insert(values: NewImportRow[]): PromiseLike<{ data: unknown; error: DbError | null }>;
  };
}

/** The app's Supabase client, seen through the one call this file makes. */
export function asImportClient(client: SupabaseClient): ImportClient {
  return client as unknown as ImportClient;
}

export type ImportResult = { ok: true; added: number } | { ok: false; message: string; reload?: boolean };

/** The review list holds at most this many rows per household (STEW-140 D-2). */
export const REVIEW_ROWS_MAX = 500;

/** Why adding to the review list was refused when the list is full. */
export const LIST_FULL = `The review list holds ${REVIEW_ROWS_MAX} rows. Approve or remove some first.`;

/**
 * Adds every good row to the review list in one insert (STEW-140 D-3). One insert is one
 * statement, so either every row is added or none is, and a refusal says so.
 */
export async function importEntries(
  client: ImportClient,
  account: EntryAccount,
  drafts: readonly ImportDraft[],
): Promise<ImportResult> {
  if (drafts.length === 0) return { ok: false, message: FILE_MESSAGES.empty };
  try {
    const { error } = await client.from('import_rows').insert(toImportRows(account, drafts));
    if (error) {
      if ((error.message ?? '').includes('import_list_full')) return { ok: false, message: LIST_FULL };
      return { ok: false, message: messageFor(error), reload: error.code === '23503' };
    }
    return { ok: true, added: drafts.length };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}
