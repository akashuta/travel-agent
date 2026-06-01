import { google, type sheets_v4 } from 'googleapis';
import type { Env, ServiceAccountJson } from '../config/env.js';
import {
  AGENT_WRITABLE_COLUMNS,
  BOOKINGS_FIRST_DATA_ROW,
  BOOKINGS_LAST_COL,
  SHEETS_TABS,
  cellRange,
  decodeBookingRow,
  encodeRow,
  fullRange,
  type AgentWritableFields,
  type AuditSheetEntry,
  type BookingColumn,
  type BookingRow,
  type BookingRowInput,
  type BudgetSummaryRow,
  type TripConfig,
} from './sheets-schema.js';
import {
  appendBudgetRow as makeAppendBudgetRow,
  guardFormula,
  readBudgetRows as makeReadBudgetRows,
} from './sheets-budget.js';

export type SheetsBookingLocator = Readonly<{
  rowNumber: number;
  trigger: string;
}>;

export type SheetsClient = Readonly<{
  readAllRows: () => Promise<readonly BookingRow[]>;
  updateRow: (rowNumber: number, fields: AgentWritableFields) => Promise<void>;
  clearTrigger: (rowNumber: number) => Promise<void>;
  appendAuditLog: (entry: AuditSheetEntry) => Promise<void>;
  findRowByEmployeeId: (employeeId: string) => Promise<SheetsBookingLocator | null>;
  findRowByBookingId: (bookingId: string) => Promise<SheetsBookingLocator | null>;
  appendRow: (fields: BookingRowInput) => Promise<void>;
  readConfig: () => Promise<TripConfig>;
  writeConfig: (key: string, value: string) => Promise<void>;
  appendBudgetRow: (row: BudgetSummaryRow) => Promise<void>;
  readBudgetRows: () => Promise<readonly BudgetSummaryRow[]>;
}>;

export type SheetsApi = sheets_v4.Sheets;

const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'] as const;

const CONFIG_KEYS = Object.freeze({
  coordinatorPrompt: 'coordinator_prompt',
  budgetCapUsd: 'budget_cap_usd',
  candidateDestinations: 'candidate_destinations',
});

const buildAuth = (creds: ServiceAccountJson): InstanceType<typeof google.auth.JWT> =>
  new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: [...SHEETS_SCOPES],
  });

export const buildSheetsApi = (env: Pick<Env, 'GOOGLE_SERVICE_ACCOUNT_JSON'>): SheetsApi => {
  const creds = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!creds) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is required to build the Sheets client');
  }
  return google.sheets({ version: 'v4', auth: buildAuth(creds) });
};

type SheetsDeps = Readonly<{
  api: SheetsApi;
  spreadsheetId: string;
}>;

type WritablePair = readonly [BookingColumn, string];

const assertWritable = (fields: AgentWritableFields): readonly WritablePair[] => {
  const entries = Object.entries(fields) as readonly [BookingColumn, string | undefined][];
  const cleaned: readonly WritablePair[] = entries.flatMap(([col, value]) =>
    value === undefined ? [] : [[col, value] satisfies WritablePair],
  );
  const offending = cleaned.filter(([col]) => !AGENT_WRITABLE_COLUMNS.has(col));
  if (offending.length > 0) {
    const names = offending.map(([col]) => col).join(', ');
    throw new Error(`Refusing to write non-writable columns: ${names}`);
  }
  return cleaned;
};

const readAllRows = (deps: SheetsDeps) => async (): Promise<readonly BookingRow[]> => {
  const res = await deps.api.spreadsheets.values.get({
    spreadsheetId: deps.spreadsheetId,
    range: fullRange(SHEETS_TABS.bookings),
    majorDimension: 'ROWS',
  });
  const rows = (res.data.values ?? []) as readonly (readonly string[])[];
  return rows
    .map((row, idx) => decodeBookingRow(BOOKINGS_FIRST_DATA_ROW + idx, row))
    .filter((row) => row.employeeId.length > 0);
};

const updateRow =
  (deps: SheetsDeps) =>
  async (rowNumber: number, fields: AgentWritableFields): Promise<void> => {
    const writable = assertWritable(fields);
    if (writable.length === 0) return;
    const data = writable.map(([col, value]) => ({
      range: cellRange(SHEETS_TABS.bookings, col, rowNumber),
      values: [[guardFormula(value)]],
    }));
    await deps.api.spreadsheets.values.batchUpdate({
      spreadsheetId: deps.spreadsheetId,
      requestBody: { valueInputOption: 'RAW', data },
    });
  };

export const clearTrigger =
  (deps: SheetsDeps) =>
  async (rowNumber: number): Promise<void> => {
    await deps.api.spreadsheets.values.update({
      spreadsheetId: deps.spreadsheetId,
      range: cellRange(SHEETS_TABS.bookings, 'trigger', rowNumber),
      valueInputOption: 'RAW',
      requestBody: { values: [['']] },
    });
  };

