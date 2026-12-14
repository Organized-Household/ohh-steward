/**
 * S11.7 CSV import: reads a file written to the template (DIP-S11.7 B-2), checks each row (B-3,
 * B-4) and saves the good rows in one insert (D-1). Nothing in the file is ever run: it is read as
 * text, split into fields and checked. The template's columns live in TEMPLATE_COLUMNS only, so a
 * change from the owner is one edit here.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeName, type Category } from './categories';
import { AMOUNT_MAX, formatSigned } from './money';
import {
  DESCRIPTION_MAX,
  ENTRY_MESSAGES,
  messageFor,
  type Direction,
  type EntryAccount,
  type NewTransactionRow,
} from './transactions';

/** The template's columns, in order (B-2). */
export const TEMPLATE_COLUMNS = ['date', 'description', 'amount', 'type', 'category'] as const;

/** The words the type column takes, in any capital letters. */
export const TYPE_WORDS: Readonly<Record<string, Direction>> = { spent: 'expense', in: 'income' };

/** The Import screen's address (B-5: parents, from the menu). */
export const IMPORT_PATH = '/import';

export const IMPORT_ROWS_MAX = 200;
export const IMPORT_BYTES_MAX = 100 * 1024;

/** The template file's text: the header and two invented rows (also in documentation/). */
export const TEMPLATE_TEXT = [
  TEMPLATE_COLUMNS.join(','),
  '2026-12-01,Groceries,54.20,spent,Food',
  '2026-12-02,"Birthday money, from Grandma",20.00,in,',
].join('\n');

export const IMPORT_TEXT = {
  title: 'Import',
  intro: 'Add many entries at once from a CSV file written to the template.',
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
  noCategory: 'No category',
  cancel: 'Cancel',
  adding: 'Adding…',
} as const;

/** Why a whole file is refused (B-3). */
export const FILE_MESSAGES = {
  header: `The first row must be the template's columns: ${TEMPLATE_COLUMNS.join(',')}.`,
  notText: 'This file isn’t a text CSV file.',
  tooBig: 'This file is over 100 KB. Split it into smaller files.',
  tooManyRows: `This file has more than ${IMPORT_ROWS_MAX} rows. Split it into smaller files.`,
  empty: 'This file has no rows to add.',
  quotes: 'A quote in this file is never closed, so it can’t be read.',
} as const;

/** Why one row is refused (B-3). */
export const ROW_REASONS = {
  fieldCount: `It doesn’t have ${TEMPLATE_COLUMNS.length} columns.`,
  quotes: 'Its quotes don’t match the template.',
  formula: 'It starts a field with = + - @ or a tab, which could be a formula.',
  digits: 'It looks like an account or card number.',
  date: 'The date isn’t a real date written as YYYY-MM-DD.',
  futureDate: 'The date is after today.',
  description: `The description must be 1 to ${DESCRIPTION_MAX} characters.`,
  amount: 'The amount must be a number like 54.20, with no sign, symbol or commas.',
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
  categoryId: string | null;
  /** The category the file named that the household doesn't have (B-4); the row saves with none. */
  unknownCategory: string | null;
}

export interface RefusedRow {
  line: number;
  reason: string;
}

export type ImportRead = { ok: false; message: string } | { ok: true; drafts: ImportDraft[]; refused: RefusedRow[] };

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

/** The template's amount: digits, then at most 2 decimals after a dot; no sign, symbol or commas. */
export function readTemplateAmount(text: string): { ok: true; value: number } | { ok: false; reason: string } {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, reason: ROW_REASONS.amount };
  const value = Number(text);
  if (!(value > 0) || value > AMOUNT_MAX) return { ok: false, reason: ROW_REASONS.amountRange };
  return { ok: true, value };
}

const nameKey = (name: string) => normalizeName(name).toLowerCase();

function checkRow(
  record: RawRecord,
  categories: readonly Category[],
  today: string,
): { draft: ImportDraft } | { refused: RefusedRow } {
  const refuse = (reason: string) => ({ refused: { line: record.line, reason } });
  if (record.fields.length !== TEMPLATE_COLUMNS.length) return refuse(ROW_REASONS.fieldCount);
  if (record.badQuotes) return refuse(ROW_REASONS.quotes);
  if (record.fields.some((f) => looksLikeFormula(f.raw))) return refuse(ROW_REASONS.formula);

  const [date = '', description = '', amountText = '', typeText = '', categoryText = ''] = record.fields.map((f) => f.raw.trim());
  if (looksLikeAccountNumber(description) || looksLikeAccountNumber(categoryText)) return refuse(ROW_REASONS.digits);
  if (!isRealDate(date)) return refuse(ROW_REASONS.date);
  if (date > today) return refuse(ROW_REASONS.futureDate);
  if (description.length < 1 || description.length > DESCRIPTION_MAX) return refuse(ROW_REASONS.description);
  const amount = readTemplateAmount(amountText);
  if (!amount.ok) return refuse(amount.reason);
  const direction = TYPE_WORDS[typeText.toLowerCase()];
  if (!direction) return refuse(ROW_REASONS.type);

  let categoryId: string | null = null;
  let unknownCategory: string | null = null;
  if (categoryText !== '') {
    const match = categories.find((c) => nameKey(c.name) === categoryText.toLowerCase());
    if (match) categoryId = match.id;
    else unknownCategory = categoryText;
  }
  return {
    draft: {
      line: record.line,
      occurredOn: date,
      description,
      amount: amount.value,
      direction,
      categoryId,
      unknownCategory,
    },
  };
}

