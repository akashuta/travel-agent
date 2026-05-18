import { mkdir, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { QuarantineEntry } from './types.js';

const DEFAULT_DIR = 'data/quarantine';

const serialize = (entries: readonly QuarantineEntry[]): string =>
  entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length > 0 ? '\n' : '');

export const appendQuarantine = async (
  entries: readonly QuarantineEntry[],
  runId: string,
  baseDir: string = DEFAULT_DIR,
): Promise<string> => {
  await mkdir(baseDir, { recursive: true });
  const path = join(baseDir, `visa-rules-${runId}.jsonl`);
  if (entries.length > 0) await appendFile(path, serialize(entries), 'utf8');
  return path;
};
