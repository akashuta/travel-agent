# TBA-39 — Daily Visa-Rules Refresh Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the existing Wikipedia visa-ingest pipeline daily and unattended, on a low-cost model, with incremental page-skipping, bootstrap seeding, and failure monitoring.

**Architecture:** Reuse `runRefresh`/`runIngestion` (no new parser). Add a daily BullMQ repeatable job (mirrors `sheet-sync`) whose handler calls `runRefresh({apply, notify, llmModel})` then `expandGroupRules`. Add incremental skip (conditional GET + content hash) keyed by a new `visa_ingest_pages` table. Seed `country_meta` at boot. Make per-passport failures non-fatal.

**Tech Stack:** TypeScript (NodeNext, strict), better-sqlite3, BullMQ 5.76.8, @anthropic-ai/sdk 0.96.0, Vitest 4, pino, zod. FP-only, ≤200 LOC/file, no inline comments, exact-version deps.

**Spec:** `docs/specs/2026-05-31-visa-daily-refresh-design.md`. **Worktree branch:** `worktree-tba-39-visa-daily-refresh`.

**Commit convention:** `git commit --no-gpg-sign` (signing is broken in this env). End each commit body with `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

**Before editing any symbol:** run `gitnexus_impact({target, direction:"upstream", repo:"travel-agent"})` and warn on HIGH/CRITICAL. Run `gitnexus_detect_changes()` before each commit. (Re-index with `npx gitnexus analyze` if a tool reports staleness.)

**Test command:** `pnpm exec vitest run <paths>`. Full gate: `pnpm typecheck && pnpm exec vitest run tests/config tests/db tests/services/visa-ingest tests/cli/visa-refresh tests/jobs`.

---

## File structure

**Create**
- `src/db/migrations/0005_visa_ingest_pages.sql` — per-passport page fingerprint table.
- `src/db/visa-ingest-pages.ts` — `getIngestPage` / `upsertIngestPage` / `touchPassportRules`.
- `src/jobs/handlers/visa-refresh.ts` — `makeVisaRefreshHandler` + pure helpers `visaRefreshRunDeps`, `shouldAlert`, `alertBlocks`.

**Modify**
- `src/config/env.ts` — `VISA_INGEST_MODEL`, `VISA_REFRESH_CRON`.
- `src/services/visa-ingest/fetch.ts` — conditional GET + content hash + `FetchResult`.
- `src/services/visa-ingest/types.ts` — `IngestCounts` gains `pagesSkipped`, `zeroRowPassports`, `failedPassports`.
- `src/services/visa-ingest/index.ts` — incremental skip + per-passport resilience + new counts.
- `src/cli/visa-refresh.ts` — thread `llmModel`; map new totals.
- `src/cli/visa-refresh/format.ts` — `RefreshTotals` gains the 3 fields; show in totals line.
- `src/cli/visa-refresh/snapshot.ts` — `cloneToScratch` copies `visa_ingest_pages`.
- `src/cli/visa-refresh/passports.ts` — replace `PASSPORT_DEMONYMS` with the 18 HR nationalities.
- `src/jobs/queue-names.ts` — add `visaRefresh`.
- `src/jobs/options.ts` — `visaRefreshJobOptions`.
- `src/jobs/handlers/index.ts` — register the handler.
- `src/jobs/types.ts` — optional `slackPost` on `HandlerDeps`.
- `src/jobs/scheduler.ts` — optional `slackPost` input + `upsertVisaRefresh`.
- `src/index.ts` — `seedCountryMeta(db)` at boot; build + pass `slackPost`.
- `tests/jobs/_doubles.ts` — `buildFakeEnv` defaults for the 2 new vars.
- `tests/db/country-meta.test.ts` — `REQUIRED_PASSPORT_COUNTRIES` → the 18.
- `tests/jobs/scheduler.redis.test.ts` — 9 queues + visa-refresh scheduler assertion.
- `.env.example` — document the 2 new vars.

---

## Task 1: Env vars + test-double defaults

**Files:**
- Modify: `src/config/env.ts:67-69`
- Modify: `tests/jobs/_doubles.ts:53-65`
- Test: `tests/config/env.visa.test.ts` (create)

- [ ] **Step 1: Write the failing test**

Create `tests/config/env.visa.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const BASE = {
  ANTHROPIC_API_KEY: 'k',
  LANGSMITH_API_KEY: 'k',
  LANGSMITH_PROJECT: 'p',
  SLACK_BOT_TOKEN: 't',
  SLACK_APP_TOKEN: 't',
  SLACK_SIGNING_SECRET: 's',
  DUFFEL_API_KEY: 'd',
  REDIS_URL: 'redis://localhost:6379',
  DB_PATH: ':memory:',
  SKIP_SLACK: 'true',
} as NodeJS.ProcessEnv;

describe('visa refresh env', () => {
  it('defaults VISA_INGEST_MODEL to claude-haiku-4-5 and VISA_REFRESH_CRON to 0 4 * * *', () => {
    const env = loadEnv(BASE);
    expect(env.VISA_INGEST_MODEL).toBe('claude-haiku-4-5');
    expect(env.VISA_REFRESH_CRON).toBe('0 4 * * *');
  });

  it('honors overrides', () => {
    const env = loadEnv({ ...BASE, VISA_INGEST_MODEL: 'claude-haiku-4-6', VISA_REFRESH_CRON: '30 3 * * *' });
    expect(env.VISA_INGEST_MODEL).toBe('claude-haiku-4-6');
    expect(env.VISA_REFRESH_CRON).toBe('30 3 * * *');
  });
});
```

- [ ] **Step 2: Run it — expect FAIL**

Run: `pnpm exec vitest run tests/config/env.visa.test.ts`
Expected: FAIL (`env.VISA_INGEST_MODEL` is `undefined`).

- [ ] **Step 3: Implement** — in `src/config/env.ts`, add to the `base` object right after line 68 (`VISA_REFRESH_NOTIFY_CHANNEL`):

```ts
  VISA_INGEST_MODEL: z.string().min(1).default('claude-haiku-4-5'),
  VISA_REFRESH_CRON: z.string().min(1).default('0 4 * * *'),
```

- [ ] **Step 4: Update test double** — in `tests/jobs/_doubles.ts`, add to the `buildFakeEnv` literal (after `WORKERS_ENABLED: true,`):

```ts
    VISA_INGEST_MODEL: 'claude-haiku-4-5',
    VISA_REFRESH_CRON: '0 4 * * *',
```

- [ ] **Step 5: Run — expect PASS**

Run: `pnpm exec vitest run tests/config/env.visa.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add src/config/env.ts tests/jobs/_doubles.ts tests/config/env.visa.test.ts
git commit --no-gpg-sign -m "feat(visa): VISA_INGEST_MODEL + VISA_REFRESH_CRON env vars

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Migration 0005 + `visa_ingest_pages` helpers

**Files:**
- Create: `src/db/migrations/0005_visa_ingest_pages.sql`
- Create: `src/db/visa-ingest-pages.ts`
- Test: `tests/db/visa-ingest-pages.test.ts` (create)

