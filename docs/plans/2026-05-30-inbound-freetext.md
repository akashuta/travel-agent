# Inbound Free-Text DM Replies + Receipt Upload — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax. End every commit message with the repo's `Co-Authored-By` trailer.

**Goal:** Wire `registerMessageHandler` so an employee's DM (text or receipt image) is routed by booking status to `confirmation.handleReply` / `presentation.handleReply` / `purchase.parseReceipt`, then resumes the graph.

**Architecture:** One status-routed message handler finds the sender's active booking and dispatches to the matching (already-implemented) agent reply-method, then `resumeBooking`. Image receipts are downloaded from Slack server-side with the bot token and passed to the LLM as base64 (the `ReceiptInput` image variant changes `url` → `data`). The `Awaiting employee` route reconstructs the persisted flight options first (presentation.handleReply guards on a non-empty options list).

**Tech Stack:** TypeScript (NodeNext, strict), Slack Bolt (socket mode), Anthropic SDK (base64 image blocks), better-sqlite3, Vitest, pino.

Spec: `docs/specs/2026-05-30-inbound-freetext.md`.

---

### Task 1: Receipt image input becomes base64 (`url` → `data`)

**Files:**
- Modify: `src/integrations/ports.ts` (ReceiptInput)
- Modify: `src/agents/purchase/self-parse-receipt.ts` (ParseReceiptInput + toReceiptInput)
- Modify: `src/integrations/llm/intents/receipt.ts` (image block source)
- Modify: `tests/integrations/llm/receipt.test.ts` (image cases use `data`)

- [ ] **Step 1: Update the failing test** — in `tests/integrations/llm/receipt.test.ts`, change the three `kind: 'image'` inputs from `url: '…'` to `data: 'aGVsbG8='`, and strengthen the image-block assertion. Replace the body of the `'parses an image receipt and sends an image content block'` test's assertions with:

```ts
    const content = lastCall(create).messages[0]!.content as readonly {
      type: string;
      source?: { type: string; data?: string };
    }[];
    expect(Array.isArray(content)).toBe(true);
    const img = content.find((b) => b.type === 'image');
    expect(img?.source?.type).toBe('base64');
    expect(img?.source?.data).toBe('aGVsbG8=');
```

  And the input for that test:

```ts
      await extract({
        kind: 'image',
        data: 'aGVsbG8=',
        mimeType: 'image/jpeg',
        bytes: 100_000,
      }),
```

  In the two `pre-flight image rejection` tests, replace `url: 'https://x',` with `data: 'aGVsbG8=',`.

- [ ] **Step 2: Run test to verify it fails.** Run: `pnpm vitest run tests/integrations/llm/receipt.test.ts` — Expected: FAIL on the image-block test (`source.type` is currently `'url'`, and `input.data` is undefined).

- [ ] **Step 3: Change the types.** In `src/integrations/ports.ts`:

```ts
export type ReceiptInput =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'image'; data: string; mimeType: string; bytes: number }>;
```

  In `src/agents/purchase/self-parse-receipt.ts`:

```ts
export type ParseReceiptInput =
  | Readonly<{
      kind: 'text';
      text: string;
      slackMessageTs: string;
    }>
  | Readonly<{
      kind: 'image';
      data: string;
      mimeType: string;
      bytes: number;
      slackMessageTs: string;
    }>;
```

  and update `toReceiptInput`:

```ts
const toReceiptInput = (input: ParseReceiptInput): ReceiptInput =>
  input.kind === 'text'
    ? { kind: 'text', text: input.text }
    : { kind: 'image', data: input.data, mimeType: input.mimeType, bytes: input.bytes };
```

- [ ] **Step 4: Send a base64 image block** in `src/integrations/llm/intents/receipt.ts` — replace the `imageBlock` in `buildUserContent`:

```ts
  const imageBlock: Anthropic.Messages.ImageBlockParam = {
    type: 'image',
    source: {
      type: 'base64',
      media_type: input.mimeType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
      data: input.data,
    },
  };
```

  (`validateImage` is unchanged — it still checks `input.bytes` and `input.mimeType`.)

- [ ] **Step 5: Run tests.** Run: `pnpm vitest run tests/integrations/llm/receipt.test.ts` — Expected: PASS. Then `pnpm typecheck` — Expected: clean (no other production caller constructs an image `ReceiptInput`/`ParseReceiptInput`; if a purchase test does, change its `url:` to `data:` too).

