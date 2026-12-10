import assert from 'node:assert/strict'
import { test } from 'node:test'
import activate, { deactivate } from './worker.mjs'

test('an overtaken tick draws nothing, whether it ends well or fails', async t => {
  t.after(deactivate)
  const asked = [], drawn = []
  let tick
  activate({
    events: { on: (_, f) => (tick = f) },
    host: { call: async (method, item) =>
      method === 'workspace.readContext' ? new Promise((resolve, reject) => asked.push({ resolve, reject }))
      : method === 'workspace.list' ? { workspaces: [] }
      : drawn.push(item) },
  })
  // asked[0] is activate's own tick, left unanswered.
  const well = tick(), fails = tick(), newest = tick()
  asked[3].resolve({})
  await newest
  const before = drawn.length
  assert.ok(before > 0)
  asked[1].resolve({})
  asked[2].reject(new Error('late'))
  await Promise.all([well, fails])
  assert.equal(drawn.length, before)
})
