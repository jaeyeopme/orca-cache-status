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

- Orca's session database, `~/Library/Application Support/orca/agent-session-domain.db`, read-only with Node's built-in SQLite: which chats are open and Orca's last context report. This is not a public API and can break when Orca changes its schema.
- Claude Code transcripts, `~/.claude/projects/*/<session id>.jsonl`: the last response's time and cache TTL.

When the focused workspace has no chat on this machine, it also asks your paired Orca servers (the ones saved under Settings) for that workspace's chats, over Orca's own pairing connection: one connection kept open while such a workspace is in view, and a read request every 5 s on it for the chat list, plus one for the tail of Orca's journal of a chat when that chat is mid-turn or has changed. This uses the client modules shipped inside Orca.app and your saved pairing, which the `workspace:read` grant does not mention; it is not a public API either, and when it breaks only the server chats disappear. For those chats the cache is assumed to last 1 hour.

macOS only, Orca 1.4.248 or newer. Nothing is written, and nothing is sent anywhere but those requests to your own servers.

## Develop

```sh
orca plugin validate .
orca plugin test .            # or: node --test src/
node scripts/live-check.mjs   # what the bar would show for each open chat on this machine
orca plugin dev watch .       # load this folder into Orca and stream its logs
```

## License

MIT
