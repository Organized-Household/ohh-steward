import { describe, expect, it, vi } from 'vitest';
import {
  FILE_MESSAGES,
  IMPORT_BYTES_MAX,
  IMPORT_PATH,
  IMPORT_TEXT,
  LIST_FULL,
  IMPORT_ROWS_MAX,
  ROW_REASONS,
  LEGACY_COLUMNS,
  readSignedAmount,
  TEMPLATE_COLUMNS,
  TEMPLATE_TEXT,
  addLabel,
  countLine,
  draftAmountLabel,
  importEntries,
  pickImportFile,
  readDate,
  readImportFile,
  dateInWords,
  dateOrderFor,
  refusedLabel,
  shareTemplate,
  splitCsv,
  toImportRows,
  utf8Bytes,
  type ImportClient,
  type ImportDraft,
  type ImportFiles,
  type PickedFile,
} from './csv-import';
import { formatMoney } from './money';
import { ENTRY_MESSAGES, type EntryAccount } from './transactions';

const TODAY = '2026-12-14';
// Most rows here use the first template (with a type column), which is still read (STEW-169).
const HEADER = LEGACY_COLUMNS.join(',');

const ACCOUNT: EntryAccount = {
  id: 'acct-main',
  householdId: 'hh-1',
  budgetId: 'budget-1',
  name: 'Main spending',
  isMainSpending: true,
  archivedAt: null,
  deletedAt: null,
};

const file = (...rows: string[]) => [HEADER, ...rows].join('\n');

function read(text: string) {
  const result = readImportFile(text, TODAY);
  if (!result.ok) throw new Error(`refused: ${result.message}`);
  return result;
}

function reasonFor(row: string) {
  const result = read(file(row));
  expect(result.drafts).toEqual([]);
  expect(result.refused).toHaveLength(1);
  return result.refused[0]!.reason;
}

describe('TC-11.7-1: a template file gives one draft per row', () => {
  it('reads the date, description, amount and type of each row', () => {
    const result = read(file('2026-12-01,Groceries,54.20,spent', '2026-12-02,Allowance,10,in'));
    expect(result.refused).toEqual([]);
    expect(result.drafts).toEqual([
      {
        line: 2,
        occurredOn: '2026-12-01',
        description: 'Groceries',
        amount: 54.2,
        direction: 'expense',
      },
      {
        line: 3,
        occurredOn: '2026-12-02',
        description: 'Allowance',
        amount: 10,
        direction: 'income',
      },
    ]);
  });

  it('reads the template text it shows', () => {
    const result = read(TEMPLATE_TEXT);
    expect(result.refused).toEqual([]);
    expect(result.drafts.map((d) => d.description)).toEqual(['Groceries', 'Birthday money, from Grandma']);
  });

  it('reads quoted fields with commas and doubled quotes', () => {
    const result = read(file('2026-12-03,"Pizza, Friday",18.50,spent', '2026-12-04,"The ""big"" shop",5,spent'));
    expect(result.drafts.map((d) => d.description)).toEqual(['Pizza, Friday', 'The "big" shop']);
  });

  it('accepts CRLF line endings, a byte-order mark, blank lines and a header in any capitals', () => {
    const text = '﻿Date,Description,AMOUNT,Type\r\n2026-12-01,Bus,3.35,SPENT\r\n\r\n2026-12-02,Gift,20,In\r\n';
    const result = read(text);
    expect(result.refused).toEqual([]);
    expect(result.drafts.map((d) => [d.line, d.description, d.direction])).toEqual([
      [2, 'Bus', 'expense'],
      [4, 'Gift', 'income'],
    ]);
  });

  it('trims spaces around fields', () => {
    const result = read(file(' 2026-12-01 , Lunch , 12.00 , spent '));
    expect(result.drafts[0]!).toMatchObject({ description: 'Lunch', amount: 12 });
  });

  it('accepts today and the amount limits', () => {
    const result = read(file(`${TODAY},Today,0.01,spent`, '2026-12-01,Big,1000000,in', '2024-02-29,Leap day,1.5,spent'));
    expect(result.refused).toEqual([]);
    expect(result.drafts.map((d) => d.amount)).toEqual([0.01, 1_000_000, 1.5]);
  });

  it('sends the account picked and only the columns the phone may send', () => {
    const result = read(file('2026-12-01,Groceries,54.20,spent'));
    const rows = toImportRows(ACCOUNT, result.drafts);
    expect(rows).toEqual([
      {
        household_id: 'hh-1',
        budget_id: 'budget-1',
        balance_record_id: 'acct-main',
        direction: 'expense',
        amount: 54.2,
        description: 'Groceries',
        occurred_on: '2026-12-01',
      },
    ]);
    expect(Object.keys(rows[0]!).sort()).toEqual(
      ['amount', 'balance_record_id', 'budget_id', 'description', 'direction', 'household_id', 'occurred_on'].sort(),
    );
  });

  it('stages every good row in the review list in one insert', async () => {
    const insert = vi.fn().mockResolvedValue({ data: null, error: null });
    const client = { from: vi.fn(() => ({ insert })) } as unknown as ImportClient;
    const result = read(file('2026-12-01,A,1,spent', '2026-12-02,B,2,in'));
    await expect(importEntries(client, ACCOUNT, result.drafts)).resolves.toEqual({ ok: true, added: 2 });
    expect(client.from).toHaveBeenCalledWith('import_rows');
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]![0]).toHaveLength(2);
  });
});

