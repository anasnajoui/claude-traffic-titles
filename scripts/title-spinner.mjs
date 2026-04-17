#!/usr/bin/env node
// Detached daemon: animates the terminal title bar while Claude is busy.
import { openSync, writeSync, closeSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, arr) => {
  if (v.startsWith('--')) acc.push([v.slice(2), arr[i + 1]]);
  return acc;
}, []));

const frames = (args.frames || '⠋,⠙,⠹,⠸,⠼,⠴,⠦,⠧,⠇,⠏').split(',');
const interval = Math.max(40, parseInt(args.interval || '90', 10));
const badge    = args.badge  || '🟡';
const prefix   = args.prefix || '';
const sep      = args.sep    || '⋮';
const title    = args.title  || '';
const ttyPath  = args.tty    || '/dev/tty';
const inTmux   = !!process.env.TMUX;

let fd;
try { fd = openSync(ttyPath, 'w'); } catch { process.exit(0); }

let i = 0;
function tick() {
  const frame = frames[i++ % frames.length];
  const head = badge ? `${badge} ${frame}` : frame;
  const tail = prefix ? `${prefix} ${sep} ${title}` : title;
  const label = tail ? `${head} ${tail}` : head;
  const seq = `\x1b]0;${label}\x07`;
  const out = inTmux ? `\x1bPtmux;\x1b${seq}\x1b\\` : seq;
  try { writeSync(fd, out); }
  catch { try { closeSync(fd); } catch {} process.exit(0); }
}

const t = setInterval(tick, interval);
const stop = () => { clearInterval(t); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('SIGHUP', stop);
tick();
setTimeout(stop, 60 * 60 * 1000).unref();
