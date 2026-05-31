import { describe, expect, it, vi } from 'vitest';
import { buildHarness } from '../_doubles.js';
import {
  visaRefreshRunDeps,
  shouldAlert,
  alertBlocks,
  failureBlocks,
  makeVisaRefreshHandler,
} from '../../../src/jobs/handlers/visa-refresh.js';
import type { RefreshReport } from '../../../src/cli/visa-refresh/format.js';

const baseTotals = {
  rowsInserted: 0, rowsChanged: 0, rowsUnchanged: 0, rowsSkippedHumanVerified: 0,
  rowsQuarantined: 0, pagesSkipped: 0, zeroRowPassports: [] as readonly string[],
  failedPassports: [] as readonly string[], durationMs: 0,
};
const report = (over: Partial<typeof baseTotals>): RefreshReport => ({
  runId: 'r', mode: 'apply',
  visa: { added: [], changed: [], removed: [] },
  transit: { added: [], changed: [], removed: [] },
  totals: { ...baseTotals, ...over },
});

describe('visa-refresh handler', () => {
  it('shouldAlert on quarantine over threshold, zero-row, or failed passports', () => {
    expect(shouldAlert(report({}))).toBe(false);
    expect(shouldAlert(report({ rowsQuarantined: 25 }))).toBe(true);
    expect(shouldAlert(report({ zeroRowPassports: ['NG'] }))).toBe(true);
    expect(shouldAlert(report({ failedPassports: ['AR'] }))).toBe(true);
  });

  it('visaRefreshRunDeps maps apply=true, haiku model, all 18 passports, notify gated on slackPost+channel', () => {
    const harness = buildHarness(null);
    const deps = { ...harness.deps, env: { ...harness.deps.env, VISA_INGEST_MODEL: 'claude-haiku-4-5', VISA_REFRESH_NOTIFY_CHANNEL: 'C1' }, slackPost: vi.fn(async () => undefined) };
    const rd = visaRefreshRunDeps(deps, { runId: 'r1', now: () => new Date(0), fetchImpl: (async () => ({}) as never) as typeof fetch, llmClient: {} as never });
    expect(rd.apply).toBe(true);
    expect(rd.notify).toBe(true);
    expect(rd.ingestion.llmModel).toBe('claude-haiku-4-5');
    expect(rd.passports.length).toBe(18);
    expect(rd.notifyChannel).toBe('C1');
  });

  it('notify=false when no slackPost', () => {
    const harness = buildHarness(null);
    const deps = { ...harness.deps, env: { ...harness.deps.env, VISA_REFRESH_NOTIFY_CHANNEL: 'C1' } };
    const rd = visaRefreshRunDeps(deps, { runId: 'r1', now: () => new Date(0), fetchImpl: (async () => ({}) as never) as typeof fetch, llmClient: {} as never });
    expect(rd.notify).toBe(false);
  });

  it('factory returns a processor function', () => {
    const harness = buildHarness(null);
    const deps = { ...harness.deps, env: { ...harness.deps.env, ANTHROPIC_API_KEY: 'sk-test' } };
    expect(typeof makeVisaRefreshHandler(deps)).toBe('function');
  });

  it('alertBlocks and failureBlocks render a single section block', () => {
    const a = alertBlocks(report({ failedPassports: ['AR'], zeroRowPassports: ['NG'], rowsQuarantined: 3 }));
    expect(a).toHaveLength(1);
    expect(JSON.stringify(a)).toContain('AR');
    const f = failureBlocks('run-x');
    expect(f).toHaveLength(1);
    expect(JSON.stringify(f)).toContain('FAILED');
    expect(JSON.stringify(f)).toContain('run-x');
  });
});