- [ ] **Step 6: Commit.** `git add -A && git commit -m "feat(receipt): image receipts carry base64 data instead of a URL"`

---

### Task 2: Parse `file_share` DMs + capture files

**Files:**
- Modify: `src/integrations/slack-events.ts` (SlackMessageContext + parseMessageEvent)
- Modify: `tests/integrations/slack-events.test.ts` (message-event cases)

- [ ] **Step 1: Write the failing tests** — add to `tests/integrations/slack-events.test.ts` a describe block. Use the existing test's helper to register and capture; if the file lacks one, add this self-contained block:

```ts
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { registerMessageHandler } from '../../src/integrations/slack-events.js';
import type { SlackApp } from '../../src/slack/app.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const capture = () => {
  const calls: unknown[] = [];
  const app = { message: (fn: (a: { event: unknown }) => Promise<void>) => calls.push(fn) } as unknown as SlackApp & {
    message: (fn: (a: { event: unknown }) => Promise<void>) => void;
  };
  const handler = vi.fn(async () => undefined);
  registerMessageHandler(app, handler, logger);
  const fire = (event: unknown) => (calls[0] as (a: { event: unknown }) => Promise<void>)({ event });
  return { handler, fire };
};

describe('parseMessageEvent — file_share + files', () => {
  it('parses an im file_share with files and (optional) empty text', async () => {
    const { handler, fire } = capture();
    await fire({
      user: 'U1', channel: 'D1', ts: '1.1', channel_type: 'im', subtype: 'file_share', text: '',
      files: [{ url_private: 'https://files.slack.com/r.jpg', mimetype: 'image/jpeg', size: 1234 }],
    });
    expect(handler).toHaveBeenCalledTimes(1);
    const ctx = handler.mock.calls[0][0] as { files: readonly { urlPrivate: string; mimeType: string; bytes: number }[]; text: string };
    expect(ctx.files).toEqual([{ urlPrivate: 'https://files.slack.com/r.jpg', mimeType: 'image/jpeg', bytes: 1234 }]);
  });

  it('parses a plain text im with no files', async () => {
    const { handler, fire } = capture();
    await fire({ user: 'U1', channel: 'D1', ts: '2.1', channel_type: 'im', text: 'option 2' });
    expect(handler).toHaveBeenCalledTimes(1);
    const ctx = handler.mock.calls[0][0] as { files: readonly unknown[]; text: string };
    expect(ctx.text).toBe('option 2');
    expect(ctx.files).toEqual([]);
  });

  it('drops bot messages, non-file_share subtypes, empty (no text + no files), and non-im channels', async () => {
    const { handler, fire } = capture();
    await fire({ user: 'U1', channel: 'D1', ts: '3.1', channel_type: 'im', bot_id: 'B1', text: 'x' });
    await fire({ user: 'U1', channel: 'D1', ts: '3.2', channel_type: 'im', subtype: 'message_changed', text: 'x' });
    await fire({ user: 'U1', channel: 'D1', ts: '3.3', channel_type: 'im', text: '' });
    await fire({ user: 'U1', channel: 'C1', ts: '3.4', channel_type: 'channel', text: 'x' });
    expect(handler).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify failure.** Run: `pnpm vitest run tests/integrations/slack-events.test.ts` — Expected: FAIL (`ctx.files` undefined; file_share currently dropped by the `subtype` guard).

- [ ] **Step 3: Implement.** In `src/integrations/slack-events.ts`, add the file type + extend the context and parser:

```ts
export type SlackFileRef = Readonly<{
  urlPrivate: string;
  mimeType: string;
  bytes: number;
}>;

export type SlackMessageContext = Readonly<{
  userId: string;
  channel: string;
  ts: string;
  threadTs: string | null;
  text: string;
  files: readonly SlackFileRef[];
}>;
```

  Replace `MessageEventShape` + `parseMessageEvent`:

```ts
type MessageEventShape = {
  user?: string;
  channel?: string;
  channel_type?: string;
  ts?: string;
  thread_ts?: string;
  text?: string;
  subtype?: string;
  bot_id?: string;
  files?: ReadonlyArray<{ url_private?: string; mimetype?: string; size?: number }>;
};

