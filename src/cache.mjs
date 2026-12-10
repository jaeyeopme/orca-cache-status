// Prompt cache state of open Orca chats, read from Orca's session DB and Claude Code's transcripts.
import { existsSync, openSync, readSync, fstatSync, closeSync, readdirSync, statSync } from 'node:fs'
// shortcut: needs the Node of a recent Orca (node:sqlite); an older one fails to load the plugin, go back to /usr/bin/sqlite3 -readonly -json if that turns up.
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Orca's data folder (Electron's userData): Orca names it to its worker, the rest is the default on each OS.
export const dataDir = (platform = process.platform, env = process.env, home = homedir()) =>
  env.ORCA_USER_DATA_PATH ? env.ORCA_USER_DATA_PATH
  : platform === 'darwin' ? join(home, 'Library/Application Support/orca')
  : platform === 'win32' ? join(env.APPDATA || join(home, 'AppData/Roaming'), 'orca')
  : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'orca')
export const DB = join(dataDir(), 'agent-session-domain.db')
const HOUR = 3600_000
const TAIL_BYTES = 512 * 1024
// shortcut: gives up past 32MB from the end (shows plain "cache cold"); read the whole file if that turns up.
const MAX_TAIL_BYTES = 32 * 1024 * 1024

// shortcut: reads Orca's internal DB (open tabs → Claude session id); breaks if Orca changes its schema.
const QUERY = `select r.adopted_native_id as id,
  json_extract(r.record_json, '$.provider') as agent,
  json_extract(r.record_json, '$.conversationName') as title,
  json_extract(r.record_json, '$.accountHome.path') as home,
  json_extract(r.record_json, '$.location.workspaceId') as workspaceId,
  -- Orca's last context report of the conversation, none from before a /clear.
  (select json_extract(i.payload_json, '$.body.contextUsage.used')
     from journal_items i join journal_chat_state c on c.session_id = i.session_id and c.epoch = i.epoch
     where i.session_id = r.session_id and i.hidden = 0 and i.context_window = 1
       and json_extract(i.payload_json, '$.body.contextUsage.used.kind') = 'report'
       and i.sequence > coalesce((select max(x.sequence) from journal_items x
         where x.session_id = i.session_id and x.epoch = i.epoch and x.hidden = 0 and x.context_clear = 1), -1)
     order by i.ordinal desc limit 1) as report
from agent_session_records r where r.session_id in (select session_id from agent_session_tabs)`

// Opened and closed per call: no handle stays on Orca's DB, and it is still ~2 ms against ~9 ms for a sqlite3 process.
export async function openChats(db = DB) {
  const conn = new DatabaseSync(db, { readOnly: true })
  try {
    return conn.prepare(QUERY).all().filter(r => r.id && r.agent === 'claude').map(r => ({ ...r, report: parseReport(r.report) }))
  } finally { conn.close() }
}

// { usedTokens, windowTokens, capturedAt } or null.
function parseReport(json) {
  try {
    const r = JSON.parse(json)
    return r?.windowTokens > 0 && typeof r.capturedAt === 'number' ? { usedTokens: r.usedTokens, windowTokens: r.windowTokens, capturedAt: r.capturedAt } : null
  } catch { return null }
}

// Managed accounts keep the profile home in Orca, but transcripts may sit in ~/.claude too.
export function findTranscript({ id, home }) {
  const roots = [home && join(home, 'projects'), home && join(home, '.claude/projects'), join(homedir(), '.claude/projects')]
  for (const root of roots) {
    if (!root || !existsSync(root)) continue
    for (const dir of readdirSync(root)) {
      const f = join(root, dir, id + '.jsonl')
      if (existsSync(f)) return f
    }
  }
  return null
}

// The last `bytes` of the file; whole: nothing is left before them.
function tail(file, bytes) {
  const fd = openSync(file, 'r')
  try {
    const size = fstatSync(fd).size
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    readSync(fd, buf, 0, len, size - len)
    return { text: buf.toString('utf8'), whole: len === size }
  } finally { closeSync(fd) }
}

