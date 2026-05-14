#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const input = JSON.parse(readFileSync(0, 'utf8'));
const path = input?.tool_input?.file_path ?? '';

if (!/\.tsx?$/.test(path)) process.exit(0);
if (!existsSync('package.json')) process.exit(0);

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (!pkg.scripts || !pkg.scripts.typecheck) process.exit(0);

const result = spawnSync('pnpm', ['typecheck'], { stdio: 'inherit' });
if (result.status !== 0) {
  process.stderr.write(`typecheck failed after edit to ${path}\n`);
  process.exit(2);
}
