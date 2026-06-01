import { describe, it, expect } from 'vitest';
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
