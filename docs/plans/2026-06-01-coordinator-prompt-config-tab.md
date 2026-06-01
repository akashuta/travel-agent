# Coordinator Prompt Config Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a web "Config" tab that lets any authenticated user view and edit the `coordinator_prompt` (trip rules injected into the flight-search recommendation LLM call), persisting to SQLite and syncing back to Google Sheets.

**Architecture:** New guarded Fastify route module `src/server/api/config.ts` (`GET`/`PUT /api/config/coordinator-prompt`) reading/writing the existing `config` table via `getConfig`/`setConfig`. A new `writeConfig` method on the lower-level `SheetsClient` syncs the value back to the Google Sheet (two-way sync). A new React page `web/src/pages/Config.tsx` plus a `/config` route render a textarea editor.

**Tech Stack:** Fastify, zod, better-sqlite3, googleapis (Sheets v4), React 19 + TanStack Query/Router, Tailwind, Vitest.

**Spec:** `docs/specs/2026-06-01-coordinator-prompt-config-tab.md`

---

## File Structure

- **Create** `src/server/api/config.ts` — `registerConfigRoutes(app, { db, guard, sheetsClient })`.
- **Create** `tests/server/api-config.test.ts` — route tests (mirrors `tests/server/api-dashboard.test.ts`).
- **Create** `web/src/pages/Config.tsx` — query + form editor.
- **Create** `web/src/pages/Config.test.tsx` — page tests (mirrors `web/src/pages/Dashboard.test.tsx`).
- **Modify** `src/integrations/sheets.ts` — add `writeConfig` fn, add to `SheetsClient` type, add to `buildSheetsClient` return.
- **Modify** `tests/integrations/sheets.test.ts` — add `writeConfig` cases (reuse existing `buildApi`/`lastCall`).
- **Modify** `src/server.ts` — `ServerDeps.sheetsClient?`, import + register the config routes.
- **Modify** `src/index.ts` — hoist a `sheetsClient` const, pass it into `buildServer`.
- **Modify** `web/src/api.ts` — `getCoordinatorPrompt` / `setCoordinatorPrompt`.
- **Modify** `web/src/router.tsx` — `/config` route + nav link.

> **Before editing source symbols:** the repo requires `gitnexus_impact` before changing a function and `gitnexus_detect_changes` before committing (CLAUDE.md → GitNexus). The index is currently stale — run `npx gitnexus analyze` (or the global `gitnexus` binary, per memory) once before Task 3 (which edits the existing `buildServer` / `boot` symbols). Tasks 1–2 and 4 add new symbols; run impact on `buildSheetsClient` (Task 1) and `buildServer` (Task 3) and report the blast radius.

---

## Task 1: Sheets `writeConfig` (two-way sync primitive)

**Files:**
- Modify: `src/integrations/sheets.ts` (add fn near `readConfig` ~line 195; add to `SheetsClient` type ~line 31-42; add to `buildSheetsClient` return ~line 209-220)
- Test: `tests/integrations/sheets.test.ts` (append cases inside the existing `describe('sheets client', …)`)