describe('TC-11.7-2: refusing a whole file', () => {
  it('refuses a wrong or missing header', () => {
    expect(readImportFile('date,description,amount,type,category\n2026-12-01,A,1,spent,Food', TODAY)).toEqual({
      ok: false,
      message: FILE_MESSAGES.header,
    });
    expect(readImportFile('2026-12-01,A,1,spent', TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.header });
    expect(readImportFile('date,amount,description,type\n', TODAY)).toEqual({
      ok: false,
      message: FILE_MESSAGES.header,
    });
  });

  it('refuses an empty file or a header with no rows', () => {
    expect(readImportFile('', TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.empty });
    expect(readImportFile(`${HEADER}\n\n`, TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.empty });
  });

  it(`refuses more than ${IMPORT_ROWS_MAX} rows, and takes exactly ${IMPORT_ROWS_MAX}`, () => {
    const rows = Array.from({ length: IMPORT_ROWS_MAX }, (_, i) => `2026-12-01,Row ${i + 1},1,spent`);
    expect(readImportFile(file(...rows), TODAY).ok).toBe(true);
    expect(readImportFile(file(...rows, '2026-12-01,One more,1,spent'), TODAY)).toEqual({
      ok: false,
      message: FILE_MESSAGES.tooManyRows,
    });
  });

  it('refuses a file over 100 KB, counted in UTF-8 bytes', () => {
    expect(utf8Bytes('aé€😀')).toBe(1 + 2 + 3 + 4);
    const big = `${HEADER}\n${'x'.repeat(IMPORT_BYTES_MAX)}`;
    expect(readImportFile(big, TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.tooBig });
  });

  it('refuses a file that isn’t text', () => {
    expect(readImportFile(`${HEADER}\n\u0000\u0001PK`, TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.notText });
    expect(readImportFile(`${HEADER}\n2026-12-01,�,1,spent`, TODAY)).toEqual({
      ok: false,
      message: FILE_MESSAGES.notText,
    });
  });

  it('refuses a quote that is never closed', () => {
    expect(readImportFile(file('2026-12-01,"Open,1,spent'), TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.quotes });
  });
});