- [ ] **Step 1: Write the migration** — create `src/db/migrations/0005_visa_ingest_pages.sql`:

```sql
CREATE TABLE visa_ingest_pages (
  passport_iso2  TEXT PRIMARY KEY CHECK (length(passport_iso2) = 2),
  source_url     TEXT    NOT NULL,
  etag           TEXT,
  content_hash   TEXT    NOT NULL,
  last_run_at    TEXT    NOT NULL
                   DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
```

- [ ] **Step 2: Write the failing test** — create `tests/db/visa-ingest-pages.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { freshTempDb as fresh } from './helpers.js';
import { getIngestPage, upsertIngestPage, touchPassportRules } from '../../src/db/visa-ingest-pages.js';

const seedWikiRule = (db: import('../../src/db/connection.js').SqliteDatabase, source: string, ts: string): void => {
  db.prepare(
    `INSERT INTO visa_rules
       (passport_country, destination_country, requirement, source, last_verified_at, verified_by_human)
     VALUES ('UA', 'DE', 'visa_free', ?, ?, ?)`,
  ).run(source, ts, source === 'manual:U1' ? 1 : 0);
};

describe('visa_ingest_pages', () => {
  it('round-trips a page row and upserts on conflict', () => {
    const { db } = fresh();
    expect(getIngestPage(db, 'UA')).toBeNull();
    upsertIngestPage(db, { passport_iso2: 'UA', source_url: 'u1', etag: 'e1', content_hash: 'h1', last_run_at: 't1' });
    expect(getIngestPage(db, 'UA')).toMatchObject({ etag: 'e1', content_hash: 'h1' });
    upsertIngestPage(db, { passport_iso2: 'UA', source_url: 'u2', etag: 'e2', content_hash: 'h2', last_run_at: 't2' });
    expect(getIngestPage(db, 'UA')).toMatchObject({ source_url: 'u2', etag: 'e2', content_hash: 'h2', last_run_at: 't2' });
  });

  it('touchPassportRules bumps only wikipedia-sourced rows, never human-verified', () => {
    const { db } = fresh();
    seedWikiRule(db, 'wikipedia', '2026-01-01T00:00:00.000Z');
    db.prepare(
      `INSERT INTO visa_rules (passport_country, destination_country, requirement, source, last_verified_at, verified_by_human)
       VALUES ('UA', 'FR', 'visa_free', 'manual:U1', '2026-01-01T00:00:00.000Z', 1)`,
    ).run();
    const changed = touchPassportRules(db, 'UA', '2026-05-31T00:00:00.000Z');
    expect(changed).toBe(1);
    const wiki = db.prepare(`SELECT last_verified_at FROM visa_rules WHERE destination_country='DE'`).get() as { last_verified_at: string };
    const manual = db.prepare(`SELECT last_verified_at FROM visa_rules WHERE destination_country='FR'`).get() as { last_verified_at: string };
    expect(wiki.last_verified_at).toBe('2026-05-31T00:00:00.000Z');
    expect(manual.last_verified_at).toBe('2026-01-01T00:00:00.000Z');
  });
});
```

- [ ] **Step 3: Run it — expect FAIL**

Run: `pnpm exec vitest run tests/db/visa-ingest-pages.test.ts`
Expected: FAIL (module `visa-ingest-pages.js` not found).

- [ ] **Step 4: Implement** — create `src/db/visa-ingest-pages.ts`:

```ts
import type { SqliteDatabase } from './connection.js';

export type IngestPageRow = Readonly<{
  passport_iso2: string;
  source_url: string;
  etag: string | null;
  content_hash: string;
  last_run_at: string;
}>;

const SELECT_SQL =
  'SELECT passport_iso2, source_url, etag, content_hash, last_run_at ' +
  'FROM visa_ingest_pages WHERE passport_iso2 = ?';

const UPSERT_SQL = `
  INSERT INTO visa_ingest_pages
    (passport_iso2, source_url, etag, content_hash, last_run_at)
  VALUES
    (@passport_iso2, @source_url, @etag, @content_hash, @last_run_at)
  ON CONFLICT(passport_iso2) DO UPDATE SET
    source_url   = excluded.source_url,
    etag         = excluded.etag,
    content_hash = excluded.content_hash,
    last_run_at  = excluded.last_run_at
`;

const TOUCH_SQL =
  "UPDATE visa_rules SET last_verified_at = ? " +
  "WHERE passport_country = ? AND source = 'wikipedia'";

export const getIngestPage = (
  db: SqliteDatabase,
  passportIso2: string,
): IngestPageRow | null => {
  const row = db.prepare(SELECT_SQL).get(passportIso2) as IngestPageRow | undefined;
  return row ?? null;
};

export const upsertIngestPage = (db: SqliteDatabase, row: IngestPageRow): void => {
  db.prepare(UPSERT_SQL).run(row);
};

export const touchPassportRules = (
  db: SqliteDatabase,
  passportIso2: string,
  nowIso: string,
): number => Number(db.prepare(TOUCH_SQL).run(nowIso, passportIso2).changes);
```

- [ ] **Step 5: Run — expect PASS**

Run: `pnpm exec vitest run tests/db/visa-ingest-pages.test.ts`
Expected: PASS (2 tests). Also re-run `pnpm exec vitest run tests/db/migrate.test.ts tests/db/country-meta.test.ts` to confirm the new migration applies cleanly.

- [ ] **Step 6: Commit**

```bash
git add src/db/migrations/0005_visa_ingest_pages.sql src/db/visa-ingest-pages.ts tests/db/visa-ingest-pages.test.ts
git commit --no-gpg-sign -m "feat(visa): visa_ingest_pages table + page-state helpers

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Incremental fetch (conditional GET + content hash)

**Files:**
- Modify: `src/services/visa-ingest/fetch.ts` (full rewrite)
- Test: `tests/services/visa-ingest/fetch-incremental.test.ts` (create)

- [ ] **Step 1: Write the failing test** — create `tests/services/visa-ingest/fetch-incremental.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { fetchPassportTable } from '../../../src/services/visa-ingest/fetch.js';

const logger = pino({ level: 'silent' });
const TABLE = '<table class="wikitable"><tr><th>Country</th><th>Visa</th></tr><tr><td>Germany</td><td>Visa not required</td></tr></table>';

const res = (status: number, body: string, etag?: string): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    headers: { get: (k: string) => (k.toLowerCase() === 'etag' && etag ? etag : null) },
  }) as unknown as Response;

