#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const path = input?.tool_input?.file_path ?? '';

const envTemplate = /(^|\/)\.env\.(example|sample|template)$/;
const secretPatterns = [
  /(^|\/)\.env$/,
  /(^|\/)\.env\.[A-Za-z0-9_-]+$/,
  /(^|\/)secrets\//,
  /\.sqlite(-shm|-wal|-journal)?$/,
  /(^|\/)credentials\//,
  /\.pem$/,
  /\.key$/,
];

if (envTemplate.test(path)) process.exit(0);

if (secretPatterns.some((re) => re.test(path))) {
  process.stderr.write(`blocked: ${path} is a secret/state file; not editable from Claude Code\n`);
  process.exit(2);
}
