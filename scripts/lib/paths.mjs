// Shared path + config resolution for claude-traffic-titles.
// User-visible files live under ~/.claude/traffic-titles/ so they're easy
// to find and edit. Plugin scripts live next to each other inside the
// installed plugin, resolved via import.meta.url.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, copyFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOME = homedir();
export const USER_DIR = join(HOME, '.claude', 'traffic-titles');
export const STATE_DIR = join(USER_DIR, 'state');
export const TITLES_INDEX = join(USER_DIR, 'session-titles.json');

export function scriptDir(metaUrl) {
  return dirname(fileURLToPath(metaUrl));
}

export function pluginRoot(metaUrl) {
  // scripts/ lives at <plugin-root>/scripts/
  return dirname(scriptDir(metaUrl));
}

function ensureUserDir() {
  if (!existsSync(USER_DIR)) mkdirSync(USER_DIR, { recursive: true });
  if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
}

// Copy config defaults from the plugin's config-defaults/ on first run,
// so the user can edit ~/.claude/traffic-titles/<name>.json freely without
// affecting the plugin install (which may be read-only or auto-updated).
export function ensureUserConfigs(metaUrl) {
  ensureUserDir();
  const defaultsDir = join(pluginRoot(metaUrl), 'config-defaults');
  if (!existsSync(defaultsDir)) return;
  for (const f of readdirSync(defaultsDir)) {
    const dest = join(USER_DIR, f);
    if (!existsSync(dest)) {
      try { copyFileSync(join(defaultsDir, f), dest); } catch {}
    }
  }
}

export function loadConfig(name, defaults, metaUrl) {
  ensureUserConfigs(metaUrl);
  const p = join(USER_DIR, name);
  if (!existsSync(p)) return defaults;
  try { return { ...defaults, ...JSON.parse(readFileSync(p, 'utf8')) }; }
  catch { return defaults; }
}

export function readTitlesIndex() {
  ensureUserDir();
  if (!existsSync(TITLES_INDEX)) return {};
  try { return JSON.parse(readFileSync(TITLES_INDEX, 'utf8')); } catch { return {}; }
}

export function writeTitlesIndex(idx) {
  ensureUserDir();
  const tmp = TITLES_INDEX + '.tmp';
  writeFileSync(tmp, JSON.stringify(idx, null, 2));
  renameSync(tmp, TITLES_INDEX);
}