/**
 * Reads the file's text into drafts and refused rows (D-2), or refuses the whole file (B-3).
 * `categories` are the household's live categories; `today` is the household's date (YYYY-MM-DD).
 */
export function readImportFile(text: string, categories: readonly Category[], today: string): ImportRead {
  if (text.includes('\u0000') || text.includes('�')) return { ok: false, message: FILE_MESSAGES.notText };
  if (utf8Bytes(text) > IMPORT_BYTES_MAX) return { ok: false, message: FILE_MESSAGES.tooBig };
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const records = splitCsv(body);
  if (!records) return { ok: false, message: FILE_MESSAGES.quotes };
  const rows = records.filter((r) => !isBlank(r));
  const [header, ...data] = rows;
  if (!header) return { ok: false, message: FILE_MESSAGES.empty };
  const names = header.fields.map((f) => f.raw.trim().toLowerCase());
  if (names.length !== TEMPLATE_COLUMNS.length || names.some((n, i) => n !== TEMPLATE_COLUMNS[i])) {
    return { ok: false, message: FILE_MESSAGES.header };
  }
  if (data.length === 0) return { ok: false, message: FILE_MESSAGES.empty };
  if (data.length > IMPORT_ROWS_MAX) return { ok: false, message: FILE_MESSAGES.tooManyRows };

  const drafts: ImportDraft[] = [];
  const refused: RefusedRow[] = [];
  for (const record of data) {
    const result = checkRow(record, categories, today);
    if ('draft' in result) drafts.push(result.draft);
    else refused.push(result.refused);
  }
  return { ok: true, drafts, refused };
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

/** "Add 12 entries". */
export function addLabel(count: number): string {
  return `Add ${plural(count, 'entry', 'entries')}`;
}

/** The category a draft will be saved with, as the preview shows it (B-4). */
export function draftCategoryLabel(draft: ImportDraft, categories: readonly Category[]): string {
  if (draft.unknownCategory !== null) return `${IMPORT_TEXT.noCategory} (${draft.unknownCategory} isn’t a category)`;
  if (draft.categoryId === null) return IMPORT_TEXT.noCategory;
  return categories.find((c) => c.id === draft.categoryId)?.name ?? IMPORT_TEXT.noCategory;
}

/** The amount with its sign, as the preview shows it. */
export function draftAmountLabel(draft: ImportDraft, currency: string, locale?: string): string {
  return formatSigned(draft.amount, currency, draft.direction === 'income', locale);
}

/** "Row 5: It starts a field with = …" */
export function refusedLabel(row: RefusedRow): string {
  return `Row ${row.line}: ${row.reason}`;
}

// --- Saving ----------------------------------------------------------------------------------

/** The rows to insert: only the columns the phone may send, into the account picked (AC1). */
export function toImportRows(account: EntryAccount, drafts: readonly ImportDraft[]): NewTransactionRow[] {
  return drafts.map((d) => ({
    household_id: account.householdId,
    budget_id: account.budgetId,
    balance_record_id: account.id,
    category_id: d.categoryId,
    direction: d.direction,
    amount: d.amount,
    description: d.description,
    occurred_on: d.occurredOn,
  }));
}

type DbError = { code?: string; message?: string };

/** The one call this file makes; the Supabase client provides it. */
export interface ImportClient {
  from(table: 'transactions'): {
    insert(values: NewTransactionRow[]): PromiseLike<{ data: unknown; error: DbError | null }>;
  };
}

/** The app's Supabase client, seen through the one call this file makes. */
export function asImportClient(client: SupabaseClient): ImportClient {
  return client as unknown as ImportClient;
}

export type ImportResult = { ok: true; added: number } | { ok: false; message: string; reload?: boolean };

/**
 * Saves every good row in one insert (D-1). One insert is one statement, so either every row is
 * saved or none is, and a refusal says so.
 */
export async function importEntries(
  client: ImportClient,
  account: EntryAccount,
  drafts: readonly ImportDraft[],
): Promise<ImportResult> {
  if (drafts.length === 0) return { ok: false, message: FILE_MESSAGES.empty };
  try {
    const { error } = await client.from('transactions').insert(toImportRows(account, drafts));
    if (error) return { ok: false, message: messageFor(error), reload: error.code === '23503' };
    return { ok: true, added: drafts.length };
  } catch {
    return { ok: false, message: ENTRY_MESSAGES.failed };
  }
}
