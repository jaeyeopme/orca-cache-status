// Run: node --test
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { cacheOf, chatsIn, contextFill, dataDir, findTranscript, latestOf, openChats, render, sessionCache } from './cache.mjs'

const HOUR = 3600_000
const t0 = Date.parse('2026-12-09T10:00:00Z')
const line = (o) => JSON.stringify(o)
const usage = (timestamp, u, extra = {}) => line({ type: 'assistant', timestamp, ...extra, message: { usage: u } })
// The visible items' text, left to right, as the status bar shows them.
const plain = (items) => Object.values(items).filter(i => i.visible).map(i => i.text.replace(/[\uFE0E\u00A0]/g, '')).join(' ')
const ago = (min) => ({ lastAt: t0 - min * 60_000, ttlMs: HOUR })
const fill = (percent) => ({ tokens: percent * 4000, window: 400_000 })

test('cacheOf: last main-thread response, TTL from the last cache write', () => {
  const text = [
    usage('2026-12-09T09:00:00Z', { cache_creation: { ephemeral_5m_input_tokens: 10 } }),
    usage('2026-12-09T09:50:00Z', { cache_creation: { ephemeral_1h_input_tokens: 10 } }),
    usage('2026-12-09T09:58:00Z', { input_tokens: 1, cache_read_input_tokens: 5, output_tokens: 4 }),
    usage('2026-12-09T09:59:00Z', { input_tokens: 99 }, { isSidechain: true }),
  ].join('\n')
  assert.deepEqual(cacheOf(text), { lastAt: Date.parse('2026-12-09T09:58:00Z'), tokens: 10, ttlMs: HOUR })
})

test('cacheOf: 5-minute cache, no write seen defaults to 1h, nothing is null', () => {
  assert.equal(cacheOf(usage('2026-12-09T09:00:00Z', { cache_creation: { ephemeral_5m_input_tokens: 1 } })).ttlMs, 5 * 60_000)
  assert.equal(cacheOf(usage('2026-12-09T09:00:00Z', { cache_read_input_tokens: 1 })).ttlMs, HOUR)
  assert.equal(cacheOf('not json\n'), null)
})