- [ ] **Step 1: Write the failing tests** — append these three cases inside the existing `describe('sheets client', () => { … })` block in `tests/integrations/sheets.test.ts` (they reuse the file's existing `buildApi`, `lastCall`, and `UpdateParams`/`AppendParams` types):

```ts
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run tests/integrations/sheets.test.ts`
Expected: FAIL — `client.writeConfig is not a function` (3 failing cases).

- [ ] **Step 3: Add the `writeConfig` implementation** — in `src/integrations/sheets.ts`, add this function immediately after `readConfig` (after line 202). `guardFormula` and `SHEETS_TABS` are already imported and used elsewhere in this file:

```ts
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
      requestBody: { values: [[key, guardFormula(value)]] },
    });
  };
```

- [ ] **Step 4: Add `writeConfig` to the `SheetsClient` type** — in the `export type SheetsClient = Readonly<{ … }>` block (after `readConfig: () => Promise<TripConfig>;`, line ~39), add:

```ts
  writeConfig: (key: string, value: string) => Promise<void>;
```

- [ ] **Step 5: Wire it into `buildSheetsClient`** — in the returned `Object.freeze({ … })` (after `readConfig: readConfig(deps),`, line ~217), add:

```ts
    writeConfig: writeConfig(deps),
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm exec vitest run tests/integrations/sheets.test.ts`
Expected: PASS (all cases, including the new three).

- [ ] **Step 7: Typecheck**

Run: `pnpm typecheck`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add src/integrations/sheets.ts tests/integrations/sheets.test.ts
git commit --no-gpg-sign -m "feat(sheets): add writeConfig to upsert a Config key (two-way sync)"
```

---

## Task 2: `GET`/`PUT /api/config/coordinator-prompt` route

**Files:**
- Create: `src/server/api/config.ts`
- Test: `tests/server/api-config.test.ts`

- [ ] **Step 1: Write the failing tests** — create `tests/server/api-config.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrate.js';
import { getConfig, setConfig } from '../../src/db/queries.js';
import { registerConfigRoutes } from '../../src/server/api/config.js';
import { TRIP_PROMPT_CONFIG_KEY } from '../../src/config/constants.js';
import type { SheetsClient } from '../../src/integrations/sheets.js';
import { newTestApp } from './test-app.js';

const URL = '/api/config/coordinator-prompt';
const okGuard = async () => undefined;
const fakeSheets = (writeConfig = vi.fn(async () => undefined)): SheetsClient =>
  ({ writeConfig }) as unknown as SheetsClient;

describe('config coordinator-prompt route', () => {
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
  });

  it('GET returns empty string when unset', async () => {
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'GET', url: URL });
    expect(res.statusCode).toBe(200);
    expect(res.json().prompt).toBe('');
  });

  it('GET returns the saved prompt', async () => {
    setConfig(db, TRIP_PROMPT_CONFIG_KEY, 'No red-eyes.');
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'GET', url: URL });
    expect(res.json().prompt).toBe('No red-eyes.');
  });

  it('PUT persists to the DB and syncs the sheet', async () => {
    const writeConfig = vi.fn(async () => undefined);
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard, sheetsClient: fakeSheets(writeConfig) });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'Direct only.' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().prompt).toBe('Direct only.');
    expect(getConfig(db, TRIP_PROMPT_CONFIG_KEY)).toBe('Direct only.');
    expect(writeConfig).toHaveBeenCalledWith(TRIP_PROMPT_CONFIG_KEY, 'Direct only.');
  });

  it('PUT works with no sheet configured (DB only)', async () => {
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'X' } });
    expect(res.statusCode).toBe(200);
    expect(getConfig(db, TRIP_PROMPT_CONFIG_KEY)).toBe('X');
  });

  it('PUT rejects a prompt over 1000 chars with 400', async () => {
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'x'.repeat(1001) } });
    expect(res.statusCode).toBe(400);
  });

  it('PUT returns 401 when the guard denies', async () => {
    const denyGuard = async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => {
      reply.code(401).send({ error: 'unauthenticated' });
    };
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: denyGuard as never });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'X' } });
    expect(res.statusCode).toBe(401);
  });

  it('PUT returns 502 when the sheet write fails but keeps the DB value', async () => {
    const writeConfig = vi.fn(async () => {
      throw new Error('sheet down');
    });
    const app = newTestApp();
    registerConfigRoutes(app, { db, guard: okGuard, sheetsClient: fakeSheets(writeConfig) });
    const res = await app.inject({ method: 'PUT', url: URL, payload: { prompt: 'Y' } });
    expect(res.statusCode).toBe(502);
    expect(getConfig(db, TRIP_PROMPT_CONFIG_KEY)).toBe('Y');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm exec vitest run tests/server/api-config.test.ts`
Expected: FAIL — cannot import `registerConfigRoutes` (module does not exist yet).

- [ ] **Step 3: Implement the route module** — create `src/server/api/config.ts`:

```ts
import { z } from 'zod';
import type { preHandlerAsyncHookHandler } from 'fastify';
import type { SqliteDatabase } from '../../db/connection.js';
import type { DevRouteHost } from '../dev-bookings.js';
import type { SheetsClient } from '../../integrations/sheets.js';
import { getConfig, setConfig } from '../../db/queries.js';
import { TRIP_PROMPT_CONFIG_KEY } from '../../config/constants.js';

export type ConfigRoutesDeps = Readonly<{
  db: SqliteDatabase;
  guard: preHandlerAsyncHookHandler;
  sheetsClient?: SheetsClient;
}>;

const bodySchema = z.object({ prompt: z.string().max(1000) });

const readPrompt = (db: SqliteDatabase): string => {
  const value = getConfig(db, TRIP_PROMPT_CONFIG_KEY);
  return typeof value === 'string' ? value : '';
};

export const registerConfigRoutes = (app: DevRouteHost, deps: ConfigRoutesDeps): void => {
  const { db, guard, sheetsClient } = deps;

  app.get('/api/config/coordinator-prompt', { preHandler: guard }, async () => ({
    prompt: readPrompt(db),
  }));

  app.put('/api/config/coordinator-prompt', { preHandler: guard }, async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    const { prompt } = parsed.data;
    setConfig(db, TRIP_PROMPT_CONFIG_KEY, prompt);
    if (sheetsClient) {
      try {
        await sheetsClient.writeConfig(TRIP_PROMPT_CONFIG_KEY, prompt);
      } catch {
        return reply
          .code(502)
          .send({ error: 'saved to database but failed to sync Google Sheet', prompt });
      }
    }
    return reply.code(200).send({ prompt });
  });
};
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm exec vitest run tests/server/api-config.test.ts`
Expected: PASS (7 cases).

- [ ] **Step 5: Typecheck**

Run: `pnpm typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/server/api/config.ts tests/server/api-config.test.ts
git commit --no-gpg-sign -m "feat(api): GET/PUT /api/config/coordinator-prompt with sheet sync"
```

---

## Task 3: Wire the route into the server and boot

**Files:**
- Modify: `src/server.ts` (`ServerDeps`, imports, registration block)
- Modify: `src/index.ts` (hoist `sheetsClient`, pass to `buildServer`)
- Test: `tests/server/server-wiring.test.ts` (add a 401 case for the new route)

- [ ] **Step 1: Run gitnexus impact on `buildServer`**

Run (terminal): `npx gitnexus analyze` if the index is stale, then report impact for `buildServer` and `boot`.
Expected: report the blast radius (callers: `boot` in `src/index.ts`, tests). Risk should be LOW (adding an optional dep + one registration). Warn the user if it returns HIGH/CRITICAL before proceeding.

- [ ] **Step 2: Write the failing wiring test** — append this case inside `describe('buildServer with auth', …)` in `tests/server/server-wiring.test.ts`:

```ts
  it('guards /api/config/coordinator-prompt with 401 when no session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({
      logger,
      nodeEnv: 'test',
      version: '0',
      db,
      runBooking: async () => undefined,
      auth: authStub,
      webOrigin: 'http://localhost:5173',
    });
    const res = await app.inject({ method: 'GET', url: '/api/config/coordinator-prompt' });
    expect(res.statusCode).toBe(401);
  });
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `pnpm exec vitest run tests/server/server-wiring.test.ts`
Expected: FAIL — the route is not registered yet, so Fastify returns 404, not 401.

