# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Orca plugin (`local.context-weather`): shows the focused workspace's Claude chat in the status bar as
`☀ Clear 21%  ◕ Cache 59m`.

## How it fits together
No build step and no dependencies: plain ESM run by Orca as a trusted worker (`orca-plugin.json` → `src/worker.mjs`).
- `src/worker.mjs` only wires things: every 5 s and on `workspace.changed` it runs
  `openChats` → `chatsIn` (focused workspace) → `sessionCache` + `contextFill` per chat → `render` → one `statusBar.update` per item.
- `src/remote.mjs` is the fallback when the focused workspace has no local chat: `remoteRows(workspaceId)` asks the paired servers, the pure `rowOf(page)` turns a reply into the row `render` takes.
- `src/cache.mjs` holds all the logic. `render(row, now)` and `cacheOf(text)` are pure, so they are tested without Orca; the I/O functions take a path (`openChats(db)`, `findTranscript({ id, home })`) so tests point them at temp files.
- The keys `render` returns are the `statusBarItems` ids in `orca-plugin.json`; change them together.

## Where the data comes from
- Open chats and Orca's per-turn context report: Orca's internal DB `~/Library/Application Support/orca/agent-session-domain.db`
  (`agent_session_records`, `agent_session_tabs`, `journal_items`, `journal_chat_state`), read with `node:sqlite` (read-only, opened and closed per tick; a `sqlite3` process per tick cost 9.8 ms CPU).
  Not a public API; the query is in `src/cache.mjs`.
- Cache countdown: Claude Code transcripts `~/.claude/projects/*/<session id>.jsonl` (last main-thread usage, TTL from `cache_creation.ephemeral_1h/5m`, `compact_boundary`). A transcript is read again only when its size or mtime changed.
  Managed accounts keep their home under Orca's claude-profiles, but transcripts can be in ~/.claude, so both are searched.
- Chats on a paired server (bots): no plugin API reaches them, so `src/remote.mjs` loads Orca's own client modules from `process.resourcesPath + /app.asar.unpacked/out` and calls `agent.list` and `agentSession.history` (tail) on each saved environment. It keeps one WebSocket per server (hello, E2EE ready, token auth, then calls; closed after 60 s unused): a refresh is ~40 ms, against ~90 ms per call with Orca's one-shot sender (`sendRemoteRuntimeRequestOnSocket`), which dials every time. The worker first draws the rows it last had for the workspace (`remembered`), and `agentSession.history` is skipped while every chat is `done` with the same `updatedAt` (`stampOf`). The reply has Orca's context report and its `capturedAt` (the cache start), a `compaction` status item, but no TTL. Never log a reply: it holds chat text. Don't use the `orca` CLI for this (130 MB per call).
- Focused workspace: `workspace.readContext`, asked every tick (`workspace.changed` only triggers a tick; a restarted worker gets no event). Plugins can't tell which chat tab is in front; with several chats the latest is shown.

## Status bar constraints
Decided 2026-12-09, after trying icon-only items with tones:
- Two items, `context` and `cache`, each icon + text. Orca puts ~20px between any two items, so an icon in its own item drifts away from its text.
- Every item has tone `accent`, always: neutral plugin items are muted grey, accent is the bright text Orca's own usage items have. No state colours: Orca tones a whole item and only has neutral | accent | success | warning | danger, which can't give each band its own colour (the sun came out green). State is carried by the glyph and the words.
- Context icons are text glyphs with U+FE0E (☀ ☁ ☂ ☇ ↯), one per band of `FORECAST`. The cache icon is a pie that empties with the time left (◕ ◑ ◔, a third of the TTL each) and ❄ once cold; the ⏲ it replaced rendered too faint. Colour emoji were rejected; Orca's built-in icon set has only `cloud` of the weather ones.
- Bar text is short (`☀ Clear 21%`); the sizes (`83k / 400k of context`) are the context item's tooltip. The cache item's tooltip is the expiry time (`Expires 02:45`, `Expired 23:30`, `No cached prompt`), never `''`: Orca shows the plugin name for an empty one and the hover popup can't be turned off.
- Item text max 64 chars.

## Commands
- Tests: `node --test src/`; one test: `node --test --test-name-pattern='chatsIn' src/`
- Real data on this machine: `node scripts/live-check.mjs`
- Install: `orca plugin install <this folder> --json` (adds `--approve <fingerprint>` when the access or items change)
- Look at it: `orca plugin shot local.context-weather --status-bar --out /tmp/x.png`; logs: `orca plugin logs local.context-weather`