const parseFiles = (
  files: MessageEventShape['files'],
): readonly SlackFileRef[] =>
  (files ?? []).flatMap((f) =>
    f.url_private
      ? [{ urlPrivate: f.url_private, mimeType: f.mimetype ?? '', bytes: f.size ?? 0 }]
      : [],
  );

const parseMessageEvent = (ev: MessageEventShape): SlackMessageContext | null => {
  if (ev.bot_id) return null;
  if (ev.subtype && ev.subtype !== 'file_share') return null;
  const userId = ev.user ?? '';
  const channel = ev.channel ?? '';
  const ts = ev.ts ?? '';
  const text = ev.text ?? '';
  const files = parseFiles(ev.files);
  if (!userId || !channel || !ts) return null;
  if (!text && files.length === 0) return null;
  if (ev.channel_type && ev.channel_type !== 'im') return null;
  return Object.freeze({ userId, channel, ts, threadTs: ev.thread_ts ?? null, text, files });
};
```

- [ ] **Step 4: Run tests.** Run: `pnpm vitest run tests/integrations/slack-events.test.ts` — Expected: PASS. If pre-existing message-event tests asserted `toEqual({... without files})`, add `files: []` to their expected object.

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(slack): parse file_share DMs and capture file refs"`

---

### Task 3: `buildSlackFiles` — download a private file as base64

**Files:**
- Create: `src/integrations/slack-files.ts`
- Create: `tests/integrations/slack-files.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/integrations/slack-files.test.ts`):

```ts
import { describe, expect, it, vi } from 'vitest';
import { buildSlackFiles } from '../../src/integrations/slack-files.js';

describe('buildSlackFiles.download', () => {
  it('fetches with the bot token and returns base64 + mimeType + bytes', async () => {
    const bytes = new Uint8Array([104, 105]); // "hi"
    const fetchFn = vi.fn(async () => ({
      ok: true,
      headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => bytes.buffer,
    })) as unknown as typeof fetch;
    const files = buildSlackFiles('xoxb-test', fetchFn);

    const out = await files.download('https://files.slack.com/r.png');

    expect(out).toEqual({ data: Buffer.from(bytes).toString('base64'), mimeType: 'image/png', bytes: 2 });
    const [, init] = (fetchFn as unknown as { mock: { calls: [string, { headers: Record<string, string> }][] } }).mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer xoxb-test');
  });

  it('throws on a non-ok response', async () => {
    const fetchFn = vi.fn(async () => ({ ok: false, status: 403 })) as unknown as typeof fetch;
    const files = buildSlackFiles('xoxb-test', fetchFn);
    await expect(files.download('https://x')).rejects.toThrow(/403/);
  });
});
```

- [ ] **Step 2: Run to verify failure.** Run: `pnpm vitest run tests/integrations/slack-files.test.ts` — Expected: FAIL, module missing.

- [ ] **Step 3: Implement** (`src/integrations/slack-files.ts`):

```ts
export type SlackFileDownload = Readonly<{
  data: string;
  mimeType: string;
  bytes: number;
}>;

export type SlackFiles = Readonly<{
  download: (urlPrivate: string) => Promise<SlackFileDownload>;
}>;

export const buildSlackFiles = (
  botToken: string,
  fetchFn: typeof fetch = fetch,
): SlackFiles => ({
  download: async (urlPrivate: string): Promise<SlackFileDownload> => {
    const res = await fetchFn(urlPrivate, {
      headers: { Authorization: `Bearer ${botToken}` },
    });
    if (!res.ok) {
      throw new Error(`slack file download failed: ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      data: buf.toString('base64'),
      mimeType: res.headers.get('content-type') ?? 'application/octet-stream',
      bytes: buf.byteLength,
    };
  },
});
```

- [ ] **Step 4: Run tests.** Run: `pnpm vitest run tests/integrations/slack-files.test.ts` — Expected: PASS (2).

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(slack): buildSlackFiles downloads a private file as base64"`

---

### Task 4: `loadPersistedFlightOptions` — rebuild options from the latest search

**Files:**
- Modify: `src/agents/search/shared.ts` (add the helper + function imports)
- Create: `tests/agents/search/load-persisted-options.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/agents/search/load-persisted-options.test.ts`):

