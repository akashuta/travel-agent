import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import IORedis from 'ioredis';
import { Queue, Worker } from 'bullmq';
import { attachDlq } from '../../src/jobs/dlq.js';
import pino from 'pino';

const REDIS_URL = process.env.REDIS_URL;

describe.skipIf(!REDIS_URL)('DLQ routing (Redis)', () => {
  const url = REDIS_URL ?? '';
  const conn = new IORedis(url, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const sourceQueue = new Queue('dlq-test-source', { connection: conn });
  const dlq = new Queue('dlq-test-sink', { connection: conn });
  const logger = pino({ level: 'silent' });
  const worker = new Worker(
    'dlq-test-source',
    async () => {
      throw new Error('boom');
    },
    { connection: conn, concurrency: 1 },
  );
  const detach = attachDlq(worker, dlq, logger);

  beforeAll(async () => {
    await sourceQueue.obliterate({ force: true });
    await dlq.obliterate({ force: true });
  });

  afterAll(async () => {
    detach();
    await worker.close();
    await sourceQueue.obliterate({ force: true });
    await dlq.obliterate({ force: true });
    await sourceQueue.close();
    await dlq.close();
    await conn.quit();
  });

  it('routes a job to dead-letter after attempts are exhausted', async () => {
    await sourceQueue.add(
      'failing',
      { bookingId: 'bk_dead', enqueuedAt: Date.now() },
      { attempts: 2, backoff: { type: 'fixed', delay: 10 } },
    );

    await new Promise<void>((resolve) => {
      const onCompleted = (): void => resolve();
      worker.on('failed', (job) => {
        if (job && job.attemptsMade >= 2) onCompleted();
      });
    });

    await new Promise((r) => setTimeout(r, 100));

    const counts = await dlq.getJobCounts('waiting', 'delayed', 'active');
    expect(counts.waiting + counts.delayed + counts.active).toBeGreaterThanOrEqual(1);
  }, 15_000);
});
