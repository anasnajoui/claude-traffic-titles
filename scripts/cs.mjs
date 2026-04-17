#!/usr/bin/env node
// `cs` — list Claude Code sessions with their smart-titles.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { TITLES_INDEX } from './lib/paths.mjs';

const HOME = homedir();
const PROJECTS = join(HOME, '.claude', 'projects');

const args = process.argv.slice(2);
const cwdFilter = (args.includes('--here') || args.includes('-h')) ? process.cwd() : null;
const limit = (() => { const i = args.indexOf('--limit'); return i >= 0 && args[i + 1] ? parseInt(args[i + 1], 10) : 30; })();

let titles = {};
if (existsSync(TITLES_INDEX)) { try { titles = JSON.parse(readFileSync(TITLES_INDEX, 'utf8')); } catch {} }

const rows = [];
if (existsSync(PROJECTS)) {
  for (const proj of readdirSync(PROJECTS)) {
    const dir = join(PROJECTS, proj);
    let st; try { st = statSync(dir); } catch { continue; }
    if (!st.isDirectory()) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue;
      const sessionId = f.replace(/\.jsonl$/, '');
      const full = join(dir, f);
      let mtime; try { mtime = statSync(full).mtime; } catch { continue; }
      const meta = titles[sessionId] || {};
      rows.push({
        sessionId,
        title: meta.title || '(untitled)',
        cwd: meta.cwd || decodeProjectDir(proj),
        mtime,
      });
    }
  }
}

let filtered = rows;
if (cwdFilter) filtered = rows.filter(r => r.cwd && r.cwd === cwdFilter);
filtered.sort((a, b) => b.mtime - a.mtime);
filtered = filtered.slice(0, limit);

if (filtered.length === 0) {
  console.error('No sessions found' + (cwdFilter ? ` in ${cwdFilter}` : '') + '.');
  process.exit(0);
}

const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n);
const SEP = '  ';
console.log(pad('ID', 10) + SEP + pad('TITLE', 50) + SEP + pad('AGO', 8) + SEP + 'PROJECT');
console.log('-'.repeat(110));
for (const r of filtered) {
  const id = r.sessionId.slice(0, 8);
  const ago = humanAgo(r.mtime);
  const proj = r.cwd ? r.cwd.replace(HOME, '~') : '?';
  console.log(pad(id, 10) + SEP + pad(truncate(r.title, 50), 50) + SEP + pad(ago, 8) + SEP + proj);
}
console.log('\nResume:  claude --resume <ID>');

function decodeProjectDir(name) { if (!name.startsWith('-')) return null; return name.replace(/-/g, '/'); }
function truncate(s, n) { return s.length <= n ? s : s.slice(0, n - 1) + '…'; }
function humanAgo(d) {
  const sec = (Date.now() - new Date(d).getTime()) / 1000;
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}
