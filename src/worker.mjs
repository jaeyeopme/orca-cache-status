import { openChats, sessionCache, chatsIn, contextFill, render } from './cache.mjs'

const EVERY_MS = 15_000

let timer = null

export default function activate(orca) {
  let focusedId = null
  const tick = async () => {
    try {
      const { workspaces } = await orca.host.call('workspace.list')
      const chats = chatsIn(await openChats(), workspaces.find(w => w.id === focusedId))
      const rows = chats.map(c => {
        const cache = sessionCache(c)
        return { title: c.title, context: contextFill(c.report, cache), cache }
      })
      const latest = rows.sort((a, b) => (b.cache?.lastAt ?? 0) - (a.cache?.lastAt ?? 0))[0] ?? null
      const items = render(latest, Date.now())
      await Promise.all(Object.entries(items).map(([id, item]) => orca.host.call('statusBar.update', { id, ...item })))
    } catch (err) {
      const tooltip = String(err?.message ?? err)
      await orca.host.call('statusBar.update', { id: 'clock', visible: true, text: '⏲\uFE0E', tone: 'danger', tooltip })
      await orca.host.call('statusBar.update', { id: 'cache', visible: true, text: 'cache ?', tone: 'neutral', tooltip })
    }
  }
  orca.events.on('workspace.changed', ({ context }) => { focusedId = context?.workspaceId ?? null; tick() })
  timer = setInterval(tick, EVERY_MS)
}

export function deactivate() {
  clearInterval(timer)
}
