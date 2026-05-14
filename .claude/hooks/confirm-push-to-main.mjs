#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const cmd = input?.tool_input?.command ?? '';

if (!/\bgit\s+push\b/.test(cmd)) process.exit(0);

const pushToMain = /\b(origin\s+(HEAD:)?main|\bmain(:|\s|$))/.test(cmd);
const forceFlag = /\s(--force(-with-lease)?|-f)\b/.test(cmd);

if (pushToMain) {
  process.stderr.write('blocked: push to main is not allowed from Claude Code; run it manually in your shell if intended\n');
  process.exit(2);
}
if (forceFlag) {
  process.stderr.write('blocked: force-push is not allowed from Claude Code; run it manually in your shell if intended\n');
  process.exit(2);
}