describe('fetchPassportTable incremental', () => {
  it('returns notModified on 304 and sends If-None-Match', async () => {
    const fetchImpl = vi.fn(async () => res(304, '')) as unknown as typeof fetch;
    const out = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', 'etag-1');
    expect(out.notModified).toBe(true);
    expect(out.rows).toEqual([]);
    const call = (fetchImpl as unknown as { mock: { calls: [string, { headers: Record<string, string> }][] } }).mock.calls[0];
    expect(call[1].headers['If-None-Match']).toBe('etag-1');
  });

  it('returns rows + stable content hash + etag on 200', async () => {
    const fetchImpl = vi.fn(async () => res(200, TABLE, 'etag-2')) as unknown as typeof fetch;
    const a = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null);
    const b = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null);
    expect(a.notModified).toBe(false);
    expect(a.rows.length).toBeGreaterThan(0);
    expect(a.etag).toBe('etag-2');
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).not.toBeNull();
  });

  it('tolerates a Response without a headers object (etag null)', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, text: async () => TABLE }) as unknown as Response) as unknown as typeof fetch;
    const out = await fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null);
    expect(out.etag).toBeNull();
    expect(out.notModified).toBe(false);
  });

  it('throws on non-304 error status', async () => {
    const fetchImpl = vi.fn(async () => res(404, '')) as unknown as typeof fetch;
    await expect(fetchPassportTable({ fetchImpl, logger, sleepMs: 0, userAgent: 'ua' }, 'DE', 'German', null)).rejects.toThrow(/404/);
  });
});
```

- [ ] **Step 2: Run it — expect FAIL**

Run: `pnpm exec vitest run tests/services/visa-ingest/fetch-incremental.test.ts`
Expected: FAIL (`out.notModified` undefined; no `If-None-Match`).

- [ ] **Step 3: Implement** — replace the entire contents of `src/services/visa-ingest/fetch.ts` with:

```ts
import { createHash } from 'node:crypto';
import type { Logger } from '../../utils/logger.js';
import type { RawRow } from './types.js';
import { extractWikitableRows } from './extract.js';

export type FetchDeps = Readonly<{
  fetchImpl: typeof fetch;
  logger: Logger;
  sleepMs?: number;
  userAgent: string;
}>;

export type FetchResult = Readonly<{
  rows: readonly RawRow[];
  sourceUrl: string;
  etag: string | null;
  contentHash: string | null;
  notModified: boolean;
}>;

const DEFAULT_SLEEP_MS = 1_000;

const slugify = (countryDemonym: string): string =>
  countryDemonym
    .trim()
    .replace(/[‘’']/g, '')
    .replace(/\s+/g, '_');

export const wikipediaUrlFor = (countryDemonym: string): string =>
  `https://en.wikipedia.org/wiki/Visa_requirements_for_${slugify(countryDemonym)}_citizens`;

const wait = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));

const hashRows = (rows: readonly RawRow[]): string =>
  createHash('sha256').update(JSON.stringify(rows)).digest('hex');

const readEtag = (res: Response): string | null => {
  const h = (res as { headers?: { get?: (k: string) => string | null } }).headers;
  return typeof h?.get === 'function' ? (h.get('etag') ?? null) : null;
};

export const fetchPassportTable = async (
  deps: FetchDeps,
  iso2: string,
  countryDemonym: string,
  ifNoneMatch: string | null = null,
): Promise<FetchResult> => {
  const sourceUrl = wikipediaUrlFor(countryDemonym);
  const headers: Readonly<Record<string, string>> = ifNoneMatch
    ? { 'User-Agent': deps.userAgent, Accept: 'text/html', 'If-None-Match': ifNoneMatch }
    : { 'User-Agent': deps.userAgent, Accept: 'text/html' };
  const res = await deps.fetchImpl(sourceUrl, { headers });
  await wait(deps.sleepMs ?? DEFAULT_SLEEP_MS);
  if (res.status === 304) {
    return { rows: [], sourceUrl, etag: ifNoneMatch, contentHash: null, notModified: true };
  }
  if (!res.ok) {
    throw new Error(`wikipedia ${iso2} -> ${res.status}`);
  }
  const body = await res.text();
  const rows = extractWikitableRows(body, sourceUrl);
  return { rows, sourceUrl, etag: readEtag(res), contentHash: hashRows(rows), notModified: false };
};
```

- [ ] **Step 4: Run — expect PASS**

Run: `pnpm exec vitest run tests/services/visa-ingest/fetch-incremental.test.ts tests/services/visa-ingest/fetch.test.ts`
Expected: PASS. (The existing `fetch.test.ts` still passes — `fetchPassportTable` keeps the same first 3 args and still returns `rows`/`sourceUrl`.)

- [ ] **Step 5: Commit**

```bash
git add src/services/visa-ingest/fetch.ts tests/services/visa-ingest/fetch-incremental.test.ts
git commit --no-gpg-sign -m "feat(visa): conditional GET + content hash in fetchPassportTable

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Incremental `processPassport` + per-passport resilience + counts

**Files:**
- Modify: `src/services/visa-ingest/types.ts:34-42` (IngestCounts)
- Modify: `src/services/visa-ingest/index.ts` (full rewrite of the orchestration)
- Test: `tests/services/visa-ingest/incremental.test.ts` (create)

- [ ] **Step 1: Extend `IngestCounts`** — in `src/services/visa-ingest/types.ts`, replace the `IngestCounts` type (lines 34-42) with:

```ts
export type IngestCounts = Readonly<{
  passportsProcessed: number;
  rowsInserted: number;
  rowsChanged: number;
  rowsUnchanged: number;
  rowsSkippedHumanVerified: number;
  rowsQuarantined: number;
  pagesSkipped: number;
  zeroRowPassports: readonly string[];
  failedPassports: readonly string[];
  durationMs: number;
}>;
```

