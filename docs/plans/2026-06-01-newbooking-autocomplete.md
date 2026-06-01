# New-booking Autocomplete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:test-driven-development per task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace the New-booking form's employee / departure-city / destination text inputs with filter-as-you-type comboboxes (Slack members by name; cities from `AIRPORT_CATALOGUE`).

**Architecture:** Two new guarded GET routes (`/api/airports`, `/api/slack/users`) + a new `SlackPort.listUsers()`; the Slack port is threaded into `buildServer` from `boot()` like `sheetsClient?`. Frontend gains one reusable `<Combobox>` and swaps three inputs, loading options via TanStack Query.

**Tech Stack:** Fastify, Slack Bolt, better-sqlite3, React 19 + TanStack Query, Tailwind, Vitest.

**Spec:** `docs/specs/2026-06-01-newbooking-autocomplete.md`

**Execution shape (two waves, by disjoint file ownership):**
- **Wave 1 (parallel, disjoint files):** Task 1 (`ports.ts`+`wire.ts`), Task 2 (new `airports.ts`), Task 3 (new `slack-users.ts`), Task 5 (new `Combobox.tsx`), Task 6 (`api.ts`).
- **Wave 2 (parallel, disjoint files):** Task 4 (`server.ts`+`index.ts` wiring), Task 7 (`NewBooking.tsx`).
- Whole-project `pnpm typecheck` is run at the **wave barrier** (not by parallel agents). Commits happen at the barrier.

---

## Task 1: `SlackPort.listUsers()`

**Files:** Modify `src/integrations/ports.ts`, `src/integrations/wire.ts`. Test: `tests/integrations/slack-list-users.test.ts`.

- [ ] **Step 1 — failing test** `tests/integrations/slack-list-users.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest';
import { buildSlackPort } from '../../src/integrations/wire.js';
import { createLogger } from '../../src/utils/logger.js';

const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' } as never);

const portWith = (
  list: (args: { cursor?: string }) => Promise<unknown>,
) => buildSlackPort({ app: { client: { users: { list } } } as never, logger, coordinatorChannelId: 'C1' });

describe('SlackPort.listUsers', () => {
  it('paginates, filters bots/deactivated/USLACKBOT, maps name fallback', async () => {
    const pages: Record<string, { members: unknown[]; next: string }> = {
      '': {
        members: [
          { id: 'U1', profile: { display_name: 'Alice' }, real_name: 'Alice R', name: 'alice' },
          { id: 'U2', is_bot: true, profile: {}, real_name: 'Bot', name: 'bot' },
          { id: 'U3', deleted: true, profile: {}, real_name: 'Gone', name: 'gone' },
          { id: 'USLACKBOT', profile: {}, real_name: 'Slackbot', name: 'slackbot' },
          { id: 'U4', profile: { display_name: '' }, real_name: 'Bob R', name: 'bob' },
        ],
        next: 'p2',
      },
      p2: { members: [{ id: 'U5', profile: { display_name: 'Carol' } }], next: '' },
    };
    const port = portWith(async ({ cursor }) => {
      const p = pages[cursor ?? ''];
      return { members: p.members, response_metadata: { next_cursor: p.next } };
    });
    expect(await port.listUsers()).toEqual([
      { id: 'U1', name: 'Alice' },
      { id: 'U4', name: 'Bob R' },
      { id: 'U5', name: 'Carol' },
    ]);
  });

  it('returns [] when users.list throws', async () => {
    const port = portWith(async () => { throw new Error('rate limited'); });
    expect(await port.listUsers()).toEqual([]);
  });
});
```

- [ ] **Step 2 — run red:** `pnpm exec vitest run tests/integrations/slack-list-users.test.ts` → FAIL (`listUsers` missing).

- [ ] **Step 3 — add to `SlackPort` type** in `src/integrations/ports.ts` (inside the `SlackPort = Readonly<{ … }>` block):

```ts
  listUsers(): Promise<readonly { id: string; name: string }[]>;
```

