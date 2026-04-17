#!/usr/bin/env node
// Writes 🟡/🟢/🔴 + session title to the terminal title bar via OSC sequences.
// Spawns an animated braille spinner during busy state and triggers configurable
// alerts (sound, macOS notification) on state transitions.
import { readFileSync, writeFileSync, existsSync, openSync, writeSync, closeSync, unlinkSync, mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { loadConfig, STATE_DIR, TITLES_INDEX, scriptDir } from './lib/paths.mjs';

const DEFAULTS = {
  enabled: true,
  prefix: 'OMC',
  separator: '⋮',
  fallback: 'New session',
  maxLen: 40,
  badges: { idle: '🟢', busy: '🟡', error: '🔴', waiting: '🔴' },
  spinner: { enabled: true, frames: '⠋,⠙,⠹,⠸,⠼,⠴,⠦,⠧,⠇,⠏', intervalMs: 90 },
  alerts: {
    error: { sound: '/System/Library/Sounds/Bottle.aiff', notify: true, notifyTitle: 'Claude Code', notifyMessage: 'Something errored' },
    idle:  { sound: null, notify: false },
  },
};
const cfg = loadConfig('traffic-light.json', DEFAULTS, import.meta.url);
const SCRIPT_DIR = scriptDir(import.meta.url);
const SPINNER_SCRIPT = join(SCRIPT_DIR, 'title-spinner.mjs');
const DEBUG_LOG = join(STATE_DIR, 'traffic-light.log');

const stateArgIdx = process.argv.indexOf('--state');
const state = stateArgIdx >= 0 ? process.argv[stateArgIdx + 1] : 'idle';

const BADGE = {
  idle:    cfg.badges?.idle    ?? '🟢',
  busy:    cfg.badges?.busy    ?? '🟡',
  error:   cfg.badges?.error   ?? cfg.badges?.waiting ?? '🔴',
  waiting: cfg.badges?.waiting ?? cfg.badges?.error   ?? '🔴',
};

function dlog(...a) {
  try { mkdirSync(STATE_DIR, { recursive: true }); appendFileSync(DEBUG_LOG, `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch {}
}

if (!cfg.enabled) process.exit(0);

let stdin = '';
process.stdin.on('data', (c) => { stdin += c; });
process.stdin.on('end', run);
process.stdin.on('error', () => process.exit(0));
setTimeout(() => { if (!stdin) run(); }, 50);

function run() {
  let payload = {};
  try { payload = JSON.parse(stdin || '{}'); } catch {}
  const sessionId = payload.session_id || '';
  dlog('invoked state=' + state, 'event=' + (payload.hook_event_name || '?'), 'session=' + sessionId.slice(0, 8), 'stdinBytes=' + stdin.length);

  const title = lookupTitle(sessionId);
  const badge = BADGE[state] || BADGE.idle;
  const max = cfg.maxLen ?? 40;
  const fallback = cfg.fallback ?? 'New session';
  const prefix = cfg.prefix ?? '';
  const sep = cfg.separator ?? '⋮';
  const raw = title || fallback;
  const t = raw.length > max ? raw.slice(0, max - 1) + '…' : raw;

  killSpinner(sessionId);

  if (state === 'busy' && cfg.spinner?.enabled) {
    startSpinner({ sessionId, badge, prefix, sep, title: t });
  } else {
    const left = prefix ? `${badge} ${prefix} ${sep} ` : `${badge} `;
    writeTitle(`${left}${t}`);
  }

  triggerAlert(state, t);
  process.exit(0);
}

function lookupTitle(sessionId) {
  if (!sessionId || !existsSync(TITLES_INDEX)) return '';
  try { const idx = JSON.parse(readFileSync(TITLES_INDEX, 'utf8')); return idx[sessionId]?.title || ''; }
  catch { return ''; }
}

function writeTitle(label) {
  const seq = `\x1b]0;${label}\x07`;
  const out = process.env.TMUX ? `\x1bPtmux;\x1b${seq}\x1b\\` : seq;
  let fd;
  try { fd = openSync('/dev/tty', 'w'); writeSync(fd, out); }
  catch {} finally { if (fd != null) try { closeSync(fd); } catch {} }
}

function spinnerPidFile(sessionId) {
  return join(STATE_DIR, `spinner-${sessionId || 'global'}.pid`);
}

function killSpinner(sessionId) {
  const pf = spinnerPidFile(sessionId);
  if (!existsSync(pf)) return;
  try {
    const pid = parseInt(readFileSync(pf, 'utf8').trim(), 10);
    if (pid > 0) { try { process.kill(pid, 'SIGTERM'); } catch {} }
  } catch {}
  try { unlinkSync(pf); } catch {}
}

function getControllingTty() {
  try {
    const out = execSync(`ps -o tty= -p ${process.pid}`, { encoding: 'utf8' }).trim();
    if (!out || out === '?' || out === '??') return null;
    return out.startsWith('/') ? out : '/dev/' + out;
  } catch { return null; }
}

function startSpinner({ sessionId, badge, prefix, sep, title }) {
  const ttyPath = getControllingTty();
  if (!ttyPath) { dlog('startSpinner: no controlling tty'); return; }
  let probe; try { probe = openSync(ttyPath, 'w'); closeSync(probe); }
  catch (e) { dlog('startSpinner: tty not writable', ttyPath, e?.message || e); return; }

  mkdirSync(STATE_DIR, { recursive: true });
  const frames = cfg.spinner?.frames || '⠋,⠙,⠹,⠸,⠼,⠴,⠦,⠧,⠇,⠏';
  const interval = String(cfg.spinner?.intervalMs ?? 90);
  const args = [
    SPINNER_SCRIPT,
    '--tty', ttyPath,
    '--badge', badge,
    '--prefix', prefix || '',
    '--sep', sep,
    '--title', title,
    '--frames', frames,
    '--interval', interval,
  ];
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', env: { ...process.env } });
    if (child.pid) { writeFileSync(spinnerPidFile(sessionId), String(child.pid)); dlog('startSpinner: spawned pid=' + child.pid, 'tty=' + ttyPath, 'badge=' + badge, 'title=' + title); }
    child.unref();
  } catch (e) { dlog('startSpinner: spawn error', e?.message || e); }
}

function triggerAlert(state, title) {
  const a = cfg.alerts?.[state];
  if (!a) return;
  if (a.sound) {
    try { spawn('afplay', [a.sound], { detached: true, stdio: 'ignore' }).unref(); }
    catch (e) { dlog('afplay error', e?.message || e); }
  }
  if (a.notify) {
    const t = (a.notifyTitle || 'Claude Code').replace(/"/g, '\\"');
    const subtitle = (title || '').replace(/"/g, '\\"');
    const msg = (a.notifyMessage || '').replace(/"/g, '\\"');
    const script = `display notification "${msg}" with title "${t}" subtitle "${subtitle}"`;
    try { spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' }).unref(); }
    catch (e) { dlog('osascript error', e?.message || e); }
  }
}