- [ ] **Step 2: Write the failing test** — create `tests/services/visa-ingest/incremental.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { runIngestion } from '../../../src/services/visa-ingest/index.js';
import { getIngestPage } from '../../../src/db/visa-ingest-pages.js';
import { freshTempDb as fresh } from '../../db/helpers.js';
import type { NormalizedRow } from '../../../src/services/visa-ingest/types.js';

const logger = pino({ level: 'silent' });
const TABLE = '<table class="wikitable"><tr><th>Country</th><th>Visa</th></tr><tr><td>Germany</td><td>Visa not required</td></tr></table>';

const okRes = (body: string, etag: string | null): Response =>
  ({ ok: true, status: 200, text: async () => body, headers: { get: (k: string) => (k.toLowerCase() === 'etag' ? etag : null) } }) as unknown as Response;
const notModifiedRes = (): Response =>
  ({ ok: false, status: 304, text: async () => '', headers: { get: () => null } }) as unknown as Response;

const normRow = (): NormalizedRow => ({
  passportCountry: 'DE', destinationCountry: 'DE', requirement: 'visa_free',
  maxStayDays: 90, passportValidityMonths: null, returnTicketRequired: false,
  onwardTravelRequired: false, notes: null, sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_German_citizens',
});
const toolUse = (input: unknown) =>
  ({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'tool_use', stop_sequence: null, usage: {}, content: [{ type: 'tool_use', id: 't', name: 'visa_rule', input }] }) as never;
const stubLlm = () => {
  const create = vi.fn(async () => toolUse(normRow()));
  return { messages: { create } } as never;
};
const deps = (db: import('../../../src/db/connection.js').SqliteDatabase, fetchImpl: typeof fetch) =>
  ({ db, logger, now: () => new Date('2026-05-31T00:00:00.000Z'), fetchImpl, llmClient: stubLlm(), userAgent: 'ua', sleepMs: 0, quarantineDir: undefined, llmModel: 'claude-haiku-4-5' });

describe('runIngestion incremental + resilience', () => {
  it('skips a passport whose page content hash is unchanged (no LLM call, last_verified_at bumped)', async () => {
    const { db } = fresh();
    const stub = stubLlm();
    const fetchImpl = vi.fn(async () => okRes(TABLE, 'e1')) as unknown as typeof fetch;
    const d = { db, logger, now: () => new Date('2026-05-31T00:00:00.000Z'), fetchImpl, llmClient: stub, userAgent: 'ua', sleepMs: 0, llmModel: 'claude-haiku-4-5' };
    const first = await runIngestion(d, { runId: 'r1', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(first.rowsInserted).toBe(1);
    expect(getIngestPage(db, 'DE')?.content_hash).toBeTruthy();
    const callsAfterFirst = (stub as unknown as { messages: { create: { mock: { calls: unknown[] } } } }).messages.create.mock.calls.length;
    const second = await runIngestion({ ...d, now: () => new Date('2026-06-01T00:00:00.000Z') }, { runId: 'r2', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(second.pagesSkipped).toBe(1);
    expect(second.rowsInserted).toBe(0);
    const callsAfterSecond = (stub as unknown as { messages: { create: { mock: { calls: unknown[] } } } }).messages.create.mock.calls.length;
    expect(callsAfterSecond).toBe(callsAfterFirst);
    const bumped = db.prepare(`SELECT last_verified_at FROM visa_rules WHERE passport_country='DE' AND destination_country='DE'`).get() as { last_verified_at: string };
    expect(bumped.last_verified_at).toBe('2026-06-01T00:00:00.000Z');
  });

  it('skips on 304', async () => {
    const { db } = fresh();
    const fetchImpl = vi.fn(async () => notModifiedRes()) as unknown as typeof fetch;
    db.prepare(`INSERT INTO visa_ingest_pages (passport_iso2, source_url, etag, content_hash, last_run_at) VALUES ('DE','u','e1','h1','t0')`).run();
    const counts = await runIngestion(deps(db, fetchImpl), { runId: 'r', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(counts.pagesSkipped).toBe(1);
  });

  it('records a passport with zero extracted rows', async () => {
    const { db } = fresh();
    const fetchImpl = vi.fn(async () => okRes('<html>no table</html>', 'e1')) as unknown as typeof fetch;
    const counts = await runIngestion(deps(db, fetchImpl), { runId: 'r', passports: [{ iso2: 'DE', demonym: 'German' }] });
    expect(counts.zeroRowPassports).toContain('DE');
  });

  it('is resilient: one passport fetch failure does not abort the run', async () => {
    const { db } = fresh();
    const fetchImpl = vi.fn(async (url: string) =>
      String(url).includes('German') ? ({ ok: false, status: 500, text: async () => '', headers: { get: () => null } } as unknown as Response) : okRes(TABLE, 'e1'),
    ) as unknown as typeof fetch;
    const counts = await runIngestion(deps(db, fetchImpl), {
      runId: 'r',
      passports: [{ iso2: 'DE', demonym: 'German' }, { iso2: 'US', demonym: 'American' }],
    });
    expect(counts.failedPassports).toContain('DE');
    expect(counts.passportsProcessed).toBe(2);
  });
});
```

- [ ] **Step 3: Run it — expect FAIL**

Run: `pnpm exec vitest run tests/services/visa-ingest/incremental.test.ts`
Expected: FAIL (`pagesSkipped`/`failedPassports` undefined; no skip logic).

- [ ] **Step 4: Implement** — replace the entire contents of `src/services/visa-ingest/index.ts` with:

