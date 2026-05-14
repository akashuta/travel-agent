import type { SheetsApi } from './sheets.js';
import { SHEETS_TABS, type BudgetSummaryRow } from './sheets-schema.js';

const guardFormula = (raw: string): string => {
  if (raw.length === 0) return raw;
  const first = raw.charAt(0);
  return first === '=' || first === '+' || first === '-' || first === '@' ? `'${raw}` : raw;
};

const numOrEmpty = (v: number | null): number | string => (v === null ? '' : v);

const toNullableNum = (raw: string): number | null => {
  if (raw.length === 0) return null;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

const decodeBudgetRow = (raw: readonly string[]): BudgetSummaryRow => ({
  location: (raw[0] ?? '').replace(/^'/, '').trim(),
  employees: Number.parseInt(raw[1] ?? '0', 10),
  estCostPerPerson: Number.parseFloat(raw[2] ?? '0'),
  totalEstCost: Number.parseFloat(raw[3] ?? '0'),
  actualCostPerPerson: toNullableNum(raw[4] ?? ''),
  totalActualCost: toNullableNum(raw[5] ?? ''),
  percentOfTotal: toNullableNum(raw[6] ?? ''),
  planVsFactDelta: toNullableNum(raw[7] ?? ''),
});

export type BudgetDeps = Readonly<{ api: SheetsApi; spreadsheetId: string }>;

export const appendBudgetRow =
  (deps: BudgetDeps) =>
  async (row: BudgetSummaryRow): Promise<void> => {
    const values = [
      guardFormula(row.location),
      row.employees,
      row.estCostPerPerson,
      row.totalEstCost,
      numOrEmpty(row.actualCostPerPerson),
      numOrEmpty(row.totalActualCost),
      numOrEmpty(row.percentOfTotal),
      numOrEmpty(row.planVsFactDelta),
    ];
    await deps.api.spreadsheets.values.append({
      spreadsheetId: deps.spreadsheetId,
      range: `${SHEETS_TABS.budget}!A:H`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [values] },
    });
  };

export const readBudgetRows =
  (deps: BudgetDeps) =>
  async (): Promise<readonly BudgetSummaryRow[]> => {
    const res = await deps.api.spreadsheets.values.get({
      spreadsheetId: deps.spreadsheetId,
      range: `${SHEETS_TABS.budget}!A2:H`,
      majorDimension: 'ROWS',
    });
    const rows = (res.data.values ?? []) as readonly (readonly string[])[];
    return rows.filter((row) => (row[0] ?? '').length > 0).map(decodeBudgetRow);
  };

export { guardFormula };
