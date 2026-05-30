import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import IORedis from 'ioredis';
import { Queue } from 'bullmq';
import { enqueue } from '../../src/jobs/idempotency.js';

const REDIS_URL = process.env.REDIS_URL;

describe.skipIf(!REDIS_URL)('idempotency (Redis)', () => {
  const url = REDIS_URL ?? '';
  const conn = new IORedis(url, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const queue = new Queue('idemp-test', { connection: conn });

  beforeAll(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
    await conn.quit();
  });

  it('returns the same job for repeated enqueues with the same bookingId', async () => {
    const first = await enqueue(queue, 'idemp-test', { bookingId: 'bk_x', enqueuedAt: Date.now() });
    const second = await enqueue(queue, 'idemp-test', { bookingId: 'bk_x', enqueuedAt: Date.now() });

    expect(first?.id).toBe('idemp-test-bk_x');
    expect(second?.id).toBe('idemp-test-bk_x');

    const counts = await queue.getJobCounts('waiting', 'delayed', 'active');
    expect(counts.waiting + counts.delayed + counts.active).toBe(1);
  });
});