```ts
import type { SqliteDatabase } from '../../db/connection.js';
import type { AnthropicLike } from '../../integrations/llm/intents/_shared.js';
import type { Logger } from '../../utils/logger.js';
import { fetchPassportTable } from './fetch.js';
import { buildNormalizeRows, type FailedRow } from './normalize.js';
import { appendQuarantine } from './quarantine.js';
import { writeRows } from './write.js';
import {
  getIngestPage,
  upsertIngestPage,
  touchPassportRules,
} from '../../db/visa-ingest-pages.js';
import type { IngestCounts, QuarantineEntry, WriteCounts } from './types.js';

export type Passport = Readonly<{ iso2: string; demonym: string }>;

export type IngestionDeps = Readonly<{
  db: SqliteDatabase;
  logger: Logger;
  now: () => Date;
  fetchImpl: typeof fetch;
  llmClient: AnthropicLike;
  userAgent: string;
  sleepMs?: number;
  quarantineDir?: string;
  llmModel?: string;
}>;

export type IngestionOpts = Readonly<{
  runId: string;
  passports: readonly Passport[];
}>;

const ZERO_WRITE: WriteCounts = { inserted: 0, changed: 0, unchanged: 0, skippedHumanVerified: 0 };

const sumWrite = (a: WriteCounts, b: WriteCounts): WriteCounts => ({
  inserted: a.inserted + b.inserted,
  changed: a.changed + b.changed,
  unchanged: a.unchanged + b.unchanged,
  skippedHumanVerified: a.skippedHumanVerified + b.skippedHumanVerified,
});

const toQuarantineEntries = (
  failed: readonly FailedRow[],
  runId: string,
  passportIso2: string,
  at: string,
): readonly QuarantineEntry[] =>
  failed.map((f) => ({ runId, passportCountry: passportIso2, rawInput: f.row, error: f.error, at }));

type PassportTotals = Readonly<{
  write: WriteCounts;
  quarantined: number;
  skipped: boolean;
  zeroRows: boolean;
  failed: boolean;
}>;

const ZERO_TOTALS: PassportTotals = { write: ZERO_WRITE, quarantined: 0, skipped: false, zeroRows: false, failed: false };

const processPassport = async (
  deps: IngestionDeps,
  runId: string,
  normalize: ReturnType<typeof buildNormalizeRows>,
  p: Passport,
): Promise<PassportTotals> => {
  const nowIso = deps.now().toISOString();
  const page = getIngestPage(deps.db, p.iso2);
  const fetched = await fetchPassportTable(
    { fetchImpl: deps.fetchImpl, logger: deps.logger, sleepMs: deps.sleepMs, userAgent: deps.userAgent },
    p.iso2,
    p.demonym,
    page?.etag ?? null,
  );
  const unchanged = fetched.notModified || (page !== null && fetched.contentHash === page.content_hash);
  if (unchanged) {
    touchPassportRules(deps.db, p.iso2, nowIso);
    upsertIngestPage(deps.db, {
      passport_iso2: p.iso2,
      source_url: fetched.sourceUrl,
      etag: fetched.etag ?? page?.etag ?? null,
      content_hash: fetched.contentHash ?? page?.content_hash ?? '',
      last_run_at: nowIso,
    });
    return { ...ZERO_TOTALS, skipped: true };
  }
  const { ok, failed } = await normalize(p.iso2, fetched.rows);
  const write = writeRows({ db: deps.db, logger: deps.logger, now: deps.now }, runId, ok);
  await appendQuarantine(toQuarantineEntries(failed, runId, p.iso2, nowIso), runId, deps.quarantineDir);
  upsertIngestPage(deps.db, {
    passport_iso2: p.iso2,
    source_url: fetched.sourceUrl,
    etag: fetched.etag,
    content_hash: fetched.contentHash ?? '',
    last_run_at: nowIso,
  });
  return { write, quarantined: failed.length, skipped: false, zeroRows: fetched.rows.length === 0, failed: false };
};

const safeProcess = async (
  deps: IngestionDeps,
  runId: string,
  normalize: ReturnType<typeof buildNormalizeRows>,
  p: Passport,
): Promise<PassportTotals> => {
  try {
    return await processPassport(deps, runId, normalize, p);
  } catch (err) {
    deps.logger.warn(
      { event: 'visa_ingest.passport_failed', runId, passport: p.iso2, error: err instanceof Error ? err.message : String(err) },
      'visa_ingest.passport_failed',
    );
    return { ...ZERO_TOTALS, failed: true };
  }
};

type Acc = Readonly<{
  write: WriteCounts;
  quarantined: number;
  pagesSkipped: number;
  zeroRowPassports: readonly string[];
  failedPassports: readonly string[];
}>;

const INITIAL_ACC: Acc = { write: ZERO_WRITE, quarantined: 0, pagesSkipped: 0, zeroRowPassports: [], failedPassports: [] };

export const runIngestion = async (
  deps: IngestionDeps,
  opts: IngestionOpts,
): Promise<IngestCounts> => {
  const startedAt = Date.now();
  const normalize = buildNormalizeRows(deps.llmClient, deps.llmModel);
  const acc = await opts.passports.reduce<Promise<Acc>>(
    (accP, p) =>
      accP.then(async (a) => {
        const t = await safeProcess(deps, opts.runId, normalize, p);
        return {
          write: sumWrite(a.write, t.write),
          quarantined: a.quarantined + t.quarantined,
          pagesSkipped: a.pagesSkipped + (t.skipped ? 1 : 0),
          zeroRowPassports: t.zeroRows ? [...a.zeroRowPassports, p.iso2] : a.zeroRowPassports,
          failedPassports: t.failed ? [...a.failedPassports, p.iso2] : a.failedPassports,
        };
      }),
    Promise.resolve(INITIAL_ACC),
  );
  const counts: IngestCounts = {
    passportsProcessed: opts.passports.length,
    rowsInserted: acc.write.inserted,
    rowsChanged: acc.write.changed,
    rowsUnchanged: acc.write.unchanged,
    rowsSkippedHumanVerified: acc.write.skippedHumanVerified,
    rowsQuarantined: acc.quarantined,
    pagesSkipped: acc.pagesSkipped,
    zeroRowPassports: acc.zeroRowPassports,
    failedPassports: acc.failedPassports,
    durationMs: Date.now() - startedAt,
  };
  deps.logger.info({ event: 'visa_ingest.run', runId: opts.runId, ...counts }, 'visa_ingest.run');
  return counts;
};

export { fetchPassportTable } from './fetch.js';
export { buildNormalizeRows } from './normalize.js';
export { writeRows } from './write.js';
export { appendQuarantine } from './quarantine.js';
export type { NormalizedRow, RawRow, IngestCounts, QuarantineEntry, VisaRequirement } from './types.js';
```

- [ ] **Step 5: Run — expect PASS**

Run: `pnpm exec vitest run tests/services/visa-ingest`
Expected: PASS, including the existing `index.test.ts` (its `fakeFetch` returns `{ok:true,status:200,text}` with no headers → first run is a 200, `contentHash` computed, rows written; `toMatchObject` ignores the new count fields).

- [ ] **Step 6: Commit**

```bash
git add src/services/visa-ingest/types.ts src/services/visa-ingest/index.ts tests/services/visa-ingest/incremental.test.ts
git commit --no-gpg-sign -m "feat(visa): incremental page-skip + per-passport resilience in runIngestion

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Thread `llmModel`, extend `RefreshTotals`, copy pages in dry-run

**Files:**
- Modify: `src/cli/visa-refresh/format.ts:6-13` (RefreshTotals) and `:90-94` (totalsLine)
- Modify: `src/cli/visa-refresh.ts` (local IngestionDeps + main llmModel + report.totals mapping)
- Modify: `src/cli/visa-refresh/snapshot.ts` (copy visa_ingest_pages)
- Test: `tests/cli/visa-refresh/totals.test.ts` (create)

- [ ] **Step 1: Write the failing test** — create `tests/cli/visa-refresh/totals.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { formatStdout, type RefreshReport } from '../../../src/cli/visa-refresh/format.js';

const report: RefreshReport = {
  runId: 'r1',
  mode: 'apply',
  visa: { added: [], changed: [], removed: [] },
  transit: { added: [], changed: [], removed: [] },
  totals: {
    rowsInserted: 0, rowsChanged: 0, rowsUnchanged: 5, rowsSkippedHumanVerified: 1,
    rowsQuarantined: 2, pagesSkipped: 3, zeroRowPassports: ['NG'], failedPassports: ['AR'], durationMs: 10,
  },
};

describe('formatStdout totals', () => {
  it('includes pagesSkipped, zeroRows, failed', () => {
    const out = formatStdout(report);
    expect(out).toContain('pagesSkipped=3');
    expect(out).toContain('zeroRows=NG');
    expect(out).toContain('failed=AR');
  });
});
```

- [ ] **Step 2: Run it — expect FAIL**

Run: `pnpm exec vitest run tests/cli/visa-refresh/totals.test.ts`
Expected: FAIL (type error: `RefreshTotals` has no `pagesSkipped`; / assertion fails).

- [ ] **Step 3: Extend `RefreshTotals`** — in `src/cli/visa-refresh/format.ts`, replace the `RefreshTotals` type (lines 6-13) with:

```ts
export type RefreshTotals = Readonly<{
  rowsInserted: number;
  rowsChanged: number;
  rowsUnchanged: number;
  rowsSkippedHumanVerified: number;
  rowsQuarantined: number;
  pagesSkipped: number;
  zeroRowPassports: readonly string[];
  failedPassports: readonly string[];
  durationMs: number;
}>;
```

- [ ] **Step 4: Update `totalsLine`** — in `src/cli/visa-refresh/format.ts`, replace the `totalsLine` function (lines 90-94) with:

```ts
const totalsLine = (report: RefreshReport): string => {
  const t = report.totals;
  const visa = report.visa;
  const zero = t.zeroRowPassports.length === 0 ? '-' : t.zeroRowPassports.join('+');
  const failed = t.failedPassports.length === 0 ? '-' : t.failedPassports.join('+');
  return `totals: added=${visa.added.length} changed=${visa.changed.length} removed=${visa.removed.length} unchanged=${t.rowsUnchanged} skippedHumanVerified=${t.rowsSkippedHumanVerified} quarantined=${t.rowsQuarantined} pagesSkipped=${t.pagesSkipped} zeroRows=${zero} failed=${failed}  durationMs=${t.durationMs}`;
};
```

- [ ] **Step 5: Thread `llmModel` + map new totals in `src/cli/visa-refresh.ts`.**

  (a) Add `llmModel?: string;` to the local `IngestionDeps` type — insert after line 36 (`quarantineDir: string;`):

```ts
  llmModel?: string;
