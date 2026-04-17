#!/usr/bin/env node
// Notification-hook follower: classifies the message as error vs. user-input
// and forwards to traffic-light with --state error or --state idle.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { scriptDir, STATE_DIR } from './lib/paths.mjs';

const TL = join(scriptDir(import.meta.url), 'traffic-light.mjs');
const LOG = join(STATE_DIR, 'notification-router.log');

const ERROR_PATTERNS = [
  /api error/i,
  /rate limit/i,
  /temporarily limiting/i,
  /quota/i,
  /\berror\b/i,
  /failed/i,
  /timeout/i,
  /overloaded/i,
  /connection (refused|reset|lost)/i,
];

function dlog(...a) {
  try { mkdirSync(STATE_DIR, { recursive: true }); appendFileSync(LOG, `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch {}
}

let stdin = '';
process.stdin.on('data', (c) => { stdin += c; });
process.stdin.on('end', run);
process.stdin.on('error', () => run());
setTimeout(() => { if (!stdin) run(); }, 50);

function run() {
  let payload = {};
  try { payload = JSON.parse(stdin || '{}'); } catch {}
  const msg = String(payload.message || payload.title || '').trim();
  const isError = ERROR_PATTERNS.some(re => re.test(msg));
  const state = isError ? 'error' : 'idle';
  dlog('msg=' + JSON.stringify(msg).slice(0, 200), '-> state=' + state);
  spawnSync(process.execPath, [TL, '--state', state], {
    input: JSON.stringify(payload),
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  process.exit(0);
}
