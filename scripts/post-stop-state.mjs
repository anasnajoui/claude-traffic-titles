#!/usr/bin/env node
// Stop-hook follower: scans the just-finished transcript for tool errors,
// then re-invokes traffic-light with --state error or --state idle.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { scriptDir } from './lib/paths.mjs';

const TL = join(scriptDir(import.meta.url), 'traffic-light.mjs');

let stdin = '';
process.stdin.on('data', (c) => { stdin += c; });
process.stdin.on('end', run);
process.stdin.on('error', () => run());
setTimeout(() => { if (!stdin) run(); }, 50);

function run() {
  let payload = {};
  try { payload = JSON.parse(stdin || '{}'); } catch {}
  const errored = payload.transcript_path && hasRecentError(payload.transcript_path);
  const state = errored ? 'error' : 'idle';
  spawnSync(process.execPath, [TL, '--state', state], {
    input: JSON.stringify(payload),
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  process.exit(0);
}

function hasRecentError(path) {
  if (!existsSync(path)) return false;
  try {
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    for (const line of lines.slice(-30)) {
      let d; try { d = JSON.parse(line); } catch { continue; }
      const msg = d.message?.content;
      if (Array.isArray(msg)) {
        for (const c of msg) {
          if (c && c.type === 'tool_result' && c.is_error === true) return true;
        }
      }
      if (d.toolUseResult && d.toolUseResult.is_error === true) return true;
      if (d.message?.stop_reason === 'error') return true;
      if (d.type === 'api_error') return true;
    }
  } catch {}
  return false;
}