test('cacheOf: a /compact after the last response drops fill and cache', () => {
  const at = Date.parse('2026-12-09T09:58:30Z')
  const text = usage('2026-12-09T09:58:00Z', { input_tokens: 1 }) + '\n' + line({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-09T09:58:30Z' })
  const compacted = cacheOf(text)
  assert.deepEqual(compacted, { compacted: true, compactedAt: at })
  assert.equal(contextFill({ usedTokens: 1, windowTokens: 2, capturedAt: at - 1 }, compacted), null)
  // Orca's report from after the compaction is the new context.
  assert.deepEqual(contextFill({ usedTokens: 1, windowTokens: 2, capturedAt: at + 1 }, compacted), { tokens: 1, window: 2 })
  assert.equal(plain(render({ title: 'a', context: null, cache: compacted }, t0)), '❄ Cache cold since ' + new Date(at).toTimeString().slice(0, 5))
  // A response after the /compact is the new context.
  assert.equal(cacheOf(text + '\n' + usage('2026-12-09T09:59:00Z', { input_tokens: 7 })).tokens, 7)
})

test('contextFill: the transcript wins when newer than the report, the window stays', () => {
  const report = { usedTokens: 100_000, windowTokens: 400_000, capturedAt: Date.parse('2026-12-09T09:50:00Z') }
  assert.deepEqual(contextFill(report, { lastAt: Date.parse('2026-12-09T09:58:00Z'), tokens: 200_000 }), { tokens: 200_000, window: 400_000 })
  assert.deepEqual(contextFill(report, { lastAt: Date.parse('2026-12-09T09:40:00Z'), tokens: 200_000 }), { tokens: 100_000, window: 400_000 })
  assert.equal(contextFill(null, { lastAt: 1, tokens: 5 }), null)
})

test('render: weather and countdown in two items, sizes in the tooltip', () => {
  assert.ok(Object.values(render(null, t0)).every(i => i.visible === false))
  const warm = render({ title: 'a', context: fill(37), cache: ago(10) }, t0)
  assert.equal(plain(warm), '☁ Cloudy 37% ◕ Cache 50m')
  assert.equal(warm.context.tooltip, '148k / 400k of context')
  assert.match(warm.cache.tooltip, /^Expires \d\d:\d\d$/)
  assert.deepEqual(Object.keys(warm), ['context', 'cache'])
  assert.ok(Object.values(warm).every(i => i.tone === 'accent'))
  assert.equal(plain(render({ title: 'a', context: fill(95), cache: ago(10) }, t0)), '↯ Compact soon 95% ◕ Cache 50m')
  assert.equal(plain(render({ title: 'a', cache: ago(30) }, t0)), '◑ Cache 30m')
  assert.equal(plain(render({ title: 'a', cache: ago(55) }, t0)), '◔ Cache 5m')
  const cold = render({ title: 'a', context: fill(10), cache: ago(120) }, t0)
  assert.match(plain(cold), /^☀ Clear 10% ❄ Cache cold since \d\d:\d\d$/)
  assert.match(cold.cache.tooltip, /^Expired \d\d:\d\d$/)
  assert.equal(plain(render({ title: 'a', cache: null }, t0)), '❄ Cache cold')
  assert.equal(render({ title: 'a', cache: null }, t0).cache.tooltip, 'No cached prompt')
  // Orca cuts status bar text at 64 characters.
  assert.ok(Object.values(render({ title: 'a', context: fill(95), cache: ago(120) }, t0)).every(i => !i.text || i.text.length <= 64))
})

test('render: where each forecast starts, and the last minute in seconds', () => {
  const at = (percent) => plain({ context: render({ context: fill(percent) }, t0).context })
  assert.deepEqual([24, 25, 49, 50, 74, 75, 89, 90, 100].map(at), ['☀ Clear 24%', '☁ Cloudy 25%', '☁ Cloudy 49%', '☂ Showers 50%', '☂ Showers 74%',
    '☇ Storm 75%', '☇ Storm 89%', '↯ Compact soon 90%', '↯ Compact soon 100%'])
  assert.equal(render({ context: { tokens: 500, window: 1_000_000 } }, t0).context.tooltip, '500 / 1M of context')
  assert.equal(plain(render({ cache: ago(59.5) }, t0)), '◔ Cache 30s')
  assert.match(plain(render({ cache: ago(60) }, t0)), /^❄ Cache cold since/)
})

test('chatsIn: exact workspace id first, else the same folder but not a named workspace in it', () => {
  const chats = [
    { title: 'ws', workspaceId: 'p1::/w' },
    { title: 'obs', workspaceId: 'p2::/o' },
    { title: 'bike', workspaceId: 'p2::/o::workspace:x' },
    { title: 'folder', workspaceId: 'folder:f1' },
    { title: 'win', workspaceId: 'p3::C:\\Users\\a\\repo' },
  ]
  const titles = (ws) => chatsIn(chats, ws).map((c) => c.title)
  assert.deepEqual(titles({ id: 'p2::/o::workspace:x', path: '/o' }), ['bike'])
  assert.deepEqual(titles({ id: 'p2::/o', path: '/o' }), ['obs'])
  assert.deepEqual(titles({ id: 'identity:wt2:local:z', path: '/w' }), ['ws'])
  assert.deepEqual(titles({ id: 'identity:wt2:local:x', path: '/o' }), ['obs'])
  assert.deepEqual(titles({ id: 'identity:wt2:local:y', path: 'C:\\Users\\a\\repo' }), ['win'])
  assert.deepEqual(titles({ id: 'p9::/w', path: '/w', hostId: 'local' }), ['ws'])
  assert.deepEqual(titles({ id: 'p9::/w', path: '/w', hostId: 'ssh:h' }), [])
  assert.deepEqual(titles({ id: 'folder:f1', path: undefined }), ['folder'])
  assert.deepEqual(titles({ id: 'folder:none', path: undefined }), [])
  assert.deepEqual(titles(undefined), [])
})

test('latestOf: the last response or compaction wins', () => {
  const used = { cache: { lastAt: 5 } }, compacted = { cache: { compacted: true, compactedAt: 6 } }, fresh = { cache: null }
  assert.equal(latestOf([fresh, used, compacted]), compacted)
  assert.equal(latestOf([compacted, { cache: { lastAt: 7 } }]).cache.lastAt, 7)
  assert.equal(latestOf([]), null)
})

test('sessionCache: finds the last response behind a line longer than the first read', () => {
  const home = mkdtempSync(join(tmpdir(), 'context-weather-'))
  mkdirSync(join(home, 'projects', '-p'), { recursive: true })
  const big = line({ type: 'data-flow-records', blob: 'x'.repeat(2 * 1024 * 1024) })
  writeFileSync(join(home, 'projects', '-p', 'big.jsonl'), usage('2026-12-09T09:58:00Z', { input_tokens: 5 }) + '\n' + big + '\n')
  assert.equal(sessionCache({ id: 'big', home })?.tokens, 5)
})

test('sessionCache: a transcript is read again only when its size or time changed', () => {
  const home = mkdtempSync(join(tmpdir(), 'cw-'))
  mkdirSync(join(home, 'projects/p'), { recursive: true })
  const file = join(home, 'projects/p/grow.jsonl')
  const line = tokens => JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:00Z', message: { usage: { input_tokens: tokens } } }) + '\n'
  const after = (text, time) => {
    writeFileSync(file, text)
    utimesSync(file, time, time)
    return sessionCache({ id: 'grow', home })?.tokens
  }
  assert.equal(after(line(5), 1000), 5)
  assert.equal(after(line(6), 1000), 5)
  assert.equal(after(line(6), 2000), 6)
  assert.equal(after(line(6) + line(7), 2000), 7)
})

test('dataDir: Orca\'s folder on each OS', () => {
  assert.equal(dataDir('darwin', {}, '/Users/a'), join('/Users/a', 'Library/Application Support/orca'))
  assert.equal(dataDir('win32', { APPDATA: join('C:', 'Users', 'a', 'AppData', 'Roaming') }, 'x'), join('C:', 'Users', 'a', 'AppData', 'Roaming', 'orca'))
  assert.equal(dataDir('win32', {}, 'x'), join('x', 'AppData', 'Roaming', 'orca'))
  assert.equal(dataDir('linux', {}, '/home/a'), join('/home/a/.config/orca'))
  assert.equal(dataDir('darwin', { ORCA_USER_DATA_PATH: '/elsewhere' }, '/Users/a'), '/elsewhere')
  assert.equal(dataDir('linux', { XDG_CONFIG_HOME: '/cfg' }, '/home/a'), join('/cfg/orca'))
})

test('findTranscript: under the account home, in any project folder', () => {
  const home = mkdtempSync(join(tmpdir(), 'context-weather-'))
  mkdirSync(join(home, 'projects', '-some-project'), { recursive: true })
  writeFileSync(join(home, 'projects', '-some-project', 'abc.jsonl'), '')
  assert.equal(findTranscript({ id: 'abc', home }), join(home, 'projects', '-some-project', 'abc.jsonl'))
  mkdirSync(join(home, '.claude/projects/-p'), { recursive: true })
  writeFileSync(join(home, '.claude/projects/-p/def.jsonl'), '')
  assert.equal(findTranscript({ id: 'def', home }), join(home, '.claude/projects/-p/def.jsonl'))
  assert.equal(findTranscript({ id: 'nope-' + Date.now(), home }), null)
})

test("openChats: open Claude tabs only, with the last report after the last /clear", async () => {
  const db = join(mkdtempSync(join(tmpdir(), 'context-weather-')), 'orca.db')
  const rec = (provider, title) => JSON.stringify({ provider, conversationName: title, accountHome: { path: '/h' }, location: { workspaceId: 'p::/w' } })
  const report = (used, at) => JSON.stringify({ body: { contextUsage: { used: { kind: 'report', usedTokens: used, windowTokens: 400000, capturedAt: at } } } })
  const estimate = JSON.stringify({ body: { contextUsage: { used: { kind: 'estimate', usage: {} } } } })
  const q = (s) => "'" + s.replaceAll("'", "''") + "'"
  const conn = new DatabaseSync(db)
  conn.exec(`
    create table agent_session_records (session_id text, adopted_native_id text, record_json text);
    create table agent_session_tabs (tab_id text, session_id text, position int);
    create table journal_chat_state (session_id text, epoch text);
    create table journal_items (session_id text, epoch text, ordinal int, sequence int, hidden int, context_window int, context_clear int, payload_json text);
    insert into agent_session_records values ('s1', 'n1', ${q(rec('claude', 'kept'))}), ('s2', 'n2', ${q(rec('codex', 'codex'))}),
      ('s3', 'n3', ${q(rec('claude', 'closed'))}), ('s4', 'n4', ${q(rec('claude', 'cleared'))}),
      ('s5', null, ${q(rec('claude', 'not started'))});
    insert into agent_session_tabs values ('t1', 's1', 0), ('t2', 's2', 1), ('t4', 's4', 2), ('t5', 's5', 3);
    insert into journal_chat_state values ('s1', 'e2'), ('s4', 'e1');
    insert into journal_items values
      ('s1', 'e1', 9, 9, 0, 1, 0, ${q(report(999, 9))}),
      ('s1', 'e2', 1, 1, 0, 1, 0, ${q(report(100, 1))}),
      ('s1', 'e2', 2, 2, 0, 1, 0, ${q(report(200, 2))}),
      ('s1', 'e2', 3, 3, 1, 1, 0, ${q(report(300, 3))}),
      ('s1', 'e2', 4, 4, 0, 1, 0, ${q(estimate)}),
      ('s1', 'e2', 5, 5, 0, 0, 0, ${q(report(400, 5))}),
      ('s1', 'e2', 6, 6, 1, 0, 1, '{}'),
      ('s4', 'e1', 1, 1, 0, 1, 0, ${q(report(500, 1))}),
      ('s4', 'e1', 2, 2, 0, 0, 1, '{}');`)
  conn.close()
  const chats = await openChats(db)
  assert.deepEqual(chats.map((c) => [c.title, c.id, c.report?.usedTokens ?? null]), [['kept', 'n1', 200], ['cleared', 'n4', null]])
  assert.deepEqual(chats[0].report, { usedTokens: 200, windowTokens: 400000, capturedAt: 2 })
  assert.equal(chats[0].workspaceId, 'p::/w')
})
