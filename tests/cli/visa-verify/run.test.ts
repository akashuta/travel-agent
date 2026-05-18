import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../../db/helpers.js';
import { insertBooking } from '../../../src/db/queries.js';
import { parseArgs, runVerify, type RunDeps } from '../../../src/cli/visa-verify.js';

const silent = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

type Captured = { lines: readonly string[] };

const captureWriter = (): { write: (line: string) => void; captured: Captured } => {
  const captured: { lines: string[] } = { lines: [] };
  return {
    write: (line: string): void => {
      captured.lines = [...captured.lines, line];
    },
    captured: { get lines() { return captured.lines; } },
  };
};

describe('parseArgs', () => {
  it('returns defaults when no flags given', () => {
    const out = parseArgs([]);
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.opts.topN).toBe(50);
      expect(out.opts.dryRun).toBe(true);
      expect(out.opts.passports).toBeNull();
    }
  });

  it('parses --top-n=10', () => {
    const out = parseArgs(['--top-n=10']);
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') expect(out.opts.topN).toBe(10);
  });

  it('parses --passports=US,UA,DE', () => {
    const out = parseArgs(['--passports=US,UA,DE']);
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') expect(out.opts.passports).toEqual(['US', 'UA', 'DE']);
  });

  it('parses --dry-run', () => {
    const out = parseArgs(['--dry-run']);
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') expect(out.opts.dryRun).toBe(true);
  });

  it('returns help on -h', () => {
    expect(parseArgs(['-h']).kind).toBe('help');
    expect(parseArgs(['--help']).kind).toBe('help');
  });

  it('returns error on unknown flag', () => {
    const out = parseArgs(['--bogus']);
    expect(out.kind).toBe('error');
  });

  it('returns error on non-positive --top-n', () => {
    expect(parseArgs(['--top-n=0']).kind).toBe('error');
    expect(parseArgs(['--top-n=-1']).kind).toBe('error');
    expect(parseArgs(['--top-n=abc']).kind).toBe('error');
  });
});

describe('runVerify — dry-run', () => {
  it('prints candidates and does not post to Slack', async () => {
    const { db } = freshTempDb();
    insertBooking(db, sampleBooking({ bookingId: 'b1', passportCountry: 'UA', destination: 'Lisbon' }));
    insertBooking(db, sampleBooking({ bookingId: 'b2', passportCountry: 'UA', destination: 'Lisbon' }));

    const writer = captureWriter();
    const postBlocks = vi.fn(async () => undefined);
    const deps: RunDeps = {
      db,
      logger: silent(),
      writeLine: writer.write,
      postBlocks,
      sleep: async () => undefined,
    };
    const code = await runVerify(deps, { topN: 50, dryRun: true, passports: null, channel: null });
    expect(code).toBe(0);
    expect(postBlocks).not.toHaveBeenCalled();
    const joined = writer.captured.lines.join('\n');
    expect(joined).toContain('UA->PT');
    expect(joined).toContain('bookings=2');
  });

  it('logs warning + dry-run when slack channel is not configured', async () => {
    const { db } = freshTempDb();
    const writer = captureWriter();
    const postBlocks = vi.fn(async () => undefined);
    const deps: RunDeps = {
      db,
      logger: silent(),
      writeLine: writer.write,
      postBlocks,
      sleep: async () => undefined,
    };
    const code = await runVerify(deps, { topN: 50, dryRun: false, passports: null, channel: null });
    expect(code).toBe(0);
    expect(postBlocks).not.toHaveBeenCalled();
  });
});

describe('runVerify — post mode', () => {
  it('posts one block payload per candidate to the configured channel', async () => {
    const { db } = freshTempDb();
    insertBooking(db, sampleBooking({ bookingId: 'b1', passportCountry: 'UA', destination: 'Lisbon' }));
    insertBooking(db, sampleBooking({ bookingId: 'b2', passportCountry: 'PL', destination: 'Istanbul' }));

    const writer = captureWriter();
    const postBlocks = vi.fn(async () => undefined);
    const sleep = vi.fn(async () => undefined);
    const deps: RunDeps = {
      db,
      logger: silent(),
      writeLine: writer.write,
      postBlocks,
      sleep,
    };
    const code = await runVerify(deps, { topN: 50, dryRun: false, passports: null, channel: 'C_visa' });
    expect(code).toBe(0);
    expect(postBlocks).toHaveBeenCalledTimes(2);
    const firstCall = postBlocks.mock.calls[0] as readonly unknown[];
    expect(firstCall[0]).toBe('C_visa');
    expect(Array.isArray(firstCall[1])).toBe(true);
    expect(sleep).toHaveBeenCalled();
  });
});