- [ ] **Step 4 — implement in `buildSlackPort`** (`src/integrations/wire.ts`), add this property to the returned `port` object (functional recursion — NO `let`/`push`):

```ts
    listUsers: async () => {
      const fetchPage = async (
        cursor?: string,
      ): Promise<readonly { id: string; name: string }[]> => {
        const res = await deps.app.client.users.list({ cursor, limit: 200 });
        const page = (res.members ?? [])
          .filter((m) => m.id && m.id !== 'USLACKBOT' && !m.is_bot && !m.deleted)
          .map((m) => ({
            id: m.id as string,
            name: m.profile?.display_name || m.real_name || m.name || '',
          }));
        const next = res.response_metadata?.next_cursor;
        return next && next.length > 0 ? [...page, ...(await fetchPage(next))] : page;
      };
      try {
        return await fetchPage();
      } catch (err: unknown) {
        deps.logger.warn(
          { event: 'slack.list-users.failed', err: err instanceof Error ? err.message : String(err) },
          'users.list failed — returning empty list',
        );
        return [];
      }
    },
```

- [ ] **Step 5 — run green:** `pnpm exec vitest run tests/integrations/slack-list-users.test.ts` → PASS.
- [ ] **Step 6 — do NOT run full typecheck, do NOT commit** (controller handles at the wave barrier).

---

## Task 2: `GET /api/airports`

**Files:** Create `src/server/api/airports.ts`. Test: `tests/server/api-airports.test.ts`.

- [ ] **Step 1 — failing test** `tests/server/api-airports.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { registerAirportsRoutes } from '../../src/server/api/airports.js';
import { newTestApp } from './test-app.js';

describe('GET /api/airports', () => {
  it('returns the catalogue mapped to city/country/iata', async () => {
    const app = newTestApp();
    registerAirportsRoutes(app, { guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/airports' });
    expect(res.statusCode).toBe(200);
    const airports = res.json().airports as { city: string; country: string; iata: string[] }[];
    expect(airports.length).toBeGreaterThan(50);
    const kyiv = airports.find((a) => a.city === 'Kyiv');
    expect(kyiv?.country).toBe('UA');
    expect(kyiv?.iata).toContain('KBP');
  });

  it('is guarded (401 when guard denies)', async () => {
    const app = newTestApp();
    registerAirportsRoutes(app, {
      guard: async (_req, reply) => { await reply.code(401).send({ error: 'x' }); },
    });
    const res = await app.inject({ method: 'GET', url: '/api/airports' });
    expect(res.statusCode).toBe(401);
  });
});
```

- [ ] **Step 2 — run red:** `pnpm exec vitest run tests/server/api-airports.test.ts` → FAIL (module missing).

- [ ] **Step 3 — implement** `src/server/api/airports.ts`:

```ts
import type { preHandlerAsyncHookHandler } from 'fastify';
import type { DevRouteHost } from '../dev-bookings.js';
import { AIRPORT_CATALOGUE } from '../../config/airports.js';

export type AirportsRoutesDeps = Readonly<{ guard: preHandlerAsyncHookHandler }>;

const AIRPORTS = AIRPORT_CATALOGUE.map((e) => ({
  city: e.canonicalName,
  country: e.country,
  iata: e.iata,
}));

export const registerAirportsRoutes = (app: DevRouteHost, deps: AirportsRoutesDeps): void => {
  app.get('/api/airports', { preHandler: deps.guard }, async () => ({ airports: AIRPORTS }));
};
```

- [ ] **Step 4 — run green:** `pnpm exec vitest run tests/server/api-airports.test.ts` → PASS.
- [ ] **Step 5 — no full typecheck, no commit** (barrier).

---

## Task 3: `GET /api/slack/users`

**Files:** Create `src/server/api/slack-users.ts`. Test: `tests/server/api-slack-users.test.ts`.