```ts
import { describe, expect, it } from 'vitest';
import { freshTempDb } from '../../db/helpers.js';
import { insertSearch, insertSummaries } from '../../../src/db/flight-search.js';
import { loadPersistedFlightOptions } from '../../../src/agents/search/shared.js';

const summary = {
  origin: 'KBP', destination: 'LIS', carrierIata: 'LO', carrierName: 'LOT',
  priceAmount: 500, durationMinutes: 200, segments: 1, stops: 0,
  outboundDeparture: '2026-07-01T08:00:00Z', outboundArrival: '2026-07-01T11:20:00Z',
};

describe('loadPersistedFlightOptions', () => {
  it('rebuilds FlightOptions from the latest search summaries (rank order)', () => {
    const { db } = freshTempDb();
    const search = insertSearch(db, { id: 'srch-1', bookingId: 'bk-1', paramsJson: '[]', source: 'initial', createdAt: '2026-05-14T10:00:00.000Z' });
    insertSummaries(db, [{
      id: 'opt-1', searchId: search.id, rank: 1, airline: 'LOT', flightNumber: 'LO',
      departIata: 'KBP', arriveIata: 'LIS', departAt: summary.outboundDeparture, arriveAt: summary.outboundArrival,
      segments: 1, baggageOutbound: 'carry-on', baggageReturn: 'none', priceUsd: 500,
      routeJson: JSON.stringify(['KBP', 'LIS']), rawSummaryJson: JSON.stringify(summary),
    }]);

    const options = loadPersistedFlightOptions(db, 'bk-1');

    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ id: 'opt-1', carrier: 'LOT', priceUsd: 500, segments: 1 });
  });

  it('returns [] when there is no search for the booking', () => {
    const { db } = freshTempDb();
    expect(loadPersistedFlightOptions(db, 'missing')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify failure.** Run: `pnpm vitest run tests/agents/search/load-persisted-options.test.ts` — Expected: FAIL, `loadPersistedFlightOptions` is not exported.

- [ ] **Step 3: Implement** — in `src/agents/search/shared.ts`, add `getLatestSearch`/`getSummariesForSearch` to the value imports from `../../db/flight-search.js` (they are currently type-only), import the connection + state types, and append:

```ts
export const loadPersistedFlightOptions = (
  db: SqliteDatabase,
  bookingId: string,
): readonly FlightOption[] => {
  const latest = getLatestSearch(db, bookingId);
  if (!latest) return [];
  return getSummariesForSearch(db, latest.id).map((row) =>
    summaryToFlightOption(row.id, JSON.parse(row.rawSummaryJson) as DuffelOptionSummary),
  );
};
```

  Ensure these are imported in `shared.ts`: `import type { SqliteDatabase } from '../../db/connection.js';` (already present), `FlightOption` (already imported from `../../graph/state.js`), `DuffelOptionSummary` (already imported), and add the runtime imports `getLatestSearch, getSummariesForSearch` from `../../db/flight-search.js`.

- [ ] **Step 4: Run tests.** Run: `pnpm vitest run tests/agents/search/load-persisted-options.test.ts` then `pnpm typecheck` — Expected: PASS + clean.

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(search): loadPersistedFlightOptions rebuilds options from the latest search"`

---

### Task 5: `buildMessageHandler` — route a DM by booking status

**Files:**
- Create: `src/integrations/slack-inbound-messages.ts`
- Create: `tests/integrations/slack-inbound-messages.test.ts`

- [ ] **Step 1: Write the failing test** (`tests/integrations/slack-inbound-messages.test.ts`):