describe('TC-11.7-2: refusing a row, with its reason', () => {
  it.each([
    ['=1+1', 'description'],
    ['+15551234', 'description'],
    ['-5', 'description'],
    ['@SUM(A1)', 'description'],
    ['\tTab', 'description'],
    [' =HYPERLINK("x")', 'description'],
  ])('refuses a formula %j in the %s', (value) => {
    const row = `2026-12-01,"${value.replace(/"/g, '""')}",1,spent`;
    expect(reasonFor(row)).toBe(ROW_REASONS.formula);
  });

  it('refuses a formula in the date, amount or type too', () => {
    expect(reasonFor('=TODAY(),A,1,spent')).toBe(ROW_REASONS.formula);
    expect(reasonFor('2026-12-01,A,-1,spent')).toBe(ROW_REASONS.formula);
    expect(reasonFor('2026-12-01,A,1,@spent')).toBe(ROW_REASONS.formula);
    expect(reasonFor('2026-12-01,"\rA",1,spent')).toBe(ROW_REASONS.formula);
  });

  it.each(['Card 4111111111111111', 'Account 1234 5678 9012', 'Ref 1234-5678', '12345678'])(
    'refuses 8 or more digits in the description: %j',
    (description) => {
      expect(reasonFor(`2026-12-01,${description},1,spent`)).toBe(ROW_REASONS.digits);
    },
  );

  it('allows fewer than 8 digits in the description', () => {
    expect(read(file('2026-12-01,Bus 1234567,1,spent')).drafts).toHaveLength(1);
  });

  it.each(['2026-13-01', '2026-02-30', '2025-02-29', '26-12-01', '2026/12-01', '13/13/2026', 'yesterday', ''])('refuses the date %j', (date) => {
    expect(reasonFor(`${date},A,1,spent`)).toBe(ROW_REASONS.date);
  });

  it('refuses a date after today', () => {
    expect(reasonFor('2026-12-15,A,1,spent')).toBe(ROW_REASONS.futureDate);
  });

  it('refuses an empty or too long description', () => {
    expect(reasonFor('2026-12-01,,1,spent')).toBe(ROW_REASONS.description);
    expect(reasonFor('2026-12-01,"   ",1,spent')).toBe(ROW_REASONS.description);
    expect(reasonFor(`2026-12-01,${'a'.repeat(201)},1,spent`)).toBe(ROW_REASONS.description);
    expect(read(file(`2026-12-01,${'a'.repeat(200)},1,spent`)).drafts).toHaveLength(1);
  });

  it.each(['1.234', '"1,234.00"', '$5', '5 CAD', '1e3', '.5', '5.', 'ten', '', '12,50'])('refuses the amount %j', (amount) => {
    const result = read(file(`2026-12-01,A,${amount},spent`));
    expect(result.drafts).toEqual([]);
    expect([ROW_REASONS.amount, ROW_REASONS.fieldCountLegacy]).toContain(result.refused[0]!.reason);
  });

  it('gives the amount reason for a comma-thousands amount in quotes', () => {
    expect(reasonFor('2026-12-01,A,"1,234.00",spent')).toBe(ROW_REASONS.amount);
  });

  it('refuses a zero or too large amount', () => {
    expect(reasonFor('2026-12-01,A,0,spent')).toBe(ROW_REASONS.amountRange);
    expect(reasonFor('2026-12-01,A,0.00,spent')).toBe(ROW_REASONS.amountRange);
    expect(reasonFor('2026-12-01,A,1000000.01,spent')).toBe(ROW_REASONS.amountRange);
  });

  it.each(['expense', 'out', 'income', '', 'spend'])('refuses the type %j', (type) => {
    expect(reasonFor(`2026-12-01,A,1,${type}`)).toBe(ROW_REASONS.type);
  });

  it('refuses a wrong field count', () => {
    expect(reasonFor('2026-12-01,A,1')).toBe(ROW_REASONS.fieldCountLegacy);
    expect(reasonFor('2026-12-01,A,1,spent,Food')).toBe(ROW_REASONS.fieldCountLegacy);
  });

  it('joins a description with commas and no quotes (STEW-169)', () => {
    expect(read(file('2026-12-01,Pizza, Friday,1,spent')).drafts.map((d) => d.description)).toEqual(['Pizza, Friday']);
  });

  it('refuses a row whose quotes don’t match the template', () => {
    expect(reasonFor('2026-12-01,"Pizza"Friday,1,spent')).toBe(ROW_REASONS.quotes);
    expect(reasonFor('2026-12-01,Pi"zza,1,spent')).toBe(ROW_REASONS.quotes);
  });

  it('keeps the good rows and numbers the refused ones by their line in the file', () => {
    const result = read(
      file('2026-12-01,Groceries,54.20,spent', '2026-12-02,=1+1,1,spent', '2026-12-03,Card 4111111111111111,1,spent', '2026-12-04,Bus,3,spent'),
    );
    expect(result.drafts.map((d) => d.line)).toEqual([2, 5]);
    expect(result.refused).toEqual([
      { line: 3, reason: ROW_REASONS.formula },
      { line: 4, reason: ROW_REASONS.digits },
    ]);
  });

  it('counts lines inside a quoted field when numbering rows', () => {
    const result = read(file('2026-12-01,"Two\nlines",1,spent', '2026-12-02,=bad,1,spent'));
    expect(result.drafts[0]!).toMatchObject({ line: 2, description: 'Two\nlines' });
    expect(result.refused).toEqual([{ line: 4, reason: ROW_REASONS.formula }]);
  });

  it('never works out a formula: the text is only read', () => {
    const evil = '2026-12-01,"=cmd|\' /C calc\'!A0",1,spent';
    expect(reasonFor(evil)).toBe(ROW_REASONS.formula);
  });
});