```

  (b) Map the 3 new totals — in `runRefresh`, replace the `totals:` block (lines 74-81) with:

```ts
    totals: {
      rowsInserted: counts.rowsInserted,
      rowsChanged: counts.rowsChanged,
      rowsUnchanged: counts.rowsUnchanged,
      rowsSkippedHumanVerified: counts.rowsSkippedHumanVerified,
      rowsQuarantined: counts.rowsQuarantined,
      pagesSkipped: counts.pagesSkipped,
      zeroRowPassports: counts.zeroRowPassports,
      failedPassports: counts.failedPassports,
      durationMs: counts.durationMs,
    },
```

  (c) Pass the cheap model in `main()` — in the `ingestion:` object (after line 155 `quarantineDir: 'data/quarantine',`) add:

```ts
      llmModel: env.VISA_INGEST_MODEL,
```

- [ ] **Step 6: Copy pages in dry-run** — in `src/cli/visa-refresh/snapshot.ts`, add this function after `copyTransitRules` (after line 90):

```ts
const copyIngestPages = (live: SqliteDatabase, scratch: SqliteDatabase): void => {
  const rows = live
    .prepare('SELECT passport_iso2, source_url, etag, content_hash, last_run_at FROM visa_ingest_pages')
    .all() as readonly { passport_iso2: string; source_url: string; etag: string | null; content_hash: string; last_run_at: string }[];
  const stmt = scratch.prepare(
    'INSERT INTO visa_ingest_pages (passport_iso2, source_url, etag, content_hash, last_run_at) VALUES (?, ?, ?, ?, ?)',
  );
  const tx = scratch.transaction((batch: typeof rows) => {
    batch.forEach((r) => stmt.run(r.passport_iso2, r.source_url, r.etag, r.content_hash, r.last_run_at));
  });
  tx(rows);
};
```

  Then add `copyIngestPages(live, scratch);` inside `cloneToScratch` (after `copyTransitRules(live, scratch);`, line 97).

- [ ] **Step 7: Run — expect PASS**

Run: `pnpm exec vitest run tests/cli/visa-refresh && pnpm typecheck`
Expected: PASS (new totals test + existing visa-refresh tests + clean typecheck).

- [ ] **Step 8: Commit**

```bash
git add src/cli/visa-refresh.ts src/cli/visa-refresh/format.ts src/cli/visa-refresh/snapshot.ts tests/cli/visa-refresh/totals.test.ts
git commit --no-gpg-sign -m "feat(visa): thread VISA_INGEST_MODEL + surface skip/zero/failed totals

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Passport list → the 18 HR nationalities

**Files:**
- Modify: `src/cli/visa-refresh/passports.ts:3-16` (PASSPORT_DEMONYMS)
- Modify: `tests/db/country-meta.test.ts:10-12` (REQUIRED_PASSPORT_COUNTRIES)
- Test: `tests/cli/visa-refresh/passports.test.ts` (create)

- [ ] **Step 1: Verify the Wikipedia slugs first.** For each demonym below, confirm `https://en.wikipedia.org/wiki/Visa_requirements_for_<Demonym>_citizens` resolves (HTTP 200, not a redirect to a different title). Use WebFetch with the prompt "Does this page exist and is it titled 'Visa requirements for X citizens'? Answer yes/no and the exact title." The error-prone one is **AR → Argentine** (NOT "Argentinian"). If any slug 404s, find the correct demonym on Wikipedia before proceeding.

- [ ] **Step 2: Write the failing test** — create `tests/cli/visa-refresh/passports.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { PASSPORT_DEMONYMS, DEFAULT_PASSPORT_ISO2, resolvePassports } from '../../../src/cli/visa-refresh/passports.js';

const EXPECTED = ['RU', 'MX', 'BY', 'US', 'CO', 'RO', 'AR', 'MA', 'EC', 'BR', 'UA', 'AM', 'BG', 'NG', 'CA', 'DE', 'RS', 'VE'];

describe('passport demonyms (18 HR nationalities)', () => {
  it('covers exactly the 18 canonical ISO codes', () => {
    expect([...DEFAULT_PASSPORT_ISO2].sort()).toEqual([...EXPECTED].sort());
  });

  it('maps each to a non-empty demonym', () => {
    EXPECTED.forEach((iso2) => expect(PASSPORT_DEMONYMS[iso2]?.length ?? 0).toBeGreaterThan(0));
  });

  it('resolvePassports(undefined) returns all 18', () => {
    expect(resolvePassports(undefined).length).toBe(18);
  });

  it('AR resolves to the Argentine demonym (Wikipedia title)', () => {
    expect(PASSPORT_DEMONYMS.AR).toBe('Argentine');
  });
});
```

- [ ] **Step 3: Run it — expect FAIL**

Run: `pnpm exec vitest run tests/cli/visa-refresh/passports.test.ts`
Expected: FAIL (current map has 12 different entries).

- [ ] **Step 4: Implement** — in `src/cli/visa-refresh/passports.ts`, replace the `PASSPORT_DEMONYMS` object (lines 3-16) with:

```ts
export const PASSPORT_DEMONYMS: Readonly<Record<string, string>> = Object.freeze({
  RU: 'Russian',
  MX: 'Mexican',
  BY: 'Belarusian',
  US: 'American',
  CO: 'Colombian',
  RO: 'Romanian',
  AR: 'Argentine',
  MA: 'Moroccan',
  EC: 'Ecuadorian',
  BR: 'Brazilian',
  UA: 'Ukrainian',
  AM: 'Armenian',
  BG: 'Bulgarian',
  NG: 'Nigerian',
  CA: 'Canadian',
  DE: 'German',
  RS: 'Serbian',
  VE: 'Venezuelan',
});
```

- [ ] **Step 5: Sync the country-meta test** — in `tests/db/country-meta.test.ts`, replace `REQUIRED_PASSPORT_COUNTRIES` (lines 10-12) with:

```ts
const REQUIRED_PASSPORT_COUNTRIES = [
  'RU', 'MX', 'BY', 'US', 'CO', 'RO', 'AR', 'MA', 'EC', 'BR', 'UA', 'AM', 'BG', 'NG', 'CA', 'DE', 'RS', 'VE',
] as const;
```

- [ ] **Step 6: Run — expect PASS**

Run: `pnpm exec vitest run tests/cli/visa-refresh/passports.test.ts tests/db/country-meta.test.ts`
Expected: PASS (all 18 are present in `ISO_3166_COUNTRIES`, verified).

- [ ] **Step 7: Commit**

