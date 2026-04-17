#!/usr/bin/env node
// Stop-hook handler: summarizes the session via Haiku and writes a topic-label title.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadConfig, STATE_DIR, TITLES_INDEX, ensureUserConfigs } from './lib/paths.mjs';

const DEFAULTS = {
  enabled: true,
  model: 'claude-haiku-4-5-20251001',
  baseURL: 'http://127.0.0.1:8317/v1',
  apiKey: 'sk-dummy',
  updateThreshold: 3,
  maxRecentTurns: 8,
  maxTitleWords: 6,
  writeSummaryRecord: true,
  debug: false,
};
const cfg = loadConfig('smart-title.json', DEFAULTS, import.meta.url);
const LOG_FILE = join(STATE_DIR, 'smart-title.log');

function log(...args) {
  if (!cfg.debug) return;
  try { mkdirSync(dirname(LOG_FILE), { recursive: true }); appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${args.map(String).join(' ')}\n`); } catch {}
}

if (process.argv.includes('--worker')) {
  const payload = JSON.parse(process.env.SMART_TITLE_INPUT || '{}');
  runWorker(payload).catch(err => log('worker error', err?.message || err));
  process.on('beforeExit', () => process.exit(0));
} else {
  let stdin = '';
  process.stdin.on('data', (c) => { stdin += c; });
  process.stdin.on('end', () => {
    if (!cfg.enabled) { process.exit(0); return; }
    let payload = {};
    try { payload = JSON.parse(stdin || '{}'); } catch {}
    if (!payload.session_id || !payload.transcript_path) { process.exit(0); return; }
    const child = spawn(process.execPath, [resolve(process.argv[1]), '--worker'], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, SMART_TITLE_INPUT: JSON.stringify(payload) },
    });
    child.unref();
    process.exit(0);
  });
  process.stdin.on('error', () => process.exit(0));
}

async function runWorker({ session_id, transcript_path, cwd }) {
  log('worker start', session_id, transcript_path);
  ensureUserConfigs(import.meta.url);
  mkdirSync(STATE_DIR, { recursive: true });
  const stateFile = join(STATE_DIR, `${session_id}.json`);

  let state = { count: 0, lastTitle: null };
  if (existsSync(stateFile)) {
    try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch {}
  }
  state.count = (state.count || 0) + 1;
  writeFileSync(stateFile, JSON.stringify(state));

  if (state.count % Math.max(1, cfg.updateThreshold) !== 0) {
    log('throttled', state.count, '/', cfg.updateThreshold);
    return;
  }
  if (!existsSync(transcript_path)) { log('no transcript'); return; }

  const turns = extractRecentTurns(transcript_path, cfg.maxRecentTurns);
  if (turns.length === 0) { log('no turns'); return; }

  const title = await summarize(turns);
  if (!title) { log('no title'); return; }

  log('title:', title);
  state.lastTitle = title;
  state.lastUpdate = new Date().toISOString();
  writeFileSync(stateFile, JSON.stringify(state));

  updateTitlesIndex(session_id, title, cwd, transcript_path);
  if (cfg.writeSummaryRecord) appendSummaryRecord(transcript_path, title);
}

function extractRecentTurns(path, maxTurns) {
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  const turns = [];
  for (const line of lines) {
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.type !== 'user' && d.type !== 'assistant') continue;
    const msg = d.message?.content;
    let text = '';
    if (typeof msg === 'string') text = msg;
    else if (Array.isArray(msg)) {
      text = msg.filter(c => c && c.type === 'text').map(c => c.text || '').join(' ').trim();
    }
    text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');
    text = text.replace(/<command-[^>]+>[\s\S]*?<\/command-[^>]+>/g, '');
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (text.length > 600) text = text.slice(0, 600) + '…';
    turns.push({ role: d.type, text });
  }
  if (turns.length <= maxTurns) return turns;
  const firstUserIdx = turns.findIndex(t => t.role === 'user');
  const head = firstUserIdx >= 0 ? [turns[firstUserIdx]] : [];
  const tail = turns.slice(-(maxTurns - head.length));
  if (head.length && !tail.includes(head[0])) return [...head, ...tail];
  return tail;
}

async function summarize(turns) {
  // Instructions live INSIDE the user message because OAuth-backed proxies
  // (e.g. CLIProxyAPI through Claude Code OAuth) override the system prompt.
  const transcript = turns.map(t => `${t.role === 'user' ? 'USER' : 'ASSISTANT'}: ${t.text}`).join('\n\n').slice(0, 12000);
  const userMsg = `You will be given a coding-assistant transcript. Reply with ONLY a topic-label TITLE that describes what the USER is trying to do.\n\nRules:\n- ≤${cfg.maxTitleWords} words.\n- Title-case or sentence-case. Never a full sentence.\n- No quotes, no trailing punctuation, no "Title:" prefix, no explanation.\n- Describe the USER's task/topic, NEVER paraphrase the assistant's reply.\n\nExamples:\n  USER: "who owns this account?" -> Account Owner Lookup\n  USER: "fix port 8080 in cliproxyapi" -> CLIProxyAPI Port Fix\n  USER: "hi" -> Greeting\n  USER: "explain how oh-my-claude works" -> OMC Overview\n\nTRANSCRIPT:\n${transcript}\n\nTITLE:`;
  const body = { model: cfg.model, max_tokens: 40, messages: [{ role: 'user', content: userMsg }] };
  const url = cfg.baseURL.replace(/\/$/, '') + '/messages';
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${cfg.apiKey}`,
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!res.ok) { log('http', res.status, await res.text().catch(() => '')); return null; }
    const data = await res.json();
    return cleanTitle(data?.content?.[0]?.text || '');
  } catch (e) { log('fetch error', e?.message || e); return null; }
}

function cleanTitle(s) {
  if (!s) return null;
  let t = String(s).trim().split('\n')[0].trim();
  t = t.replace(/^["'`]+|["'`]+$/g, '');
  t = t.replace(/^title\s*[:\-]\s*/i, '');
  t = t.replace(/[.!?]+$/g, '');
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > cfg.maxTitleWords) t = words.slice(0, cfg.maxTitleWords).join(' ');
  return t || null;
}

function updateTitlesIndex(sessionId, title, cwd, transcriptPath) {
  let idx = {};
  if (existsSync(TITLES_INDEX)) { try { idx = JSON.parse(readFileSync(TITLES_INDEX, 'utf8')); } catch {} }
  idx[sessionId] = { title, cwd: cwd || null, transcript: transcriptPath, updatedAt: new Date().toISOString() };
  const tmp = TITLES_INDEX + '.tmp';
  writeFileSync(tmp, JSON.stringify(idx, null, 2));
  renameSync(tmp, TITLES_INDEX);
}

function appendSummaryRecord(transcriptPath, title) {
  try {
    let leafUuid = null;
    const lines = readFileSync(transcriptPath, 'utf8').split('\n').filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try { const d = JSON.parse(lines[i]); if (d.uuid && (d.type === 'user' || d.type === 'assistant')) { leafUuid = d.uuid; break; } } catch {}
    }
    appendFileSync(transcriptPath, JSON.stringify({ type: 'summary', summary: title, ...(leafUuid ? { leafUuid } : {}) }) + '\n');
  } catch (e) { log('appendSummary error', e?.message || e); }
}
