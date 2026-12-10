import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rowOf, stampOf } from './remote.mjs'

const page = (used, items = []) => ({ items, latestTurn: { itemId: 't1', turn: { contextUsage: { used, window: { tokens: 400_000 } } } } })

test('rowOf: report, mid-turn estimate, compaction, nothing yet', () => {
  assert.deepEqual(rowOf(page({ kind: 'report', usedTokens: 82_000, windowTokens: 400_000, capturedAt: 1000 })),
    { context: { tokens: 82_000, window: 400_000 }, cache: { lastAt: 1000, ttlMs: 3600_000 } })
  const usage = { inputTokens: 10, cacheCreationInputTokens: 20, cacheReadInputTokens: 30_000, outputTokens: 40 }
  assert.deepEqual(rowOf(page({ kind: 'estimate', usage, capturedAt: 2000 })).context, { tokens: 30_070, window: 400_000 })
  const status = { observedAt: 3000, body: { presentation: 'compaction' }, turnScope: { kind: 'turn', turnItemId: 't1' } }
  assert.deepEqual(rowOf(page({ kind: 'unknown' }, [status])), { context: null, cache: { compacted: true, compactedAt: 3000 } })
  // A compaction in an earlier turn is over.
  assert.equal(rowOf(page({ kind: 'report', usedTokens: 1, windowTokens: 2, capturedAt: 5 }, [{ ...status, turnScope: { turnItemId: 't0' } }])).cache.lastAt, 5)
  assert.deepEqual(rowOf(page({ kind: 'unknown' })), { context: null, cache: null })
  assert.equal(rowOf({ items: [] }), null)
})

test('stampOf: same for unchanged idle chats, new on an update, none mid-turn', () => {
  const idle = { orcaSessionId: 'a', state: 'done', updatedAt: 1 }
  assert.equal(stampOf([idle]), stampOf([{ ...idle }]))
  assert.notEqual(stampOf([idle]), stampOf([{ ...idle, updatedAt: 2 }]))
  assert.equal(stampOf([idle, { orcaSessionId: 'b', state: 'working', updatedAt: 1 }]), null)
})