```bash
git add src/cli/visa-refresh/passports.ts tests/db/country-meta.test.ts tests/cli/visa-refresh/passports.test.ts
git commit --no-gpg-sign -m "feat(visa): set passport set to the 18 HR nationalities

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Seed `country_meta` at boot

**Files:**
- Modify: `src/index.ts:28-29` (import) and `:105-107` (call)

- [ ] **Step 1: Run `gitnexus_impact`** on `boot` (upstream) and confirm it is an entrypoint with no internal callers (LOW risk).

- [ ] **Step 2: Add the import** — in `src/index.ts`, add after line 29 (`import { runMigrations, setupCheckpointer } ...`):

```ts
import { seedCountryMeta } from './db/country-meta.js';
```

- [ ] **Step 3: Call the seed** — in `boot()`, replace lines 105-107:

```ts
  runMigrations(db);
  await setupCheckpointer(db);
  logger.info({ event: 'db-ready', path: env.DB_PATH }, 'sqlite migrations applied');
```

  with:

```ts
  runMigrations(db);
  const seededCountries = seedCountryMeta(db);
  await setupCheckpointer(db);
  logger.info({ event: 'db-ready', path: env.DB_PATH, seededCountries }, 'sqlite migrations applied');
```

- [ ] **Step 4: Verify** — `pnpm typecheck` (boot has no unit test in this codebase; correctness is covered by `seedCountryMeta`'s own tests and the cold-run verification in Task 9). Expected: typecheck PASS.

- [ ] **Step 5: Commit**

```bash
git add src/index.ts
git commit --no-gpg-sign -m "feat(visa): seed country_meta at boot

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: `visa-refresh` queue + handler + scheduler + slackPost wiring

**Files:**
- Modify: `src/jobs/queue-names.ts`
- Modify: `src/jobs/options.ts`
- Modify: `src/jobs/types.ts:39-49` (HandlerDeps)
- Create: `src/jobs/handlers/visa-refresh.ts`
- Modify: `src/jobs/handlers/index.ts`
- Modify: `src/jobs/scheduler.ts`
- Modify: `src/index.ts` (build + pass slackPost)
- Modify: `tests/jobs/scheduler.redis.test.ts`
- Test: `tests/jobs/handlers/visa-refresh.test.ts` (create)

- [ ] **Step 1: Add the queue** — in `src/jobs/queue-names.ts`: add `visaRefresh: 'visa-refresh',` to the `QUEUE` object (after `offerRefresh`, line 8), and add `QUEUE.visaRefresh,` to `ALL_MAIN_QUEUES` (after `QUEUE.offerRefresh`, line 24).

- [ ] **Step 2: Add job options** — in `src/jobs/options.ts`, append:

```ts
export const visaRefreshJobOptions = (env: Env): JobsOptions => ({
  ...defaultJobOptions(env),
  attempts: 1,
});
```

(One attempt: a daily ingest is idempotent and self-heals next day; retry storms of thousands of LLM calls are undesirable.)

- [ ] **Step 3: Add optional `slackPost` to `HandlerDeps`** — in `src/jobs/types.ts`, add inside the `HandlerDeps` type (after `logger: pino.Logger;`, line 48):

```ts
  slackPost?: (
    channel: string,
    blocks: readonly Readonly<Record<string, unknown>>[],
    fallbackText: string,
  ) => Promise<unknown>;
```

- [ ] **Step 4: Write the failing handler test** — create `tests/jobs/handlers/visa-refresh.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { buildHarness } from '../_doubles.js';
import {
  visaRefreshRunDeps,
  shouldAlert,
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
});
```

- [ ] **Step 5: Run it — expect FAIL**