- [ ] **Step 4: Register the route in `src/server.ts`** — add the import alongside the other route imports (after line 11):

```ts
import { registerConfigRoutes } from './server/api/config.js';
```

Add the `SheetsClient` type import (after line 7's `Auth` import):

```ts
import type { SheetsClient } from './integrations/sheets.js';
```

Add `sheetsClient?` to `ServerDeps` (inside the `Readonly<{ … }>`, after `webOrigin?: string;`):

```ts
  sheetsClient?: SheetsClient;
```

Register inside the existing `if (deps.auth && deps.db && deps.runBooking) { … }` block, right after `registerAuditRoutes(app, { db: deps.db, guard });` (line 45):

```ts
    registerConfigRoutes(app, { db: deps.db, guard, sheetsClient: deps.sheetsClient });
```

- [ ] **Step 5: Pass `sheetsClient` from boot in `src/index.ts`** — replace the `sheetsPort` construction (lines 120-124) so the client is built once and reused:

```ts
  const sheetsApi = sheetsReady ? buildSheetsApi(env) : null;
  const sheetsClient = sheetsApi && sheetId ? buildSheetsClient(sheetsApi, sheetId) : null;
  const sheetsPort: SheetsPort = sheetsClient
    ? buildSheetsPort(sheetsClient)
    : stubSheetsPort(logger);
```

Then add `sheetsClient` to the `buildServer({ … })` call (after `webOrigin: env.WEB_ORIGIN,`, line 208):

```ts
    sheetsClient: sheetsClient ?? undefined,
```

(Leave the startup `readConfig` block at lines 127-143 unchanged — it already builds its own client and `sheetsApi`/`sheetId` are in scope there.)

- [ ] **Step 6: Run the wiring + server tests to verify they pass**

Run: `pnpm exec vitest run tests/server/server-wiring.test.ts tests/server.test.ts`
Expected: PASS (new 401 case included; `/health` still 200).

- [ ] **Step 7: Typecheck**

Run: `pnpm typecheck`
Expected: no errors.

- [ ] **Step 8: Detect changes + commit**

Run (terminal): `gitnexus_detect_changes()` (via MCP) — confirm only `buildServer`/`boot` and the new symbols are affected.

```bash
git add src/server.ts src/index.ts tests/server/server-wiring.test.ts
git commit --no-gpg-sign -m "feat(server): wire config route + pass SheetsClient into buildServer"
```

---

## Task 4: Frontend — Config page, API client, route

**Files:**
- Modify: `web/src/api.ts` (two methods)
- Create: `web/src/pages/Config.tsx`
- Create: `web/src/pages/Config.test.tsx`
- Modify: `web/src/router.tsx` (route + nav link)

- [ ] **Step 1: Add the API client methods** — in `web/src/api.ts`, add to the `api` object (after the `auditLog: …` entry):

```ts
  getCoordinatorPrompt: () => json<{ prompt: string }>(`/api/config/coordinator-prompt`),
  setCoordinatorPrompt: (prompt: string) =>
    json<{ prompt: string }>(`/api/config/coordinator-prompt`, {
      method: 'PUT',
      body: JSON.stringify({ prompt }),
    }),
```

- [ ] **Step 2: Write the failing page tests** — create `web/src/pages/Config.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Config } from './Config';
import { api } from '../api';

const renderConfig = () => {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <Config />
    </QueryClientProvider>,
  );
};

describe('Config', () => {
  it('shows the loaded coordinator prompt', async () => {
    vi.spyOn(api, 'getCoordinatorPrompt').mockResolvedValue({ prompt: 'No red-eyes.' });
    renderConfig();
    expect(await screen.findByDisplayValue('No red-eyes.')).toBeInTheDocument();
  });

  it('saves the edited prompt via the API', async () => {
    vi.spyOn(api, 'getCoordinatorPrompt').mockResolvedValue({ prompt: 'old' });
    const setSpy = vi.spyOn(api, 'setCoordinatorPrompt').mockResolvedValue({ prompt: 'new' });
    renderConfig();
    const box = await screen.findByDisplayValue('old');
    fireEvent.change(box, { target: { value: 'new' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(setSpy).toHaveBeenCalledWith('new'));
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm --filter web exec vitest run src/pages/Config.test.tsx`
Expected: FAIL — cannot resolve `./Config` (page does not exist yet).

- [ ] **Step 4: Implement the page** — create `web/src/pages/Config.tsx`:

```tsx
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

const MAX = 1000;

const ConfigForm = ({ initial }: { initial: string }) => {
  const [prompt, setPrompt] = useState(initial);
  const [status, setStatus] = useState('');
  const tooLong = prompt.length > MAX;
  const onSave = async () => {
    setStatus('');
    try {
      await api.setCoordinatorPrompt(prompt);
      setStatus('Saved');
    } catch {
      setStatus('Could not save');
    }
  };
  return (
    <div className="p-8 max-w-2xl space-y-3">
      <h1 className="text-xl font-semibold">Coordinator prompt</h1>
      <p className="text-sm text-gray-600">
        Trip rules injected into flight recommendations. Plain text, no PII.
      </p>
      <textarea
        className="w-full border p-2 rounded h-48 font-mono text-sm"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <div className={`text-xs ${tooLong ? 'text-red-600' : 'text-gray-500'}`}>
        {prompt.length}/{MAX}
      </div>
      {status && <p className="text-sm">{status}</p>}
      <button
        className="bg-black text-white p-2 rounded disabled:opacity-40"
        type="button"
        disabled={tooLong}
        onClick={onSave}
      >
        Save
      </button>
    </div>
  );
};

export const Config = () => {
  const q = useQuery({ queryKey: ['coordinator-prompt'], queryFn: api.getCoordinatorPrompt });
  if (q.isPending) return <p className="p-8">Loading…</p>;
  return <ConfigForm initial={q.data?.prompt ?? ''} />;
};
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm --filter web exec vitest run src/pages/Config.test.tsx`
Expected: PASS (2 cases).

- [ ] **Step 6: Add the route + nav link** — in `web/src/router.tsx`:

Add the import (after `import { NewBooking } from './pages/NewBooking';`):

```tsx
import { Config } from './pages/Config';
```

Add the nav link inside the `<nav>` (after the `New` link):

```tsx
        <Link to="/config">Config</Link>
```

Add the route definition (after the `create` route block):

```tsx
const config = createRoute({
  getParentRoute: () => rootRoute,
  path: '/config',
  component: () => (
    <Protected>
      <Config />
    </Protected>
  ),
});
```

Add it to the route tree (replace the existing `addChildren([...])` line):

```tsx
const routeTree = rootRoute.addChildren([index, login, bookings, detail, create, config]);
```

- [ ] **Step 7: Typecheck the web package**

Run: `pnpm --filter web exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add web/src/api.ts web/src/pages/Config.tsx web/src/pages/Config.test.tsx web/src/router.tsx
git commit --no-gpg-sign -m "feat(web): coordinator prompt Config tab"
```

---

## Task 5: Full verification

- [ ] **Step 1: Run the full backend suite**

Run: `pnpm test:run`
Expected: PASS (no regressions; new `api-config` + `sheets` cases green).

- [ ] **Step 2: Run the full web suite**

Run: `pnpm --filter web test`
Expected: PASS (Config + existing page tests green).

- [ ] **Step 3: Typecheck both packages**

Run: `pnpm typecheck && pnpm --filter web exec tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: PII / secrets audit of the new code**

Dispatch the `secrets-and-pii-auditor` subagent over `src/server/api/config.ts` and the `writeConfig` change in `src/integrations/sheets.ts` (per CLAUDE.md: integration/route code). Expected: clean — the prompt is free text, no card/passport data, no secrets logged.

- [ ] **Step 5: Use superpowers:verification-before-completion** before claiming done — paste the passing test/typecheck output as evidence.

---

## Self-Review (filled in by the plan author)

- **Spec coverage:** §6 backend route → Task 2; §6 Sheets `writeConfig` → Task 1; §5/§6 wiring → Task 3; §6 frontend (api/page/router) → Task 4; §11 tests → Tasks 1/2/4 + Task 5; §9 error handling (400/401/502/DB-only) → Task 2 tests; §10 security (no PII, guard, 1000-char cap) → Task 2 (`z.string().max(1000)`) + Task 4 (counter/disable) + Task 5 audit. No uncovered spec section.
- **Placeholder scan:** none — every code step has full code; every run step has an exact command + expected result.
- **Type consistency:** `writeConfig(key: string, value: string) => Promise<void>` is identical in Task 1 (impl/type) and consumed unchanged in Task 2 (`sheetsClient.writeConfig(TRIP_PROMPT_CONFIG_KEY, prompt)`) and Task 3 (`ServerDeps.sheetsClient?: SheetsClient`). Route shape `{ prompt: string }` is consistent across Task 2 (server) and Task 4 (`api.ts`, page, tests). `TRIP_PROMPT_CONFIG_KEY` reused from `src/config/constants.ts` everywhere (no new key string).