```ts
import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import { insertBooking } from '../../src/db/queries.js';
import type { BookingState } from '../../src/graph/state.js';
import type { SlackMessageContext } from '../../src/integrations/slack-events.js';
import {
  buildMessageHandler,
  type MessageHandlerAgents,
} from '../../src/integrations/slack-inbound-messages.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

const agentsFake = () =>
  ({
    confirmation: { handleReply: vi.fn(async (): Promise<Partial<BookingState>> => ({})) },
    presentation: { handleReply: vi.fn(async (): Promise<Partial<BookingState>> => ({})) },
    purchase: { parseReceipt: vi.fn(async (): Promise<Partial<BookingState>> => ({})) },
  }) satisfies MessageHandlerAgents;

const ctx = (over: Partial<SlackMessageContext> = {}): SlackMessageContext => ({
  userId: 'U_emp',
  channel: 'D1',
  ts: '1700000000.1',
  threadTs: null,
  text: 'hello',
  files: [],
  ...over,
});

const harness = (status: string) => {
  const { db } = freshTempDb();
  const booking = insertBooking(db, sampleBooking({ employeeId: 'U_emp', status, ppApproved: 'yes' }));
  const agents = agentsFake();
  const resumeBooking = vi.fn(async () => undefined);
  const slackFiles = { download: vi.fn(async () => ({ data: 'YmFzZTY0', mimeType: 'image/png', bytes: 3 })) };
  const handler = buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger });
  return { db, booking, agents, resumeBooking, slackFiles, handler };
};

describe('buildMessageHandler', () => {
  it('routes Awaiting confirmation -> confirmation.handleReply, then resumes', async () => {
    const { booking, agents, resumeBooking, handler } = harness('Awaiting confirmation');
    await handler(ctx({ text: 'yes' }));
    expect(agents.confirmation.handleReply).toHaveBeenCalledTimes(1);
    expect(agents.confirmation.handleReply.mock.calls[0][1]).toEqual({ text: 'yes', slackMessageTs: '1700000000.1' });
    expect(resumeBooking).toHaveBeenCalledExactlyOnceWith(booking.bookingId);
  });

  it('routes Awaiting employee -> presentation.handleReply, then resumes', async () => {
    const { agents, resumeBooking, handler } = harness('Awaiting employee');
    await handler(ctx({ text: 'option 2' }));
    expect(agents.presentation.handleReply).toHaveBeenCalledTimes(1);
    expect(resumeBooking).toHaveBeenCalledTimes(1);
  });

  it('routes a text DM in Self-purchase -> parseReceipt(text)', async () => {
    const { agents, handler } = harness('Self-purchase — awaiting receipt');
    await handler(ctx({ text: 'Iberia $480 on 2026-05-12' }));
    expect(agents.purchase.parseReceipt).toHaveBeenCalledTimes(1);
    expect(agents.purchase.parseReceipt.mock.calls[0][1]).toEqual({ kind: 'text', text: 'Iberia $480 on 2026-05-12', slackMessageTs: '1700000000.1' });
  });

  it('routes a file DM in Self-purchase -> download + parseReceipt(image)', async () => {
    const { agents, slackFiles, handler } = harness('Self-purchase — awaiting receipt');
    await handler(ctx({ text: '', files: [{ urlPrivate: 'https://files.slack.com/r.png', mimeType: 'image/png', bytes: 3 }] }));
    expect(slackFiles.download).toHaveBeenCalledWith('https://files.slack.com/r.png');
    expect(agents.purchase.parseReceipt).toHaveBeenCalledWith(
      expect.anything(),
      { kind: 'image', data: 'YmFzZTY0', mimeType: 'image/png', bytes: 3, slackMessageTs: '1700000000.1' },
    );
  });

  it('ignores a DM from an employee with no reply-expecting booking', async () => {
    const { agents, resumeBooking, handler } = harness('Purchased');
    await handler(ctx({ text: 'hi' }));
    expect(agents.confirmation.handleReply).not.toHaveBeenCalled();
    expect(agents.presentation.handleReply).not.toHaveBeenCalled();
    expect(agents.purchase.parseReceipt).not.toHaveBeenCalled();
    expect(resumeBooking).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify failure.** Run: `pnpm vitest run tests/integrations/slack-inbound-messages.test.ts` — Expected: FAIL, module missing.

- [ ] **Step 3: Implement** (`src/integrations/slack-inbound-messages.ts`):

```ts
import type { Logger } from '../utils/logger.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { BookingState } from '../graph/state.js';
import type { ConfirmationAgent } from '../agents/confirmation/index.js';
import type { PresentationAgent } from '../agents/presentation/index.js';
import type { PurchaseAgent, ParseReceiptInput } from '../agents/purchase/index.js';
import type { ResumeBooking } from '../graph/resume.js';
import type { SlackFiles } from './slack-files.js';
import type { SlackMessageContext, SlackMessageHandler } from './slack-events.js';
import { getBookingById, listBookingsByEmployee } from '../db/queries.js';
import { initialBookingState } from '../graph/state.js';
import { loadPersistedFlightOptions } from '../agents/search/shared.js';

export type MessageHandlerAgents = Readonly<{
  confirmation: Pick<ConfirmationAgent, 'handleReply'>;
  presentation: Pick<PresentationAgent, 'handleReply'>;
  purchase: Pick<PurchaseAgent, 'parseReceipt'>;
}>;

