# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Orca plugin (`local.cache-status`): shows the focused workspace's Claude chat in the status bar as
`☀ Clear 21% of context 82k / 400k ⏲ cache 59m`.

## How it fits together
No build step and no dependencies: plain ESM run by Orca as a trusted worker (`orca-plugin.json` → `src/worker.mjs`).
- `src/worker.mjs` only wires things: every 15 s and on `workspace.changed` it runs
  `openChats` → `chatsIn` (focused workspace) → `sessionCache` + `contextFill` per chat → `render` → one `statusBar.update` per item.
- `src/cache.mjs` holds all the logic. `render(row, now)` and `cacheOf(text)` are pure, so they are tested without Orca; the I/O functions take a path (`openChats(db)`, `findTranscript({ id, home })`) so tests point them at temp files.
- The keys `render` returns are the `statusBarItems` ids in `orca-plugin.json`; change them together.

## Where the data comes from
- Open chats and Orca's per-turn context report: Orca's internal DB `~/Library/Application Support/orca/agent-session-domain.db`
  (`agent_session_records`, `agent_session_tabs`, `journal_items`, `journal_chat_state`), read with `/usr/bin/sqlite3 -readonly`.
  Not a public API; the query is in `src/cache.mjs`.
- Cache countdown: Claude Code transcripts `~/.claude/projects/*/<session id>.jsonl` (last main-thread usage, TTL from `cache_creation.ephemeral_1h/5m`, `compact_boundary`).
  Managed accounts keep their home under Orca's claude-profiles, but transcripts can be in ~/.claude, so both are searched.
- Focused workspace: the `workspace.changed` event. Plugins can't tell which chat tab is in front; with several chats the latest is shown.

## Status bar constraints
- Orca colours a whole item, so the icons are separate items (`sky`, `clock`) and only they carry a tone. Items: sky, context, clock, cache.
- Item text max 64 chars. Tones: neutral | accent | success | warning | danger. No weather/clock icons in Orca's icon set, so text glyphs with U+FE0E.

## Commands
- Tests: `node --test src/`; one test: `node --test --test-name-pattern='chatsIn' src/`
- Real data on this machine: `node scripts/live-check.mjs`
- Install: `orca plugin install <this folder> --json` (adds `--approve <fingerprint>` when the access or items change)
- Look at it: `orca plugin shot local.cache-status --status-bar --out /tmp/x.png`; logs: `orca plugin logs local.cache-status`