- [ ] **Step 1 — failing test** `tests/server/api-slack-users.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest';
import { registerSlackUsersRoutes } from '../../src/server/api/slack-users.js';
import type { SlackPort } from '../../src/integrations/ports.js';
import { newTestApp } from './test-app.js';

const fakePort = (users: { id: string; name: string }[]): SlackPort =>
  ({ listUsers: vi.fn(async () => users) }) as unknown as SlackPort;

describe('GET /api/slack/users', () => {
  it('returns users when slackPort present', async () => {
    const app = newTestApp();
    registerSlackUsersRoutes(app, { guard: async () => undefined, slackPort: fakePort([{ id: 'U1', name: 'Alice' }]) });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(200);
    expect(res.json().users).toEqual([{ id: 'U1', name: 'Alice' }]);
  });

  it('returns 503 when slackPort is absent', async () => {
    const app = newTestApp();
    registerSlackUsersRoutes(app, { guard: async () => undefined });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(503);
  });

  it('is guarded (401 when guard denies)', async () => {
    const app = newTestApp();
    registerSlackUsersRoutes(app, {
      guard: async (_req, reply) => { await reply.code(401).send({ error: 'x' }); },
      slackPort: fakePort([]),
    });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(401);
  });
});
```

- [ ] **Step 2 — run red:** `pnpm exec vitest run tests/server/api-slack-users.test.ts` → FAIL.

- [ ] **Step 3 — implement** `src/server/api/slack-users.ts`:

```ts
import type { preHandlerAsyncHookHandler } from 'fastify';
import type { DevRouteHost } from '../dev-bookings.js';
import type { SlackPort } from '../../integrations/ports.js';

export type SlackUsersRoutesDeps = Readonly<{
  guard: preHandlerAsyncHookHandler;
  slackPort?: SlackPort;
}>;

export const registerSlackUsersRoutes = (app: DevRouteHost, deps: SlackUsersRoutesDeps): void => {
  app.get('/api/slack/users', { preHandler: deps.guard }, async (_request, reply) => {
    if (!deps.slackPort) {
      return reply.code(503).send({ error: 'slack not connected' });
    }
    return reply.code(200).send({ users: await deps.slackPort.listUsers() });
  });
};
```

- [ ] **Step 4 — run green:** `pnpm exec vitest run tests/server/api-slack-users.test.ts` → PASS.
- [ ] **Step 5 — no full typecheck, no commit** (barrier). NOTE: full-project typecheck depends on Task 1 adding `listUsers` to `SlackPort`; that is verified at the barrier.

---

## Task 5: `<Combobox>` component

**Files:** Create `web/src/components/Combobox.tsx`. Test: `web/src/components/Combobox.test.tsx`.

- [ ] **Step 1 — failing test** `web/src/components/Combobox.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Combobox } from './Combobox';

const opts = [
  { value: 'U1', label: 'Alice' },
  { value: 'U2', label: 'Bob' },
  { value: 'U3', label: 'Carol' },
];

describe('Combobox', () => {
  it('filters by typed text and selects by value', () => {
    const onChange = vi.fn();
    render(<Combobox options={opts} value="" onChange={onChange} placeholder="pick" />);
    const input = screen.getByPlaceholderText('pick');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'car' } });
    expect(screen.queryByText('Alice')).toBeNull();
    fireEvent.mouseDown(screen.getByText('Carol'));
    expect(onChange).toHaveBeenCalledWith('U3');
  });

  it('shows the selected label and respects disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Combobox options={opts} value="U2" onChange={onChange} placeholder="pick" />);
    expect(screen.getByDisplayValue('Bob')).toBeInTheDocument();
    rerender(<Combobox options={opts} value="U2" onChange={onChange} placeholder="pick" disabled />);
    expect(screen.getByPlaceholderText('pick')).toBeDisabled();
  });
});
```

- [ ] **Step 2 — run red:** `pnpm --filter web exec vitest run src/components/Combobox.test.tsx` → FAIL.

- [ ] **Step 3 — implement** `web/src/components/Combobox.tsx`:

```tsx
import { useState } from 'react';

type Option = { value: string; label: string };

type Props = {
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
};

export const Combobox = ({ options, value, onChange, placeholder, disabled }: Props) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);
  const text = open ? query : selected?.label ?? '';
  const matches = options
    .filter((o) => o.label.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 50);
  return (
    <div className="relative">
      <input
        className="w-full border p-2 rounded mt-1 disabled:bg-gray-100"
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        onFocus={() => { setOpen(true); setQuery(''); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
      />
      {open && !disabled && matches.length > 0 && (
        <ul className="absolute z-10 w-full bg-white border rounded mt-1 max-h-60 overflow-auto">
          {matches.map((o) => (
            <li key={o.value}>
              <button
                type="button"
                className="block w-full text-left px-2 py-1 hover:bg-gray-100"
                onMouseDown={() => { onChange(o.value); setOpen(false); }}
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
```

- [ ] **Step 4 — run green:** `pnpm --filter web exec vitest run src/components/Combobox.test.tsx` → PASS.
- [ ] **Step 5 — no full typecheck, no commit** (barrier).

---

## Task 6: `api.ts` methods

**Files:** Modify `web/src/api.ts`.

- [ ] **Step 1 — add to the `api` object** (after `setCoordinatorPrompt`):

```ts
  slackUsers: () => json<{ users: { id: string; name: string }[] }>(`/api/slack/users`),
  airports: () =>
    json<{ airports: { city: string; country: string; iata: string[] }[] }>(`/api/airports`),
```

- [ ] **Step 2 — verify import resolves:** `pnpm --filter web exec vitest run src/pages/Dashboard.test.tsx` → PASS (sanity that `api.ts` still loads). No commit (barrier).

---

## Wave-1 barrier (controller)