export type MessageHandlerDeps = Readonly<{
  db: SqliteDatabase;
  agents: MessageHandlerAgents;
  resumeBooking: ResumeBooking;
  slackFiles: SlackFiles;
  logger: Logger;
}>;

const REPLY_STATUSES: ReadonlySet<string> = new Set([
  'Awaiting confirmation',
  'Awaiting employee',
  'Self-purchase — awaiting receipt',
]);

const pickBooking = (db: SqliteDatabase, employeeId: string) =>
  listBookingsByEmployee(db, employeeId).find((b) => REPLY_STATUSES.has(b.status)) ?? null;

const buildReceiptInput = async (
  deps: MessageHandlerDeps,
  ctx: SlackMessageContext,
): Promise<ParseReceiptInput> => {
  const file = ctx.files[0];
  if (!file) return { kind: 'text', text: ctx.text, slackMessageTs: ctx.ts };
  const { data } = await deps.slackFiles.download(file.urlPrivate);
  return { kind: 'image', data, mimeType: file.mimeType, bytes: file.bytes, slackMessageTs: ctx.ts };
};

export const buildMessageHandler = (deps: MessageHandlerDeps): SlackMessageHandler => {
  const { db, agents, resumeBooking, logger } = deps;
  return async (ctx: SlackMessageContext): Promise<void> => {
    const found = pickBooking(db, ctx.userId);
    if (!found) {
      logger.info(
        { event: 'slack.message.no_booking', userId: ctx.userId },
        'inbound DM with no reply-expecting booking — ignoring',
      );
      return;
    }
    const reload = getBookingById(db, found.bookingId);
    if (!reload) return;
    const baseState = initialBookingState(reload);
    const reply = { text: ctx.text, slackMessageTs: ctx.ts };
    if (reload.status === 'Awaiting confirmation') {
      await agents.confirmation.handleReply(baseState, reply);
    } else if (reload.status === 'Awaiting employee') {
      const state: BookingState = {
        ...baseState,
        flightOptions: loadPersistedFlightOptions(db, reload.bookingId),
      };
      await agents.presentation.handleReply(state, reply);
    } else {
      await agents.purchase.parseReceipt(baseState, await buildReceiptInput(deps, ctx));
    }
    await resumeBooking(reload.bookingId);
  };
};
```

- [ ] **Step 4: Run tests + typecheck.** Run: `pnpm vitest run tests/integrations/slack-inbound-messages.test.ts` then `pnpm typecheck` — Expected: PASS (5) + clean.

- [ ] **Step 5: Commit.** `git add -A && git commit -m "feat(slack): buildMessageHandler routes employee DMs by booking status"`

---

### Task 6: Register the message handler at boot

**Files:**
- Modify: `src/index.ts`

- [ ] **Step 1: Add imports** to `src/index.ts`:

```ts
import { registerMessageHandler } from './integrations/slack-events.js';
import { buildMessageHandler } from './integrations/slack-inbound-messages.js';
import { buildSlackFiles } from './integrations/slack-files.js';
```

  (`registerActionHandlers`/`wireGlobalErrorHandler` are already imported from `./integrations/slack-events.js`; merge `registerMessageHandler` into that existing import line instead of duplicating it.)

- [ ] **Step 2: Register inside the existing `if (slackApp)` block** (where `registerActionHandlers` is called), after `wireGlobalErrorHandler(...)`:

```ts
    const slackFiles = buildSlackFiles(env.SLACK_BOT_TOKEN);
    registerMessageHandler(
      slackApp,
      buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger }),
      logger,
    );
```

- [ ] **Step 3: Verify.** Run: `pnpm typecheck` then `pnpm build` — Expected: clean. (`agents` is the full `AgentNodes`, which structurally satisfies `MessageHandlerAgents`.)

- [ ] **Step 4: Commit.** `git add -A && git commit -m "feat(slack): register the inbound message handler at boot"`

---

### Task 7: End-to-end — a text DM advances a parked booking

**Files:**
- Create: `tests/graph/inbound-message-e2e.test.ts`

- [ ] **Step 1: Write the test** (`tests/graph/inbound-message-e2e.test.ts`):

```ts
import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { freshTempDb, sampleBooking } from '../db/helpers.js';
import type { SqliteDatabase } from '../../src/db/connection.js';
import { insertBooking, getBookingById, appendAuditEntry } from '../../src/db/queries.js';
import { transition as smTransition } from '../../src/services/state-machine.js';
import { resolve } from '../../src/services/airport-resolver.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import { buildGraph } from '../../src/graph/builder.js';
import type { BookingStatus } from '../../src/graph/state.js';
import { assembleAgentDeps } from '../../src/integrations/wire-agents.js';
import { buildResumeBooking } from '../../src/graph/resume.js';
import { buildMessageHandler } from '../../src/integrations/slack-inbound-messages.js';
import { createPortsFake } from '../_fakes/index.js';

