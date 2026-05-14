import { Redis } from 'ioredis';

export type RedisConnection = Redis;

export const createRedisConnection = (url: string): RedisConnection =>
  new Redis(url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: false,
  });

export const closeRedisConnection = async (conn: RedisConnection): Promise<void> => {
  await conn.quit();
};
