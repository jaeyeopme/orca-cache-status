import { openChats, sessionCache, chatsIn, contextFill, render } from './cache.mjs'

const EVERY_MS = 15_000

let timer = null

export default function activate(orca) {
  const tick = async () => {
    try {
      // Asked every tick: the worker starts without an event, so remembering the last one leaves the bar empty after a restart.
      const focusedId = (await orca.host.call('workspace.readContext'))?.workspaceId
      // Folder workspaces (`folder:…`) are not in workspace.list; they match by id alone.
      const { workspaces } = await orca.host.call('workspace.list')
      const chats = chatsIn(await openChats(), focusedId && { id: focusedId, path: workspaces.find(w => w.id === focusedId)?.path })
      const rows = chats.map(c => {
        const cache = sessionCache(c)
        return { title: c.title, context: contextFill(c.report, cache), cache }
      })
      const latest = rows.sort((a, b) => (b.cache?.lastAt ?? 0) - (a.cache?.lastAt ?? 0))[0] ?? null
      const items = render(latest, Date.now())
      await Promise.all(Object.entries(items).map(([id, item]) => orca.host.call('statusBar.update', { id, ...item })))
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