const logger = pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('inbound message e2e (real agents, fake ports)', () => {
  it('a "yes" DM on Awaiting confirmation confirms and advances the booking', async () => {
    const { db } = freshTempDb();
    const ports = createPortsFake();
    ports.llm.parseConfirmationIntent.mockResolvedValueOnce({ kind: 'confirm' });
    const realTransition = async (
      bookingId: string,
      _from: BookingStatus,
      to: BookingStatus,
      reason?: string,
    ): Promise<void> => {
      await smTransition(
        { db, appendAudit: appendAuditEntry, emitSheetSync: async () => undefined, now: () => new Date(), logger },
        bookingId, to, reason,
      );
    };
    const agents = buildAgentNodes(
      logger,
      assembleAgentDeps({
        db, ports, transition: realTransition, resolver: { resolve },
        ids: { newId: () => 'id-1' }, clock: { nowIso: () => '2026-01-01T00:00:00.000Z' }, logger,
      }),
    );
    const graph = buildGraph({ agents });
    const resumeBooking = buildResumeBooking({ db, graph });
    const slackFiles = { download: async () => ({ data: '', mimeType: '', bytes: 0 }) };
    const handler = buildMessageHandler({ db, agents, resumeBooking, slackFiles, logger });
    const booking = insertBooking(db, sampleBooking({ employeeId: 'U_e2e', status: 'Awaiting confirmation', ppApproved: 'yes' }));

    await handler({ userId: 'U_e2e', channel: 'D1', ts: '1.1', threadTs: null, text: 'yes, looks good', files: [] });

    expect(getBookingById(db, booking.bookingId)?.status).not.toBe('Awaiting confirmation');
    expect(ports.duffel.searchFlights).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it.** Run: `pnpm vitest run tests/graph/inbound-message-e2e.test.ts` — Expected: PASS (confirm → `Searching` → search runs via resume; with the empty Duffel fake it lands on `Escalated`, so status is no longer `Awaiting confirmation` and `searchFlights` was called).

- [ ] **Step 3: Full verification.** Run: `pnpm typecheck` then `REDIS_URL=redis://localhost:6379 pnpm test:run`. Expected: clean typecheck; whole suite green.

- [ ] **Step 4: Commit.** `git add -A && git commit -m "test(slack): e2e — text DM confirms and advances a parked booking"`

---

## Self-review

- **Spec coverage:** status-routed handler (Task 5), wired at boot (Task 6), `file_share` parsing (Task 2), private-file download→base64 (Task 3), image `url`→`data` LLM contract (Task 1), options reconstruction for the `Awaiting employee` route (Task 4), e2e (Task 7). Slack-settings note is operator-side (documented in spec). Coordinator + Gmail explicitly out of scope.
- **Type consistency:** `ParseReceiptInput`/`ReceiptInput` image use `data` everywhere (Tasks 1, 5); `MessageHandlerAgents` exposes `confirmation.handleReply`/`presentation.handleReply`/`purchase.parseReceipt`, satisfied structurally by `AgentNodes` at boot (Task 6); `SlackFiles.download → {data,mimeType,bytes}` matches `buildReceiptInput` usage; `loadPersistedFlightOptions(db, bookingId)` signature matches the Task 5 call.
- **No placeholders:** every code step is complete.
- **Risk:** Task 1's type change can break other tests that construct an image `ReceiptInput`/`ParseReceiptInput` with `url`; Step 5 says run `pnpm typecheck` and fix any stragglers (change `url:` → `data:`). Task 2 may require adding `files: []` to pre-existing `parseMessageEvent` expectations.

## Then
After this slice merges, proceed to slice 3 (coordinator buttons + coordinator-channel handler), then wire real Gmail.