- [ ] Run `pnpm typecheck` (whole project) → clean (Task 3's route now sees `SlackPort.listUsers` from Task 1).
- [ ] Run `pnpm exec vitest run tests/integrations/slack-list-users.test.ts tests/server/api-airports.test.ts tests/server/api-slack-users.test.ts` → all PASS.
- [ ] Run `pnpm --filter web exec vitest run src/components/Combobox.test.tsx` → PASS; `pnpm --filter web exec tsc --noEmit` → clean.
- [ ] Commit:
```bash
git add src/integrations/ports.ts src/integrations/wire.ts tests/integrations/slack-list-users.test.ts \
        src/server/api/airports.ts tests/server/api-airports.test.ts \
        src/server/api/slack-users.ts tests/server/api-slack-users.test.ts \
        web/src/components/Combobox.tsx web/src/components/Combobox.test.tsx web/src/api.ts
git commit --no-gpg-sign -m "feat(api,web): SlackPort.listUsers, /api/airports + /api/slack/users routes, Combobox"
```

---

## Task 4: wire routes + slackPort into the server

**Files:** Modify `src/server.ts`, `src/index.ts`, `tests/server/server-wiring.test.ts`.

- [ ] **Step 1 — failing wiring tests** — append to `describe('buildServer with auth', …)` in `tests/server/server-wiring.test.ts`:

```ts
  it('guards /api/airports with 401 when no session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({ logger, nodeEnv: 'test', version: '0', db, runBooking: async () => undefined, auth: authStub, webOrigin: 'http://localhost:5173' });
    const res = await app.inject({ method: 'GET', url: '/api/airports' });
    expect(res.statusCode).toBe(401);
  });

  it('guards /api/slack/users with 401 when no session', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' } as never);
    const app = buildServer({ logger, nodeEnv: 'test', version: '0', db, runBooking: async () => undefined, auth: authStub, webOrigin: 'http://localhost:5173' });
    const res = await app.inject({ method: 'GET', url: '/api/slack/users' });
    expect(res.statusCode).toBe(401);
  });
```

- [ ] **Step 2 — run red:** `pnpm exec vitest run tests/server/server-wiring.test.ts` → the two new cases FAIL (404 not 401).

- [ ] **Step 3 — edit `src/server.ts`:**
  - After `import type { Auth } …`: `import type { SlackPort } from './integrations/ports.js';`
  - After the `registerAuditRoutes` import: `import { registerAirportsRoutes } from './server/api/airports.js';` and `import { registerSlackUsersRoutes } from './server/api/slack-users.js';`
  - In `ServerDeps` (after `sheetsClient?: SheetsClient;`): `slackPort?: SlackPort;`
  - In the auth block, after `registerConfigRoutes(...)`:
```ts
    registerAirportsRoutes(app, { guard });
    registerSlackUsersRoutes(app, { guard, slackPort: deps.slackPort });
```

- [ ] **Step 4 — edit `src/index.ts`:**
  - Add import: `import { buildSlackPort } from './integrations/wire.js';`
  - Immediately after `const slackApp: SlackApp | null = … ;` (line ~148):
```ts
  const slackPort = slackApp
    ? buildSlackPort({ app: slackApp, logger, coordinatorChannelId: requireCoordinatorChannel(env) })
    : undefined;
```
  - In the `buildServer({ … })` call, add (after `sheetsClient: sheetsClient ?? undefined,`): `slackPort,`

- [ ] **Step 5 — run green:** `pnpm exec vitest run tests/server/server-wiring.test.ts tests/server.test.ts` → PASS. `pnpm typecheck` → clean.
- [ ] **Step 6 — no commit** (barrier).

---

## Task 7: `NewBooking.tsx` comboboxes

**Files:** Modify `web/src/pages/NewBooking.tsx`, `web/src/pages/NewBooking.test.tsx`.

- [ ] **Step 1 — replace the test** `web/src/pages/NewBooking.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { NewBooking } from './NewBooking';
import { api } from '../api';

const renderNB = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><NewBooking /></QueryClientProvider>);
};

describe('NewBooking', () => {
  it('uses a native date input for the departure date', async () => {
    vi.spyOn(api, 'slackUsers').mockResolvedValue({ users: [] });
    vi.spyOn(api, 'airports').mockResolvedValue({ airports: [] });
    const { container } = renderNB();
    expect(container.querySelector('input[type="date"]')).not.toBeNull();
  });

  it('lets you pick an employee by name', async () => {
    vi.spyOn(api, 'slackUsers').mockResolvedValue({ users: [{ id: 'U9', name: 'Dana' }] });
    vi.spyOn(api, 'airports').mockResolvedValue({ airports: [] });
    renderNB();
    const input = await screen.findByPlaceholderText('Type a name…');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Dan' } });
    fireEvent.mouseDown(await screen.findByText('Dana'));
    expect((input as HTMLInputElement).value).toBe('Dana');
  });

  it('disables the employee field when Slack is unavailable', async () => {
    vi.spyOn(api, 'slackUsers').mockRejectedValue(new Error('503'));
    vi.spyOn(api, 'airports').mockResolvedValue({ airports: [] });
    renderNB();
    expect(await screen.findByPlaceholderText('Slack not connected')).toBeDisabled();
  });
});
```

- [ ] **Step 2 — run red:** `pnpm --filter web exec vitest run src/pages/NewBooking.test.tsx` → FAIL.

- [ ] **Step 3 — rewrite** `web/src/pages/NewBooking.tsx`:

```tsx
import { useState } from 'react';
import type { FormEventHandler } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Combobox } from '../components/Combobox';

export const NewBooking = () => {
  const nav = useNavigate();
  const usersQ = useQuery({ queryKey: ['slack-users'], queryFn: api.slackUsers });
  const airportsQ = useQuery({ queryKey: ['airports'], queryFn: api.airports });
  const [form, setForm] = useState({
    employeeSlackId: '',
    departureCity: '',
    destination: '',
    dateFrom: '',
    passportCountry: '',
    baggageOutbound: 'none',
  });
  const [error, setError] = useState('');
  const set = (k: string) => (v: string) => setForm((prev) => ({ ...prev, [k]: v }));

  const employeeOptions = (usersQ.data?.users ?? []).map((u) => ({ value: u.id, label: u.name }));
  const cityOptions = (airportsQ.data?.airports ?? []).map((a) => ({
    value: a.city,
    label: `${a.city} — ${a.country} (${a.iata.join('/')})`,
  }));
  const slackDown = usersQ.isError;

  const onSubmit: FormEventHandler<HTMLFormElement> = async (e) => {
    e.preventDefault();
    try {
      const res = await api.createBooking(form);
      await nav({ to: '/bookings/$id', params: { id: res.bookingId } });
    } catch {
      setError('Could not create booking');
    }
  };

  return (
    <form onSubmit={onSubmit} className="p-8 max-w-md space-y-3">
      <h1 className="text-xl font-semibold">New booking</h1>

      <label className="block text-sm">
        <span className="text-gray-600">Employee</span>
        <Combobox
          options={employeeOptions}
          value={form.employeeSlackId}
          onChange={set('employeeSlackId')}
          placeholder={slackDown ? 'Slack not connected' : 'Type a name…'}
          disabled={slackDown}
        />
        {slackDown && (
          <span className="text-red-600 text-xs">Slack not connected — cannot list employees</span>
        )}
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Departure city</span>
        <Combobox options={cityOptions} value={form.departureCity} onChange={set('departureCity')} placeholder="e.g. London" />
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Destination</span>
        <Combobox options={cityOptions} value={form.destination} onChange={set('destination')} placeholder="e.g. Lisbon" />
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Departure date</span>
        <input className="w-full border p-2 rounded mt-1" type="date" value={form.dateFrom} onChange={(e) => set('dateFrom')(e.target.value)} />
      </label>

      <label className="block text-sm">
        <span className="text-gray-600">Passport country (ISO-2)</span>
        <input className="w-full border p-2 rounded mt-1" type="text" placeholder="e.g. GB" value={form.passportCountry} onChange={(e) => set('passportCountry')(e.target.value)} />
      </label>

      {error && <p className="text-red-600 text-sm">{error}</p>}
      <button className="bg-black text-white p-2 rounded" type="submit">Create</button>
    </form>
  );
};
```

- [ ] **Step 4 — run green:** `pnpm --filter web exec vitest run src/pages/NewBooking.test.tsx` → PASS.
- [ ] **Step 5 — no commit** (barrier).

---

## Wave-2 barrier (controller)

- [ ] `pnpm typecheck` clean; `pnpm --filter web exec tsc --noEmit` clean.
- [ ] `pnpm test:run` (full backend) + `pnpm --filter web test` (full web) → all PASS.
- [ ] Commit:
```bash
git add src/server.ts src/index.ts tests/server/server-wiring.test.ts web/src/pages/NewBooking.tsx web/src/pages/NewBooking.test.tsx
git commit --no-gpg-sign -m "feat(web,server): wire airports + slack-users routes and combobox New-booking form"
```

---

## Final verification
- [ ] `secrets-and-pii-auditor` over `src/integrations/wire.ts` (listUsers), `src/server/api/slack-users.ts`, `src/server/api/airports.ts` — confirm only id+display-name (no email/PII), no secrets logged.
- [ ] `gitnexus_detect_changes` — confirm only expected symbols touched (no state-machine/booking-status).
- [ ] `superpowers:verification-before-completion` — paste passing suites + typecheck as evidence.

## Self-review
- **Spec coverage:** §6 SlackPort.listUsers → T1; airports route → T2; slack-users route → T3; wiring → T4; Combobox → T5; api → T6; NewBooking → T7; tests → each task + final. All covered.
- **Type consistency:** `listUsers(): Promise<readonly {id;name}[]>` defined in T1, consumed in T3 (`slackPort.listUsers()`) and T4 (`slackPort?: SlackPort`); `{id,name}` user shape and `{city,country,iata}` airport shape consistent across api (T6), NewBooking (T7), and routes (T2/T3).
- **Placeholders:** none — full code in every step.
