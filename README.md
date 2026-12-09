# Context Weather

An [Orca](https://github.com/stablyai/orca) plugin that shows the Claude chat of the focused workspace in the status bar:

| | |
|---|---|
| Plenty of room, cache fresh | ![Clear 21%, Cache 59m](docs/clear.png) |
| Filling up, cache half gone | ![Showers 62%, Cache 28m](docs/showers.png) |
| Nearly full, cache expired | ![Compact soon 93%, Cache cold since 18:10](docs/cold.png) |

- **Context**: how full the context window is, as a forecast (☀ Clear, ☁ Cloudy, ☂ Showers, ☇ Storm, ↯ Compact soon). Hover for the token counts.
- **Cache**: time left before the prompt cache expires. The pie empties as it runs out (◕ ◑ ◔); once cold it reads `❄ Cache cold since 18:10`, and the next message re-reads the whole context.

## Install

```sh
orca plugin install jaeyeopme/orca-context-weather
```

Orca prints what the plugin is granted and the `--approve <fingerprint>` to re-run with.

## What it reads

The plugin runs as a trusted worker (its own Node.js process, with your user account's access). It only reads:

- Orca's session database, `~/Library/Application Support/orca/agent-session-domain.db`, with `/usr/bin/sqlite3 -readonly`: which chats are open and Orca's last context report. This is not a public API and can break when Orca changes its schema.
- Claude Code transcripts, `~/.claude/projects/*/<session id>.jsonl`: the last response's time and cache TTL.

macOS only, Orca 1.4.248 or newer. Nothing is written and nothing leaves the machine.

## Develop

```sh
orca plugin validate .
orca plugin test .            # or: node --test src/
node scripts/live-check.mjs   # what the bar would show for each open chat on this machine
orca plugin dev watch .       # load this folder into Orca and stream its logs
```

## License

MIT
