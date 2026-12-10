import { openChats, sessionCache, chatsIn, contextFill, latestOf, render } from './cache.mjs'
import { remoteRows, remembered } from './remote.mjs'

const EVERY_MS = 5_000

let timer = null, ticks = 0

// Each line once, not on every tick.
const logged = new Set()
const log = text => {
  if (!logged.has(text)) console.error(text)
  logged.add(text)
}

export default function activate(orca) {
  const draw = items => Promise.all(Object.entries(items).map(([id, item]) => orca.host.call('statusBar.update', { id, ...item })))
  const tick = async () => {
    const mine = ++ticks
    // A tick that a newer one overtook draws nothing: asking a server takes longer than reading this machine.
    const show = async rows => mine === ticks && draw(render(latestOf(rows), Date.now()))
    try {
      // Asked every tick: the worker starts without an event, so remembering the last one leaves the bar empty after a restart.
      const focusedId = (await orca.host.call('workspace.readContext'))?.workspaceId
      // Folder workspaces (`folder:…`) are not in workspace.list; they match by id alone.
      const { workspaces } = await orca.host.call('workspace.list')
      const chats = chatsIn(await openChats(), focusedId && { ...workspaces.find(w => w.id === focusedId), id: focusedId })
      let rows = chats.map(c => {
        const cache = sessionCache(c)
        return { context: contextFill(c.report, cache), cache }
      })
      // shortcut: a workspace on a paired server looks like a local one with no chat, so every chat-less workspace asks the servers; skip when Orca says where a workspace lives.
      if (!rows.length && focusedId) {
        // Nothing to draw yet clears the bar: it still shows the chat of the workspace just left.
        await show(remembered(focusedId) ?? [])
        rows = await remoteRows(focusedId).catch(err => {
          // Orca's modules or its server list, never a reply, so no chat text gets into the log.
          log('Paired servers not asked: ' + err.message)
          return []
        })
      }
      await show(rows)
    } catch (err) {
      if (mine !== ticks) return
      const tooltip = String(err?.message ?? err)
      // Only logged, the next tick tries again: an unhandled rejection ends the worker.
      await draw({ context: { visible: false }, cache: { visible: true, text: '○ \u00A0Cache ?', tone: 'accent', tooltip } }).catch(e => log('Status bar not drawn: ' + e.message))
    }
  }
  orca.events.on('workspace.changed', tick)
  tick()
  timer = setInterval(tick, EVERY_MS)
}

export function deactivate() {
  clearInterval(timer)
}