const findRowByEmployeeId =
  (deps: SheetsDeps) =>
  async (employeeId: string): Promise<SheetsBookingLocator | null> => {
    const rows = await readAllRows(deps)();
    const hit = rows.find((r) => r.employeeId === employeeId);
    return hit ? Object.freeze({ rowNumber: hit.rowNumber, trigger: hit.trigger }) : null;
  };

const findRowByBookingId =
  (deps: SheetsDeps) =>
  async (bookingId: string): Promise<SheetsBookingLocator | null> => {
    const rows = await readAllRows(deps)();
    const hit = rows.find((r) => r.bookingId === bookingId);
    return hit ? Object.freeze({ rowNumber: hit.rowNumber, trigger: hit.trigger }) : null;
  };

const appendRow =
  (deps: SheetsDeps) =>
  async (fields: BookingRowInput): Promise<void> => {
    const values = encodeRow(fields).map((v) => guardFormula(v));
    await deps.api.spreadsheets.values.append({
      spreadsheetId: deps.spreadsheetId,
      range: `${SHEETS_TABS.bookings}!A:${BOOKINGS_LAST_COL}`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [values] },
    });
  };

const appendAuditLog =
  (deps: SheetsDeps) =>
  async (entry: AuditSheetEntry): Promise<void> => {
    const row = [
      entry.timestamp,
      guardFormula(entry.employeeId),
      guardFormula(entry.employeeName),
      guardFormula(entry.step),
      guardFormula(entry.action),
      guardFormula(entry.details),
      entry.actor,
    ];
    await deps.api.spreadsheets.values.append({
      spreadsheetId: deps.spreadsheetId,
      range: `${SHEETS_TABS.auditLog}!A:G`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [row] },
    });
  };


const parseConfigRows = (rows: readonly (readonly string[])[]): TripConfig => {
  const map = rows.reduce<Map<string, string>>((acc, [k, v]) => {
    if (!k) return acc;
    return new Map([...acc, [k.trim().toLowerCase(), (v ?? '').trim()]]);
  }, new Map());
  const cap = Number.parseFloat(map.get(CONFIG_KEYS.budgetCapUsd) ?? '');
  const destsRaw = map.get(CONFIG_KEYS.candidateDestinations) ?? '';
  return Object.freeze({
    coordinatorPrompt: map.get(CONFIG_KEYS.coordinatorPrompt) ?? '',
    budgetCapUsd: Number.isFinite(cap) ? cap : 0,
    candidateDestinations: destsRaw
      .split(',')
      .map((d) => d.trim())
      .filter((d) => d.length > 0),
  });
};

const readConfig = (deps: SheetsDeps) => async (): Promise<TripConfig> => {
  const res = await deps.api.spreadsheets.values.get({
    spreadsheetId: deps.spreadsheetId,
    range: `${SHEETS_TABS.config}!A2:B`,
    majorDimension: 'ROWS',
  });
  return parseConfigRows((res.data.values ?? []) as readonly (readonly string[])[]);
};

const writeConfig =
  (deps: SheetsDeps) =>
  async (key: string, value: string): Promise<void> => {
    const res = await deps.api.spreadsheets.values.get({
      spreadsheetId: deps.spreadsheetId,
      range: `${SHEETS_TABS.config}!A2:A`,
      majorDimension: 'ROWS',
    });
    const keys = (res.data.values ?? []) as readonly (readonly string[])[];
    const target = key.trim().toLowerCase();
    const idx = keys.findIndex(([k]) => (k ?? '').trim().toLowerCase() === target);
    if (idx >= 0) {
      await deps.api.spreadsheets.values.update({
        spreadsheetId: deps.spreadsheetId,
        range: `${SHEETS_TABS.config}!B${idx + 2}`,
        valueInputOption: 'RAW',
        requestBody: { values: [[guardFormula(value)]] },
      });
      return;
    }
    await deps.api.spreadsheets.values.append({
      spreadsheetId: deps.spreadsheetId,
      range: `${SHEETS_TABS.config}!A:B`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [[guardFormula(key), guardFormula(value)]] },
    });
  };

export const buildSheetsClient = (
  api: SheetsApi,
  spreadsheetId: string,
): SheetsClient => {
  const deps: SheetsDeps = Object.freeze({ api, spreadsheetId });
  return Object.freeze({
    readAllRows: readAllRows(deps),
    updateRow: updateRow(deps),
    clearTrigger: clearTrigger(deps),
    appendAuditLog: appendAuditLog(deps),
    findRowByEmployeeId: findRowByEmployeeId(deps),
    findRowByBookingId: findRowByBookingId(deps),
    appendRow: appendRow(deps),
    readConfig: readConfig(deps),
    writeConfig: writeConfig(deps),
    appendBudgetRow: makeAppendBudgetRow(deps),
    readBudgetRows: makeReadBudgetRows(deps),
  });
};

export type { AgentWritableFields, AuditSheetEntry, BookingRow, BudgetSummaryRow, TripConfig };