Run: `pnpm exec vitest run tests/jobs/handlers/visa-refresh.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 6: Implement the handler** — create `src/jobs/handlers/visa-refresh.ts`:

```ts
import Anthropic from '@anthropic-ai/sdk';
import type { Job, Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import { runRefresh, type RunRefreshDeps } from '../../cli/visa-refresh.js';
import { resolvePassports } from '../../cli/visa-refresh/passports.js';
import type { RefreshReport } from '../../cli/visa-refresh/format.js';
import { expandGroupRules } from '../../services/visa-ingest/expand-group-rules.js';
import { loadVisaGroups } from '../../config/visa-groups.js';

const QUARANTINE_ALERT_THRESHOLD = 25;

const noopPost: NonNullable<HandlerDeps['slackPost']> = async () => undefined;

export type RunCtx = Readonly<{
  runId: string;
  now: () => Date;
  fetchImpl: typeof fetch;
  llmClient: Anthropic;
}>;

export const visaRefreshRunDeps = (deps: HandlerDeps, ctx: RunCtx): RunRefreshDeps => {
  const channel = deps.env.VISA_REFRESH_NOTIFY_CHANNEL;
  const post = deps.slackPost ?? noopPost;
  return {
    live: deps.db,
    apply: true,
    notify: Boolean(deps.slackPost && channel),
    passports: resolvePassports(undefined),
    runId: ctx.runId,
    ingestion: {
      logger: deps.logger,
      now: ctx.now,
      fetchImpl: ctx.fetchImpl,
      llmClient: ctx.llmClient as never,
      userAgent: 'travel-agent/visa-refresh',
      sleepMs: 1_000,
      quarantineDir: 'data/quarantine',
      llmModel: deps.env.VISA_INGEST_MODEL,
    },
    stdout: () => undefined,
    notifyChannel: channel,
    slackPost: post,
    logger: deps.logger,
  };
};

export const shouldAlert = (report: RefreshReport): boolean =>
  report.totals.zeroRowPassports.length > 0 ||
  report.totals.failedPassports.length > 0 ||
  report.totals.rowsQuarantined >= QUARANTINE_ALERT_THRESHOLD;

export const alertBlocks = (report: RefreshReport): readonly Readonly<Record<string, unknown>>[] => {
  const t = report.totals;
  const text =
    `:warning: *visa:refresh needs attention* — runId=\`${report.runId}\`\n` +
    `• failed passports: ${t.failedPassports.length ? t.failedPassports.join(', ') : '—'}\n` +
    `• zero-row passports: ${t.zeroRowPassports.length ? t.zeroRowPassports.join(', ') : '—'}\n` +
    `• quarantined rows: ${t.rowsQuarantined}`;
  return [{ type: 'section', text: { type: 'mrkdwn', text } }];
};

export const makeVisaRefreshHandler = (deps: HandlerDeps): Processor<JobData> => {
  const llmClient = new Anthropic({ apiKey: deps.env.ANTHROPIC_API_KEY });
  return async (_job: Job<JobData>): Promise<void> => {
    deps.queries.healthCheck(deps.db);
    const runId = `visa-daily-${new Date().toISOString()}`;
    const report = await runRefresh(
      visaRefreshRunDeps(deps, { runId, now: () => new Date(), fetchImpl: fetch, llmClient }),
    ).catch((err: unknown) => {
      deps.logger.error(
        { event: 'visa_refresh.run_failed', error: err instanceof Error ? err.message : String(err) },
        'visa-refresh job failed',
      );
      return null;
    });
    const groups = expandGroupRules({ db: deps.db, loadGroups: () => loadVisaGroups(), now: () => new Date() });
    deps.logger.info({ event: 'visa_refresh.group_expand', ...groups }, 'visa-refresh group expansion');
    const channel = deps.env.VISA_REFRESH_NOTIFY_CHANNEL;
    if (report && deps.slackPost && channel && shouldAlert(report)) {
      await deps
        .slackPost(channel, alertBlocks(report), `visa:refresh warning runId=${report.runId}`)
        .catch(() => undefined);
    }
  };
};
```

- [ ] **Step 7: Register the handler** — in `src/jobs/handlers/index.ts`: add the import `import { makeVisaRefreshHandler } from './visa-refresh.js';` (after line 9) and the entry `[QUEUE.visaRefresh]: makeVisaRefreshHandler,` to `HANDLER_FACTORIES` (after the `offerRefresh` entry, line 22).

- [ ] **Step 8: Schedule it** — in `src/jobs/scheduler.ts`:

  (a) Import: change line 16 to `import { sheetSyncJobOptions, visaRefreshJobOptions } from './options.js';`

  (b) Add optional input — in `SchedulerStartInput` (after `logger: pino.Logger;`, line 26) add:

```ts
  slackPost?: HandlerDeps['slackPost'];
```

  (c) Add the upsert function after `upsertSheetSync` (after line 57):

```ts
const upsertVisaRefresh = async (queues: Queues, env: Env): Promise<void> => {
  await queues[QUEUE.visaRefresh].upsertJobScheduler(
    'visa-refresh',
    { pattern: env.VISA_REFRESH_CRON, tz: 'UTC' },
    {
      name: QUEUE.visaRefresh,
      data: { bookingId: 'visa-refresh', enqueuedAt: Date.now() },
      opts: visaRefreshJobOptions(env),
    },
  );
};
```

  (d) Wire `slackPost` into the `HandlerDeps` built in `startScheduler` (in the `deps` object, after `logger: input.logger,`, line 75):

```ts
    slackPost: input.slackPost,
```

  (e) Register the schedule — after `await upsertSheetSync(queues, input.env);` (line 78) add:

```ts
  await upsertVisaRefresh(queues, input.env);
```

- [ ] **Step 9: Build + pass `slackPost` from boot** — in `src/index.ts`:

  (a) Import `sendBlocks` — add after line 16 (`import { buildJobsPort, buildSheetsPort } ...`):

```ts
import { sendBlocks } from './integrations/slack.js';
```

  (b) In `boot()`, just before the `const scheduler = ...` block (line 179), build the post fn:

```ts
  const visaSlackPost = slackApp
    ? (channel: string, blocks: readonly Readonly<Record<string, unknown>>[], fallback: string) =>
        sendBlocks({ app: slackApp, logger }, channel, blocks, fallback)
    : undefined;
```

  (c) Pass it into `startScheduler({ ... })` — add `slackPost: visaSlackPost,` to the input object (after `logger,`, line 188).

- [ ] **Step 10: Update the Redis scheduler test** — in `tests/jobs/scheduler.redis.test.ts`:

  (a) add `VISA_REFRESH_CRON: '0 4 * * *'` to the `buildFakeEnv({...})` overrides (line 33-36).

  (b) add `'visa-refresh'` to the `all` obliterate array (after `'offer-refresh',`, line 70).

  (c) change the `'exposes all eight queues'` test to nine:

```ts
  it('exposes all nine queues', () => {
    expect(Object.keys(handle!.queues).length).toBe(9);
  });

  it('creates a visa-refresh repeatable scheduler with the cron pattern', async () => {
    const schedulers = await handle!.queues['visa-refresh'].getJobSchedulers();
    expect(schedulers.length).toBeGreaterThanOrEqual(1);
    expect(schedulers[0]?.pattern).toBe('0 4 * * *');
  });
```

- [ ] **Step 11: Run — expect PASS**

Run: `pnpm exec vitest run tests/jobs && pnpm typecheck`
Expected: PASS. The Redis-gated tests self-skip locally (no `REDIS_URL`); the handler unit tests and typecheck pass.

- [ ] **Step 12: Commit**

```bash
git add src/jobs/ src/index.ts tests/jobs/
git commit --no-gpg-sign -m "feat(visa): daily visa-refresh BullMQ job + scheduler + monitoring

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 9: `.env.example` + final verification

**Files:**
- Modify: `.env.example`

- [ ] **Step 1: Document the env vars** — in `.env.example`, near the existing `VISA_REFRESH_NOTIFY_CHANNEL` line, add:

```bash
# Daily visa refresh (TBA-39)
VISA_INGEST_MODEL=claude-haiku-4-5
VISA_REFRESH_CRON=0 4 * * *
```

- [ ] **Step 2: Full gate** — run:

```bash
pnpm typecheck && pnpm exec vitest run tests/config tests/db tests/services/visa-ingest tests/cli/visa-refresh tests/jobs
```

Expected: typecheck PASS; all listed suites PASS (Redis-gated tests skipped without `REDIS_URL`).

- [ ] **Step 3: Security/PII audit** — invoke the `secrets-and-pii-auditor` subagent over the diff (touches `src/integrations`-adjacent paths, external Wikipedia content, and Slack send paths). Address any findings. Confirm: no passport data beyond ISO-2; Wikipedia content still flows through `sanitizeText`/`wrapForLlm` (unchanged in `intents/visa-rule.ts`); no secrets logged (the run summary logs counts only).

- [ ] **Step 4: `gitnexus_detect_changes()`** — confirm only the expected symbols/flows changed; re-index if prompted.

- [ ] **Step 5: Optional cold-run smoke (manual, network).** With a real `.env`, run a dry run against one passport to confirm the slug + extraction + Haiku normalization work end-to-end without writing live:

```bash
pnpm visa:refresh --passports=UA
```

Expected: stdout report with `pagesSkipped=` line; no exceptions. (Drop `--apply` to keep it a dry run.) Then the first scheduled `--apply` (or `pnpm visa:refresh --apply`) populates the live table.

- [ ] **Step 6: Commit**

```bash
git add .env.example
git commit --no-gpg-sign -m "docs(visa): document VISA_INGEST_MODEL + VISA_REFRESH_CRON in .env.example

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Done criteria

- `visa-refresh` BullMQ job registered (cron `0 4 * * *`, UTC), reusing `runRefresh({apply:true, notify, llmModel: claude-haiku-4-5})` then `expandGroupRules`.
- Unchanged Wikipedia pages skip the LLM (conditional GET / content hash) and only bump `last_verified_at`.
- One failing/zero-row passport does not abort the run; it surfaces in the run summary and a Slack alert.
- `country_meta` seeded at boot; passport set = the 18 HR nationalities.
- Human-verified rows (`verified_by_human=1`) never overwritten (unchanged `write.ts` semantics — covered by existing tests).
- `transit_rules`, city data, and disclaimer copy untouched (out of scope).
- Full gate green; PII audit clean.
