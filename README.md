# claude-traffic-titles

Smart auto-named Claude Code sessions + a traffic-light terminal title bar that tells you which window needs you.

```
🟡 ⠋ OMC ⋮ Refactor Auth Module        ← working (animated braille spinner)
🟢   OMC ⋮ Refactor Auth Module        ← your turn (finished, permission, or question)
🔴   OMC ⋮ Refactor Auth Module        ← something errored (with optional sound + macOS banner)
```

Built for managing many Claude Code windows at once. Solves "which tab is doing what" without staring at any of them.

## What you get

- **Auto-named sessions** — Haiku 4.5 summarises each session into a ≤6-word topic label after every few turns. No more random session UUIDs.
- **Traffic-light title bar** — three states surfaced in the OS title bar / tab strip across iTerm2, macOS Terminal, Ghostty, Alacritty, tmux.
- **Animated spinner during busy** — braille frames `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏` rotate while Claude works.
- **Smart error detection** — scans the transcript on Stop for `is_error: true` tool results, and pattern-matches Notification messages for API errors / rate limits.
- **Configurable alerts** — sound + macOS banner on error (off by default for idle).
- **`cs` session lister** — pretty list of all sessions across all projects with their auto-titles, ready to `claude --resume`.

## Install

Requires Claude Code with plugin support and Node.js 18+.

```text
/plugin marketplace add <YOUR_GH_USER>/claude-traffic-titles
/plugin install claude-traffic-titles@claude-traffic-titles
```

The hooks register automatically. Restart Claude Code.

### One more thing
Add this to `~/.claude/settings.json` so Claude Code stops overwriting our title:

```json
{ "env": { "CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1" } }
```

### Optional: `cs` shell alias

```bash
echo 'alias cs="node ~/.claude/plugins/cache/<marketplace>/claude-traffic-titles/scripts/cs.mjs"' >> ~/.zshrc
```

(adjust the path to wherever your plugin manager installed it; `which claude` + plugin docs will tell you.)

## Configuration

On first run, defaults are copied to `~/.claude/traffic-titles/`:

- `smart-title.json` — model, throttle, title length
- `traffic-light.json` — badges, prefix, separator, spinner, alerts

Edit those files freely; plugin updates won't overwrite them.

### Pick another sound
Built-in macOS sounds in `/System/Library/Sounds/`: `Bottle`, `Pop`, `Tink`, `Submarine`, `Glass`, `Hero`, `Funk`, `Morse`, `Ping`, `Purr`, `Sosumi`. Set `null` to silence.

### Pick another spinner
Try: `"|,/,-,\\"` (classic), `"⣾,⣽,⣻,⢿,⡿,⣟,⣯,⣷"` (heavy braille), `"◐,◓,◑,◒"` (moon), `"▖,▘,▝,▗"` (corners).

## How it works

| Hook | Script | Effect |
|---|---|---|
| `SessionStart` | `traffic-light.mjs --state idle` | 🟢 on launch |
| `UserPromptSubmit` | `traffic-light.mjs --state busy` | 🟡 + spinner |
| `Stop` | `smart-title.mjs` + `post-stop-state.mjs` | regenerates title; routes to 🟢 (clean) or 🔴 (tool errored) |
| `Notification` | `notification-router.mjs` | classifies message → 🟢 (permission/idle) or 🔴 (API error / rate limit) |
| `PreToolUse(AskUserQuestion\|ExitPlanMode)` | `traffic-light.mjs --state idle` | 🟢 while a question is open |
| `PostToolUse(AskUserQuestion\|ExitPlanMode)` | `traffic-light.mjs --state busy` | back to 🟡 once answered |

## Title model — by design

Two states is enough for "what does this window want from me?":

- 🟡 = **working** — don't touch
- 🟢 = **your turn** — give input (a permission yes/no, an answer, or the next prompt — all the same action from your side)

🔴 is reserved for **something broke** so it carries actual information: a tool failed or the API errored.

## How smart-title talks to Haiku

By default, smart-title hits a local OpenAI-compatible endpoint at `http://127.0.0.1:8317/v1` (CLIProxyAPI). If you don't run a local proxy, set `baseURL` and `apiKey` in `~/.claude/traffic-titles/smart-title.json` to point at the Anthropic API directly:

```json
{
  "baseURL": "https://api.anthropic.com/v1",
  "apiKey": "sk-ant-…"
}
```

(The script sends both `Authorization: Bearer` and `x-api-key` headers, so it works with proxies that expect either.)

## State + logs

Everything user-visible lives under `~/.claude/traffic-titles/`:

```
~/.claude/traffic-titles/
├── smart-title.json          (your config)
├── traffic-light.json        (your config)
├── session-titles.json       (auto-generated index)
└── state/
    ├── <sessionId>.json      (per-session smart-title state)
    ├── spinner-<id>.pid      (running spinner PID)
    ├── smart-title.log       (debug log if enabled)
    ├── traffic-light.log     (every state transition)
    └── notification-router.log
```

## Troubleshooting

- **Title not changing** → make sure `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` is in your `~/.claude/settings.json` env block. Otherwise Claude Code overwrites it every render.
- **Title shows the literal command** for ~1s on startup → that's your shell prompt rendering before Claude finishes loading. The `SessionStart` hook flips it the moment Claude is ready.
- **Spinner not animating** → enable `debug: true` in `smart-title.json`, look at `~/.claude/traffic-titles/state/traffic-light.log`. Most common cause: a subagent hook fires from a context with no controlling TTY — that's harmless and silently no-ops; check that the *main* session's UserPromptSubmit logged `spawned pid=…`.
- **Wrong session_id in logs (`ses_xxx…`)** → those are subagent contexts, ignore them.

## License

MIT