describe('TC-11.7-3: Cancel, leaving and a refusal save nothing', () => {
  const drafts: ImportDraft[] = read(file('2026-12-01,A,1,spent')).drafts;

  it('makes no insert call when there is nothing to add', async () => {
    const insert = vi.fn();
    const client = { from: vi.fn(() => ({ insert })) } as unknown as ImportClient;
    await expect(importEntries(client, ACCOUNT, [])).resolves.toEqual({ ok: false, message: FILE_MESSAGES.empty });
    expect(insert).not.toHaveBeenCalled();
  });

  it('reading a file makes no call at all', () => {
    // readImportFile takes no client: reading, previewing and cancelling can't save anything.
    expect(readImportFile.length).toBe(2);
  });

  it('says so when the database refuses, and asks for a reload for a gone category', async () => {
    const refuse = (error: { code: string; message?: string }) =>
      ({ from: () => ({ insert: () => Promise.resolve({ data: null, error }) }) }) as unknown as ImportClient;
    await expect(importEntries(refuse({ code: '42501' }), ACCOUNT, drafts)).resolves.toEqual({
      ok: false,
      message: ENTRY_MESSAGES.notAllowed,
      reload: false,
    });
    await expect(importEntries(refuse({ code: '23503' }), ACCOUNT, drafts)).resolves.toEqual({
      ok: false,
      message: ENTRY_MESSAGES.gone,
      reload: true,
    });
    await expect(importEntries(refuse({ code: '23514', message: 'import_list_full' }), ACCOUNT, drafts)).resolves.toEqual({
      ok: false,
      message: LIST_FULL,
    });
  });

  it('says so when the call fails', async () => {
    const client = { from: () => ({ insert: () => Promise.reject(new Error('offline')) }) } as unknown as ImportClient;
    await expect(importEntries(client, ACCOUNT, drafts)).resolves.toEqual({ ok: false, message: ENTRY_MESSAGES.failed });
  });
});

describe('the preview’s words', () => {
  it('counts rows to add and refused', () => {
    expect(countLine({ drafts: Array(12), refused: Array(2) })).toBe('12 rows to add, 2 refused');
    expect(countLine({ drafts: Array(1), refused: [] })).toBe('1 row to add');
    expect(countLine({ drafts: [], refused: Array(3) })).toBe('0 rows to add, 3 refused');
    expect(addLabel(12)).toBe('Add 12 rows to the review list');
    expect(addLabel(1)).toBe('Add 1 row to the review list');
  });

  it('shows amounts with their sign and refused rows with their line', () => {
    const [spent, got] = read(file('2026-12-01,A,54.20,spent', '2026-12-01,B,20,in')).drafts;
    expect(draftAmountLabel(spent!, 'CAD')).toBe(`−${formatMoney(54.2, 'CAD')}`);
    expect(draftAmountLabel(got!, 'CAD')).toBe(`+${formatMoney(20, 'CAD')}`);
    expect(refusedLabel({ line: 5, reason: ROW_REASONS.type })).toBe(`Row 5: ${ROW_REASONS.type}`);
  });
});

describe('splitCsv', () => {
  it('keeps an empty last field and an empty quoted field', () => {
    expect(splitCsv('a,b,\n"",x')?.map((r) => r.fields.map((f) => f.raw))).toEqual([
      ['a', 'b', ''],
      ['', 'x'],
    ]);
  });
});

describe('the template file in documentation/', () => {
  it('matches the text the screen shows', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const text = readFileSync(resolve(__dirname, '../../../documentation/steward-import-template.csv'), 'utf8');
    expect(text.trimEnd()).toBe(TEMPLATE_TEXT);
  });
});

