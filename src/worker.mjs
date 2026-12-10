import { openChats, sessionCache, chatsIn, contextFill, render } from './cache.mjs'
import { remoteRows, remembered } from './remote.mjs'

const EVERY_MS = 5_000

let timer = null, ticks = 0

export default function activate(orca) {
  const tick = async () => {
    const mine = ++ticks
    // A tick that a newer one overtook draws nothing: asking a server takes longer than reading this machine.
    const show = rows => {
      if (mine !== ticks) return
      const latest = [...rows].sort((a, b) => (b.cache?.lastAt ?? 0) - (a.cache?.lastAt ?? 0))[0] ?? null
      return Promise.all(Object.entries(render(latest, Date.now())).map(([id, item]) => orca.host.call('statusBar.update', { id, ...item })))
    }
    try {
      // Asked every tick: the worker starts without an event, so remembering the last one leaves the bar empty after a restart.
      const focusedId = (await orca.host.call('workspace.readContext'))?.workspaceId
      // Folder workspaces (`folder:…`) are not in workspace.list; they match by id alone.
      const { workspaces } = await orca.host.call('workspace.list')
      const chats = chatsIn(await openChats(), focusedId && { id: focusedId, path: workspaces.find(w => w.id === focusedId)?.path })
      let rows = chats.map(c => {
        const cache = sessionCache(c)
        return { title: c.title, context: contextFill(c.report, cache), cache }
      })
      // shortcut: a workspace on a paired server looks like a local one with no chat, so every chat-less workspace asks the servers; skip when Orca says where a workspace lives.
      if (!rows.length && focusedId) {
        const before = remembered(focusedId)
        if (before) await show(before)
        rows = await remoteRows(focusedId).catch(() => [])
      }
      await show(rows)
    } catch (err) {
      const tooltip = String(err?.message ?? err)
      await orca.host.call('statusBar.update', { id: 'cache', visible: true, text: '○ \u00A0Cache ?', tooltip })
    }
  }
  orca.events.on('workspace.changed', tick)
  tick()
  timer = setInterval(tick, EVERY_MS)
}

export function deactivate() {
  clearInterval(timer)
}
