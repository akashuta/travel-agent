import { describe, expect, it, vi } from 'vitest';
import { buildSheetsClient, type SheetsApi } from '../../src/integrations/sheets.js';
import { BOOKING_COLUMNS, COLUMN_INDEX } from '../../src/integrations/sheets-schema.js';

type GetParams = { range: string };
type AppendParams = { range: string; requestBody: { values: unknown } };
type BatchUpdateParams = { requestBody: { data: unknown } };
type UpdateParams = { range: string; valueInputOption: string; requestBody: { values: unknown } };

const buildApi = (
  init: { valuesByRange?: Record<string, readonly (readonly string[])[]> } = {},
): {
  api: SheetsApi;
  get: ReturnType<typeof vi.fn>;
  append: ReturnType<typeof vi.fn>;
  batchUpdate: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
} => {
  const valuesByRange = init.valuesByRange ?? {};
  const get = vi.fn(async (params: GetParams) => ({
    data: { values: valuesByRange[params.range] ?? [] },
  }));
  const append = vi.fn(async (_params: AppendParams) => ({ data: {} }));
  const batchUpdate = vi.fn(async (_params: BatchUpdateParams) => ({ data: {} }));
  const update = vi.fn(async (_params: UpdateParams) => ({ data: {} }));
  const api = {
    spreadsheets: { values: { get, append, batchUpdate, update } },
  } as unknown as SheetsApi;
  return { api, get, append, batchUpdate, update };
};

const lastCall = <P>(fn: ReturnType<typeof vi.fn>): P =>
  fn.mock.calls[fn.mock.calls.length - 1]?.[0] as P;

const sampleBookingRow = [
  'emp_1',
  'Alice',
  'a@x.com',
  '@a',
  'Eng',
  'Core',
  'Kyiv',
  '',
  'Tel Aviv',
  '2026-06-01',
  '',
  '2026-06-10',
  '',
  '',
  'UA',
  'carry-on',
  'checked',
  '',
  '',
  'No',
  'Yes',
  '',
  '',
  'coord',
  '',
  'Pending',
  '',
  '',
];