describe('Share template', () => {
  it('opens the share sheet with the template text', async () => {
    const share = vi.fn().mockResolvedValue({ action: 'sharedAction' });
    await expect(shareTemplate(share)).resolves.toBe(true);
    expect(share).toHaveBeenCalledWith({ message: TEMPLATE_TEXT, title: 'steward-import-template.csv' });
  });

  it('says so when the sheet can’t open', async () => {
    await expect(shareTemplate(vi.fn().mockRejectedValue(new Error('no sheet')))).resolves.toBe(false);
  });
});

describe('Pick a file (B-1 (a))', () => {
  const PICKED: PickedFile = { uri: 'file:///cache/DocumentPicker/test-import.csv', name: 'test-import.csv', size: 120 };

  function fakeFiles(over: Partial<ImportFiles> = {}) {
    const files = {
      pick: vi.fn<ImportFiles['pick']>().mockResolvedValue(PICKED),
      size: vi.fn<ImportFiles['size']>().mockReturnValue(null),
      text: vi.fn<ImportFiles['text']>().mockResolvedValue(`${HEADER}\n2026-12-10,Bread,4.50,spent`),
      remove: vi.fn<ImportFiles['remove']>(),
      ...over,
    };
    return files;
  }

  it('reads the picked file and then removes the app’s copy', async () => {
    const files = fakeFiles();
    const result = await pickImportFile(files);
    expect(result).toEqual({ status: 'read', name: 'test-import.csv', text: `${HEADER}\n2026-12-10,Bread,4.50,spent` });
    expect(files.text).toHaveBeenCalledWith(PICKED.uri);
    expect(files.remove).toHaveBeenCalledWith(PICKED.uri);
  });

  it('does nothing when the person backs out of the picker', async () => {
    const files = fakeFiles({ pick: vi.fn<ImportFiles['pick']>().mockResolvedValue(null) });
    await expect(pickImportFile(files)).resolves.toEqual({ status: 'canceled' });
    expect(files.text).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('refuses a file over the size limit before reading it', async () => {
    const files = fakeFiles({ pick: vi.fn<ImportFiles['pick']>().mockResolvedValue({ ...PICKED, size: IMPORT_BYTES_MAX + 1 }) });
    await expect(pickImportFile(files)).resolves.toEqual({ status: 'refused', message: FILE_MESSAGES.tooBig });
    expect(files.text).not.toHaveBeenCalled();
    expect(files.remove).toHaveBeenCalledWith(PICKED.uri);
  });

  it('asks the file for its size when the picker didn’t say', async () => {
    const files = fakeFiles({
      pick: vi.fn<ImportFiles['pick']>().mockResolvedValue({ ...PICKED, size: null }),
      size: vi.fn<ImportFiles['size']>().mockReturnValue(IMPORT_BYTES_MAX + 1),
    });
    await expect(pickImportFile(files)).resolves.toEqual({ status: 'refused', message: FILE_MESSAGES.tooBig });
    expect(files.size).toHaveBeenCalledWith(PICKED.uri);
    expect(files.text).not.toHaveBeenCalled();
  });

  it('reads a file whose size can’t be told; the reader’s own size check still applies', async () => {
    const files = fakeFiles({ pick: vi.fn<ImportFiles['pick']>().mockResolvedValue({ ...PICKED, size: null }) });
    const result = await pickImportFile(files);
    expect(result.status).toBe('read');
    expect(readImportFile('x'.repeat(IMPORT_BYTES_MAX + 1), TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.tooBig });
  });

  it('says so when the picker can’t open', async () => {
    const files = fakeFiles({ pick: vi.fn<ImportFiles['pick']>().mockRejectedValue(new Error('no picker')) });
    await expect(pickImportFile(files)).resolves.toEqual({ status: 'refused', message: IMPORT_TEXT.pickFailed });
  });

  it('says so when the file can’t be read, and still removes the copy', async () => {
    const files = fakeFiles({ text: vi.fn<ImportFiles['text']>().mockRejectedValue(new Error('unreadable')) });
    await expect(pickImportFile(files)).resolves.toEqual({ status: 'refused', message: IMPORT_TEXT.readFailed });
    expect(files.remove).toHaveBeenCalledWith(PICKED.uri);
  });

  it('keeps the result when removing the copy fails', async () => {
    const files = fakeFiles({
      remove: vi.fn<ImportFiles['remove']>().mockImplementation(() => {
        throw new Error('busy');
      }),
    });
    await expect(pickImportFile(files)).resolves.toMatchObject({ status: 'read' });
  });
});

describe('the phone side and the screen (source checks)', () => {
  async function source(path: string) {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    return readFileSync(resolve(__dirname, path), 'utf8');
  }

  it('picks one file, copied into the app, with no base64 read of an unchecked size', async () => {
    const text = await source('./import-files.ts');
    expect(text).toMatch(/getDocumentAsync\(\{[^}]*copyToCacheDirectory: true,[^}]*multiple: false,/s);
    expect(text).not.toMatch(/base64/);
    expect(text).toMatch(/file\.delete\(\)/);
  });

  it('is the menu’s Import address, saves only from Add, and makes no reads of its own', async () => {
    expect(IMPORT_PATH).toBe('/import');
    const text = await source('../app/(app)/import.tsx');
    expect(text.match(/importEntries\(/g)).toHaveLength(1);
    expect(text).toMatch(/async function add\(\)[\s\S]*importEntries\(/);
    expect(text).not.toMatch(/\.from\(/);
    expect(text).not.toMatch(/\.insert\(/);
  });
});

describe('signed amounts, as banks write them (STEW-169)', () => {
  const signed = (rows: string) => readImportFile(`${TEMPLATE_COLUMNS.join(',')}\n${rows}`, TODAY);
  it('reads the new template: "-" is spent, no sign or "+" is money in', () => {
    const result = signed('2026-12-01,Groceries,-54.20\n2026-12-02,Pay,1200\n2026-12-03,Refund,+5.5');
    expect(result.ok && result.drafts.map((d) => [d.description, d.direction, d.amount])).toEqual([
      ['Groceries', 'expense', 54.2],
      ['Pay', 'income', 1200],
      ['Refund', 'income', 5.5],
    ]);
  });
  it('the template file is the new one', () => {
    expect(TEMPLATE_COLUMNS).toEqual(['date', 'description', 'amount']);
    expect(LEGACY_COLUMNS).toEqual(['date', 'description', 'amount', 'type']);
    const result = readImportFile(TEMPLATE_TEXT, TODAY);
    expect(result.ok && result.drafts.map((d) => d.direction)).toEqual(['expense', 'income']);
  });
  it('joins an unquoted description with commas, and never reads 12,50 as 50', () => {
    const result = signed('2026-12-01,Coffee, Main St, Toronto,-4.50\n2026-12-01,Lunch,12,50');
    expect(result.ok && result.drafts.map((d) => [d.description, d.amount])).toEqual([['Coffee, Main St, Toronto', 4.5]]);
    expect(result.ok && result.refused.map((r) => r.reason)).toEqual([ROW_REASONS.fieldCount]);
  });
  it('refuses an amount that isn’t a plain signed number, and still refuses formulas elsewhere', () => {
    for (const amount of ['--5', '-$5', '-1,000.00', '- 5', '-5.123', '=5', '@5']) {
      expect(readSignedAmount(amount).ok).toBe(false);
    }
    expect(signed('2026-12-01,-cmd,-5').ok && signed('2026-12-01,-cmd,-5')).toMatchObject({ refused: [{ reason: ROW_REASONS.formula }] });
    expect(signed('2026-12-01,A,-0')).toMatchObject({ refused: [{ reason: ROW_REASONS.amountRange }] });
  });
  it('still reads files written to the first template', () => {
    expect(readImportFile(`${LEGACY_COLUMNS.join(',')}\n2026-12-01,A,1,spent`, TODAY)).toMatchObject({ ok: true, drafts: [{ direction: 'expense' }] });
  });
});

describe('STEW-176: dates in other formats', () => {
  const rows = (...dates: string[]) => file(...dates.map((d, i) => `${d},Row ${i + 1},1,spent`));

  it.each([
    ['2026-12-01', '2026-12-01'],
    ['2026/12/1', '2026-12-01'],
    ['2026.12.01', '2026-12-01'],
    ['12/13/2026', '2026-12-13'],
  ])('reads the date %j', (text, want) => {
    expect(readDate(text, 'month-first')).toBe(want);
  });

  it('reads day or month first by the order given, with -, / or . and 2-digit years', () => {
    expect(readDate('03/04/2026', 'month-first')).toBe('2026-03-04');
    expect(readDate('03/04/2026', 'day-first')).toBe('2026-04-03');
    expect(readDate('3-4-2026', 'month-first')).toBe('2026-03-04');
    expect(readDate('03.04.2026', 'day-first')).toBe('2026-04-03');
    expect(readDate('03/04/26', 'month-first')).toBe('2026-03-04');
    expect(readDate('03.04.26', 'day-first')).toBe('2026-04-03');
    expect(readDate('03-04-26', 'month-first')).toBeNull();
    expect(readDate('02/30/2026', 'month-first')).toBeNull();
    expect(readDate('30/02/2026', 'day-first')).toBeNull();
    expect(readDate('13/01/2026', 'month-first')).toBeNull();
  });

  it('reads an RBC file (month first) without asking, because a second number is over 12', () => {
    const result = read(rows('12/01/2026', '12/13/2026', '11/30/2026'));
    expect(result.dates).toEqual({ order: 'month-first', picked: false });
    expect(result.drafts.map((d) => d.occurredOn)).toEqual(['2026-12-01', '2026-12-13', '2026-11-30']);
    expect(result.refused).toEqual([]);
  });

  it('reads a day-first file without asking, because a first number is over 12', () => {
    const result = read(rows('01/12/2026', '13/12/2026'));
    expect(result.dates).toEqual({ order: 'day-first', picked: false });
    expect(result.drafts.map((d) => d.occurredOn)).toEqual(['2026-12-01', '2026-12-13']);
  });

  it('asks which order when no date in the file shows it, and never guesses', () => {
    const result = readImportFile(rows('03/04/2026', '05/06/2026'), TODAY);
    expect(result).toEqual({
      ok: false,
      message: IMPORT_TEXT.dateQuestion,
      dateQuestion: { example: '03/04/2026', monthFirst: 'March 4, 2026', dayFirst: 'April 3, 2026' },
    });
  });

  it('reads an ambiguous file in the order the person picked, and marks it picked', () => {
    const monthFirst = readImportFile(rows('03/04/2026'), TODAY, 'month-first');
    const dayFirst = readImportFile(rows('03/04/2026'), TODAY, 'day-first');
    expect(monthFirst).toMatchObject({ ok: true, dates: { order: 'month-first', picked: true }, drafts: [{ occurredOn: '2026-03-04' }] });
    expect(dayFirst).toMatchObject({ ok: true, dates: { order: 'day-first', picked: true }, drafts: [{ occurredOn: '2026-04-03' }] });
  });

  it('ignores a picked order when the file shows its own', () => {
    expect(readImportFile(rows('03/04/2026', '12/13/2026'), TODAY, 'day-first')).toMatchObject({
      ok: true,
      dates: { order: 'month-first', picked: false },
      drafts: [{ occurredOn: '2026-03-04' }, { occurredOn: '2026-12-13' }],
    });
  });

  it('refuses a file whose dates point both ways', () => {
    expect(readImportFile(rows('13/01/2026', '01/13/2026'), TODAY)).toEqual({ ok: false, message: FILE_MESSAGES.mixedDates });
  });

  it('asks nothing when every date reads the same both ways', () => {
    expect(read(rows('05/05/2026', '2026-12-01')).dates).toEqual({ order: 'month-first', picked: false });
  });

  it('has no date reading for a file of year-first dates only', () => {
    expect(read(rows('2026-12-01')).dates).toBeNull();
  });

  it('still refuses a future date written another way', () => {
    expect(read(rows('12/15/2026')).refused[0]!.reason).toBe(ROW_REASONS.futureDate);
  });

  it('decides the order from rows that are refused for other reasons too', () => {
    expect(dateOrderFor(['13/01/2026', 'not a date'])).toEqual({ kind: 'clear', order: 'day-first' });
    expect(dateOrderFor(['2026-01-01'])).toBeNull();
  });

  it('writes a date in words', () => {
    expect(dateInWords('2026-12-01')).toBe('December 1, 2026');
  });
});

describe('STEW-179: Google Drive help line', () => {
  it('says how to bring a Google Sheet in through Drive', () => {
    expect(IMPORT_TEXT.driveHelp).toContain('Download');
    expect(IMPORT_TEXT.driveHelp).toContain('Pick a file');
    expect(IMPORT_TEXT.driveHelp).toContain('Drive');
  });
});
