import { buildNormalizeVisaRow, type NormalizeVisaRow } from '../../integrations/llm/intents.js';
import type { AnthropicLike } from '../../integrations/llm/intents/_shared.js';
import type { NormalizedRow, RawRow } from './types.js';

export type FailedRow = Readonly<{ row: RawRow; error: string }>;

export type NormalizeBatchResult = Readonly<{
  ok: readonly NormalizedRow[];
  failed: readonly FailedRow[];
}>;

export type NormalizeRows = (
  passportIso2: string,
  rows: readonly RawRow[],
) => Promise<NormalizeBatchResult>;

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const tryNormalize = async (
  one: NormalizeVisaRow,
  passportIso2: string,
  row: RawRow,
): Promise<{ ok?: NormalizedRow; failed?: FailedRow }> => {
  try {
    return { ok: await one(passportIso2, row) };
  } catch (err) {
    return { failed: { row, error: errorMessage(err) } };
  }
};

export const buildNormalizeRows = (
  client: AnthropicLike,
  model?: string,
): NormalizeRows => {
  const one = buildNormalizeVisaRow(client, model);
  return async (passportIso2, rows) => {
    const initial: NormalizeBatchResult = { ok: [], failed: [] };
    return rows.reduce<Promise<NormalizeBatchResult>>(
      (accP, row) =>
        accP.then(async (acc) => {
          const r = await tryNormalize(one, passportIso2, row);
          return {
            ok: r.ok ? [...acc.ok, r.ok] : acc.ok,
            failed: r.failed ? [...acc.failed, r.failed] : acc.failed,
          };
        }),
      Promise.resolve(initial),
    );
  };
};