describe('sheets client', () => {
  it('readAllRows decodes rows and skips empty employee ids', async () => {
    const { api } = buildApi({
      valuesByRange: {
        'Bookings!A2:AC': [sampleBookingRow, ['']],
      },
    });
    const client = buildSheetsClient(api, 'sheet-123');
    const rows = await client.readAllRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.employeeId).toBe('emp_1');
    expect(rows[0]?.rowNumber).toBe(2);
    expect(rows[0]?.plus1).toBe(false);
    expect(rows[0]?.ppApproved).toBe('yes');
  });

  it('updateRow batch-writes whitelisted columns', async () => {
    const { api, batchUpdate } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.updateRow(5, { status: 'Searching', bookingLink: 'https://x' });
    expect(batchUpdate).toHaveBeenCalledTimes(1);
    expect(lastCall<BatchUpdateParams>(batchUpdate).requestBody.data).toEqual([
      { range: 'Bookings!Z5', values: [['Searching']] },
      { range: 'Bookings!AA5', values: [['https://x']] },
    ]);
  });

  it('updateRow escapes leading formula characters (sheet-injection guard)', async () => {
    const { api, batchUpdate } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.updateRow(5, { confirmedFlightDetails: '=HYPERLINK("evil","x")' });
    const data = lastCall<BatchUpdateParams>(batchUpdate).requestBody.data as readonly {
      values: readonly (readonly string[])[];
    }[];
    expect(data[0]!.values[0]![0]).toBe("'=HYPERLINK(\"evil\",\"x\")");
  });

  it('updateRow with empty patch is a no-op', async () => {
    const { api, batchUpdate } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.updateRow(5, {});
    expect(batchUpdate).not.toHaveBeenCalled();
  });

  it('updateRow rejects writes to non-whitelisted columns', async () => {
    const { api, batchUpdate } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await expect(
      client.updateRow(5, { employeeId: 'hacker' } as unknown as Record<string, string>),
    ).rejects.toThrow(/non-writable/);
    expect(batchUpdate).not.toHaveBeenCalled();
  });

  it('clearTrigger writes empty string to trigger column', async () => {
    const { api, update } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.clearTrigger(7);
    expect(update).toHaveBeenCalledTimes(1);
    const call = lastCall<UpdateParams>(update);
    expect(call.range).toBe('Bookings!Y7');
    expect(call.valueInputOption).toBe('RAW');
    expect(call.requestBody.values).toEqual([['']]);
  });

  it('clearTrigger bypasses the AGENT_WRITABLE_COLUMNS gate', async () => {
    const { api, update, batchUpdate } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await expect(client.clearTrigger(9)).resolves.toBeUndefined();
    expect(update).toHaveBeenCalledTimes(1);
    expect(batchUpdate).not.toHaveBeenCalled();
  });

  it('appendAuditLog appends a 7-column row to the audit tab', async () => {
    const { api, append } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.appendAuditLog({
      timestamp: '2026-05-14T00:00:00Z',
      employeeId: 'emp_1',
      employeeName: 'Alice',
      step: 'state-machine',
      action: 'transition',
      details: 'Awaiting confirmation → Searching',
      actor: 'system',
    });
    expect(append).toHaveBeenCalledTimes(1);
    const call = lastCall<AppendParams>(append);
    expect(call.range).toBe('Audit log!A:G');
    expect(call.requestBody.values).toEqual([
      [
        '2026-05-14T00:00:00Z',
        'emp_1',
        'Alice',
        'state-machine',
        'transition',
        'Awaiting confirmation → Searching',
        'system',
      ],
    ]);
  });

  it('appendAuditLog escapes leading formula characters in details', async () => {
    const { api, append } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.appendAuditLog({
      timestamp: 't',
      employeeId: 'emp',
      employeeName: 'n',
      step: 's',
      action: 'a',
      details: '=HYPERLINK("evil","x")',
      actor: 'system',
    });
    const call = lastCall<AppendParams>(append);
    const row = (call.requestBody.values as readonly (readonly string[])[])[0]!;
    expect(row[5]).toBe("'=HYPERLINK(\"evil\",\"x\")");
  });

  it('appendBudgetRow writes 8 columns to Budget summary tab', async () => {
    const { api, append } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.appendBudgetRow({
      location: 'Antalya',
      employees: 12,
      estCostPerPerson: 420,
      totalEstCost: 5040,
      actualCostPerPerson: null,
      totalActualCost: null,
      percentOfTotal: null,
      planVsFactDelta: null,
    });
    const call = lastCall<AppendParams>(append);
    expect(call.range).toBe('Budget summary!A:H');
    expect(call.requestBody.values).toEqual([
      ['Antalya', 12, 420, 5040, '', '', '', ''],
    ]);
  });

  it('readBudgetRows decodes apostrophe-prefixed location and nullable numerics', async () => {
    const { api } = buildApi({
      valuesByRange: {
        'Budget summary!A2:H': [
          ["'Antalya", '12', '420', '5040', '410', '4920', '0.45', '-120'],
          ['', '', '', '', '', '', '', ''],
        ],
      },
    });
    const client = buildSheetsClient(api, 'sheet-123');
    const rows = await client.readBudgetRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.location).toBe('Antalya');
    expect(rows[0]?.actualCostPerPerson).toBe(410);
    expect(rows[0]?.planVsFactDelta).toBe(-120);
  });

  it('findRowByBookingId matches on the bookingId column', async () => {
    const rowWithId = [...sampleBookingRow, 'BK-9'];
    const { api } = buildApi({ valuesByRange: { 'Bookings!A2:AC': [rowWithId] } });
    const client = buildSheetsClient(api, 'sheet-123');
    const loc = await client.findRowByBookingId('BK-9');
    expect(loc?.rowNumber).toBe(2);
  });

  it('findRowByBookingId returns null when nothing matches', async () => {
    const { api } = buildApi({ valuesByRange: { 'Bookings!A2:AC': [sampleBookingRow] } });
    const client = buildSheetsClient(api, 'sheet-123');
    expect(await client.findRowByBookingId('nope')).toBeNull();
  });

  it('appendRow appends a guarded full-width row to the bookings tab', async () => {
    const { api, append } = buildApi();
    const client = buildSheetsClient(api, 'sheet-123');
    await client.appendRow({ employeeId: 'U1', status: 'Pending', bookingId: 'BK-1' });
    expect(append).toHaveBeenCalledTimes(1);
    const call = lastCall<AppendParams>(append);
    expect(call.range).toBe('Bookings!A:AC');
    const row = (call.requestBody.values as readonly (readonly string[])[])[0]!;
    expect(row).toHaveLength(BOOKING_COLUMNS.length);
    expect(row[0]).toBe('U1');
    expect(row[COLUMN_INDEX.status]).toBe('Pending');
    expect(row[COLUMN_INDEX.bookingId]).toBe('BK-1');
  });

  it('readConfig parses budget cap and destinations', async () => {
    const { api } = buildApi({
      valuesByRange: {
        'Config!A2:B': [
          ['coordinator_prompt', 'No red-eyes please.'],
          ['budget_cap_usd', '12500'],
          ['candidate_destinations', 'Antalya, Tbilisi, Larnaca'],
          ['', ''],
        ],
      },
    });
    const client = buildSheetsClient(api, 'sheet-123');
    const cfg = await client.readConfig();
    expect(cfg.coordinatorPrompt).toBe('No red-eyes please.');
    expect(cfg.budgetCapUsd).toBe(12500);
    expect(cfg.candidateDestinations).toEqual(['Antalya', 'Tbilisi', 'Larnaca']);
  });

  it('writeConfig updates the existing coordinator_prompt row in column B', async () => {
    const { api, update } = buildApi({
      valuesByRange: {
        'Config!A2:A': [['coordinator_prompt'], ['budget_cap_usd'], ['candidate_destinations']],
      },
    });
    const client = buildSheetsClient(api, 'sheet-123');
    await client.writeConfig('coordinator_prompt', 'No red-eyes please.');
    expect(update).toHaveBeenCalledTimes(1);
    const call = lastCall<UpdateParams>(update);
    expect(call.range).toBe('Config!B2');
    expect(call.valueInputOption).toBe('RAW');
    expect(call.requestBody.values).toEqual([['No red-eyes please.']]);
  });

  it('writeConfig appends a new row when the key is absent', async () => {
    const { api, append, update } = buildApi({
      valuesByRange: { 'Config!A2:A': [['budget_cap_usd']] },
    });
    const client = buildSheetsClient(api, 'sheet-123');
    await client.writeConfig('coordinator_prompt', 'Direct only.');
    expect(update).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledTimes(1);
    const call = lastCall<AppendParams>(append);
    expect(call.range).toBe('Config!A:B');
    expect(call.requestBody.values).toEqual([['coordinator_prompt', 'Direct only.']]);
  });

  it('writeConfig matches the key case-insensitively', async () => {
    const { api, update } = buildApi({
      valuesByRange: { 'Config!A2:A': [['Coordinator_Prompt']] },
    });
    const client = buildSheetsClient(api, 'sheet-123');
    await client.writeConfig('coordinator_prompt', 'X');
    expect(lastCall<UpdateParams>(update).range).toBe('Config!B2');
  });

  it('writeConfig escapes leading formula characters in both key and value', async () => {
    const { api, append } = buildApi({ valuesByRange: { 'Config!A2:A': [['budget_cap_usd']] } });
    const client = buildSheetsClient(api, 'sheet-123');
    await client.writeConfig('=evil_key', '=HYPERLINK("evil","x")');
    const row = (lastCall<AppendParams>(append).requestBody.values as readonly (readonly string[])[])[0]!;
    expect(row[0]).toBe("'=evil_key");
    expect(row[1]).toBe("'=HYPERLINK(\"evil\",\"x\")");
  });
});