// The main thread's last API response: { lastAt, ttlMs, tokens } (tokens: the context it filled),
// { compacted: true, compactedAt } when a /compact came after it (new context, new cache), null when there is none.
export function cacheOf(text) {
  let last = null, ttlMs = null
  for (const line of text.split('\n').reverse()) {
    if (last === null && line.includes('"compact_boundary"')) {
      let at = NaN
      try { at = Date.parse(JSON.parse(line).timestamp) } catch {}
      return Number.isNaN(at) ? { compacted: true } : { compacted: true, compactedAt: at }
    }
    if (!line.includes('"usage"')) continue
    let e
    try { e = JSON.parse(line) } catch { continue }
    const usage = e?.message?.usage
    // <synthetic>: a notice of Claude Code's own, such as an API error.
    if (e.type !== 'assistant' || e.isSidechain || !usage || e.message.model === '<synthetic>') continue
    if (last === null) {
      const n = k => (typeof usage[k] === 'number' ? usage[k] : 0)
      last = { lastAt: Date.parse(e.timestamp), tokens: n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens') + n('output_tokens') }
    }
    const cc = usage.cache_creation
    if (cc?.ephemeral_1h_input_tokens > 0) ttlMs = HOUR
    else if (cc?.ephemeral_5m_input_tokens > 0) ttlMs = 5 * 60_000
    if (ttlMs) break
  }
  return last === null ? null : { ...last, ttlMs: ttlMs ?? HOUR }
}

// Context fill, { tokens, window }: the transcript's figure when it is newer than Orca's per-turn report
// (so it moves within a long turn), against the report's window (the compaction window). null when unknown.
export function contextFill(report, cache) {
  // After a /compact only a report taken since then describes the new context.
  if (!report || (cache?.compacted && !(report.capturedAt > cache.compactedAt))) return null
  const fresher = cache?.tokens > 0 && cache.lastAt > report.capturedAt
  return { tokens: fresher ? cache.tokens : report.usedTokens, window: report.windowTokens }
}

// file → what it gave at that size and mtime: a tick with nothing new reads nothing (a long tail without a response cost tens of MB per tick).
const read = new Map()

export function sessionCache(chat) {
  const file = findTranscript(chat)
  if (!file) return null
  const { size, mtimeMs } = statSync(file)
  const seen = read.get(file)
  if (seen?.size === size && seen.mtimeMs === mtimeMs) return seen.cache
  // A single tool result or record line can be hundreds of KB, so read further back until something turns up.
  for (let bytes = TAIL_BYTES; ; bytes *= 4) {
    const { text, whole } = tail(file, bytes)
    const cache = cacheOf(text)
    if (cache || whole || bytes >= MAX_TAIL_BYTES) {
      read.set(file, { size, mtimeMs, cache })
      return cache
    }
  }
}

const mins = ms => ms >= 60_000 ? Math.floor(ms / 60_000) + 'm' : Math.max(1, Math.floor(ms / 1000)) + 's'

// Chats of the focused workspace. `workspace` is its workspace.list entry ({ id, path, hostId }).
// Orca's DB names a workspace `<project>::<path>[::workspace:<id>]`, the host API sometimes `identity:…`.
export function chatsIn(chats, workspace) {
  if (!workspace) return []
  const exact = chats.filter(c => c.workspaceId === workspace.id)
  if (exact.length) return exact
  // The same path on another machine (`ssh:…`, `runtime:…`) is another folder; Orca leaves hostId null for some local ones.
  if (!workspace.path || (workspace.hostId ?? 'local') !== 'local') return []
  return chats.filter(c => c.workspaceId?.split('::')[1] === workspace.path && !c.workspaceId.includes('::workspace:'))
}

// The row of the chat used last, null for none. A chat just compacted has no response yet: its compaction counts.
const usedAt = row => row.cache?.lastAt ?? row.cache?.compactedAt ?? 0
export const latestOf = rows => [...rows].sort((a, b) => usedAt(b) - usedAt(a))[0] ?? null

// Context forecast. U+FE0E asks for the text glyph, not a colour emoji,
// so every symbol sits at the text's size. No colour: Orca tones a whole item and has no colour per band.
const T = '\uFE0E'
// Icon to text: a space plus a no-break space, which HTML doesn't collapse. One space looks cramped.
const GAP = ' \u00A0'
const FORECAST = [
  { upTo: 25, icon: '☀' + T, word: 'Clear' },
  { upTo: 50, icon: '☁' + T, word: 'Cloudy' },
  { upTo: 75, icon: '☂' + T, word: 'Showers' },
  { upTo: 90, icon: '☇' + T, word: 'Storm' },
  { upTo: Infinity, icon: '↯' + T, word: 'Compact soon' },
]
// The cache icon empties as its time runs out: a third of the TTL per step, a snowflake once cold.
const PIES = ['◔', '◑', '◕'], COLD = '❄' + T
const hhmm = ms => new Date(ms).toTimeString().slice(0, 5)

const short = n => (n >= 999_500 ? `${(n / 1e6).toFixed(1).replace('.0', '')}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

// The status bar items for the focused workspace's chat ({ title, context, cache } or null) at `now`, by item id.
// Two items, icon and text together: separate items sit ~20px apart in Orca.
// shortcut: Orca doesn't tell plugins which chat tab is in front; with several chats in one workspace the caller picks the latest.
export function render(row, now) {
  const hidden = { visible: false }
  if (!row) return { context: hidden, cache: hidden }
  let context = hidden
  if (row.context) {
    const { tokens, window } = row.context
    const percent = Math.round((tokens / window) * 100)
    const f = FORECAST.find(b => percent < b.upTo)
    context = { visible: true, text: `${f.icon}${GAP}${f.word} ${percent}%`, tone: 'accent', tooltip: `${short(tokens)} / ${short(window)} of context` }
  }
  const expiresAt = row.cache?.lastAt ? row.cache.lastAt + row.cache.ttlMs : null
  const left = expiresAt === null ? -1 : expiresAt - now
  // Never '': Orca shows the plugin name for an empty tooltip.
  let cacheText, cacheTip = 'No cached prompt'
  if (left > 0) {
    cacheTip = `Expires ${hhmm(expiresAt)}`
    cacheText = `${PIES[Math.min(2, Math.floor((left / row.cache.ttlMs) * 3))]}${GAP}Cache ${mins(left)}`
  } else {
    const coldSince = expiresAt ?? row.cache?.compactedAt ?? null
    cacheText = `${COLD}${GAP}Cache cold` + (coldSince === null ? '' : ` since ${hhmm(coldSince)}`)
    if (coldSince !== null) cacheTip = `Expired ${hhmm(coldSince)}`
  }
  const items = { context, cache: { visible: true, text: cacheText, tone: 'accent', tooltip: cacheTip } }
  return items
}
