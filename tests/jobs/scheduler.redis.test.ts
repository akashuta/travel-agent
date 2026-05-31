import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import IORedis from 'ioredis';
import { Queue } from 'bullmq';
import { startScheduler, stopScheduler } from '../../src/jobs/scheduler.js';
import { buildBooking, buildFakeEnv } from './_doubles.js';
import type { Booking } from '../../src/graph/state.js';
import pino from 'pino';
import type { HandlerDeps, QueriesShim, StateMachineShim } from '../../src/jobs/types.js';

const REDIS_URL = process.env.REDIS_URL;

const stubAgents = () =>
  ({
    employeeOutreach: { initialDM: async () => ({}), reminder: async () => ({}), escalateAfterTimeout: async () => ({}) },
    escalation: { toCoordinator: async () => ({}), nudgeCoordinator: async () => ({}) },
    receipt: { reminder: async () => ({}), escalation: async () => ({}), parseReceipt: async () => ({}) },
    search: { searchFlights: async () => ({}), priceFlagCheck: async () => ({}) },
    visa: { check: async () => ({}), escalateIfRequired: async () => ({}) },
    purchase: {
      notifyCoordinator: async () => ({}),
      detectPurchased: async () => ({}),
      requestReceipt: async () => ({}),
      parseReceipt: async () => ({}),
      markReimbursed: async () => ({}),
      receiptReminderTick: async () => ({}),
      escalateOnReceiptTimeout: async () => ({}),
    },
    plus1Handler: { manualHandoff: async () => ({}) },
  }) as HandlerDeps['agents'];

describe.skipIf(!REDIS_URL)('scheduler (Redis)', () => {
  const url = REDIS_URL ?? '';
  const env = buildFakeEnv({
    SHEET_SYNC_INTERVAL_MS: 5_000,
    WORKERS_ENABLED: true,
    VISA_REFRESH_CRON: '0 4 * * *',
  } as Partial<import('../../src/config/env.js').Env>);
  const queries: QueriesShim = {
    getBookingById: (): Booking | null => buildBooking(),
    appendAuditEntry: (_db, entry) => ({
      id: 1,
      booking_id: entry.bookingId,
      employee_id: entry.employeeId,
      employee_name: entry.employeeName,
      step: entry.step,
      action: entry.action,
      details: entry.details === null ? null : JSON.stringify(entry.details),
      actor: entry.actor,
      timestamp: '2026-05-14T00:00:00.000Z',
    }),
    healthCheck: () => true,
  };
  const stateMachine: StateMachineShim = {
    transition: async () => undefined,
    canTransition: () => true,
  };
  const logger = pino({ level: 'silent' });

  let handle: Awaited<ReturnType<typeof startScheduler>> | null = null;
  let probeConn: IORedis | null = null;

  beforeAll(async () => {
    probeConn = new IORedis(url, { maxRetriesPerRequest: null, enableReadyCheck: false });
    const all = [
      'employee-reminder',
      'employee-escalation',
      'coordinator-timeout',
      'receipt-reminder',
      'receipt-escalation',
      'sheet-sync',
      'offer-refresh',
      'visa-refresh',
      'dead-letter',
    ];
    await Promise.all(
      all.map((n) =>
        new Queue(n, { connection: probeConn as IORedis }).obliterate({ force: true }).catch(() => undefined),
      ),
    );

    handle = await startScheduler({
      env,
      db: {} as unknown as HandlerDeps['db'],
      queries,
      stateMachine,
      agents: stubAgents(),
      logger,
      redisUrl: url,
    });
  }, 20_000);

  afterAll(async () => {
    if (handle) await stopScheduler(handle);
    if (probeConn) await probeConn.quit();
  });

  it('creates a sheet-sync repeatable scheduler', async () => {
    const schedulers = await handle!.queues['sheet-sync'].getJobSchedulers();
    expect(schedulers.length).toBeGreaterThanOrEqual(1);
    expect(schedulers[0]?.every).toBe(5_000);
  });

  it('exposes all nine queues', () => {
    expect(Object.keys(handle!.queues).length).toBe(9);
  });

  it('creates a visa-refresh repeatable scheduler with the cron pattern', async () => {
    const schedulers = await handle!.queues['visa-refresh'].getJobSchedulers();
    expect(schedulers.length).toBeGreaterThanOrEqual(1);
    expect(schedulers[0]?.pattern).toBe('0 4 * * *');
  });
});
