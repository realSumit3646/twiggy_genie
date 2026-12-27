import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Cart, type HostGroup } from './api'

const KEY = 'twiggy:group-link'
const POLL_MS = 4000

// The server keeps only a hash of the link, so this browser remembers the address for the host after a reload.
function remember(group: HostGroup) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ id: group.link_id, expires: group.expires_at, url: group.url }))
  } catch {
    // Storage is blocked. The link still works, it just cannot be shown again after a reload.
  }
}
function recall(group: HostGroup): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { id: string; expires: string; url: string } | null
    return saved?.id === group.link_id && saved?.expires === group.expires_at ? saved.url : null
  } catch {
    return null
  }
}

/** One line for each dish friends added since the last look. */
function additions(before: HostGroup, after: HostGroup): string[] {
  return after.items.flatMap((line) =>
    line.added_by.flatMap(({ name, quantity }) => {
      const old = before.items.find((l) => l.dish_id === line.dish_id)?.added_by.find((s) => s.name === name)
      const more = quantity - (old?.quantity ?? 0)
      return more > 0 ? [`${name} added ${more} × ${line.name}.`] : []
    }),
  )
}

interface Options { paused: boolean; onCart: (cart: Cart) => void; onNews: (lines: string[]) => void }

/** The host's side of a group order. While a link is open, the cart refreshes by itself. */
export function useGroup(options: Options) {
  const [group, setGroup] = useState<HostGroup | null>(null)
  const latest = useRef({ ...options, group })
  latest.current = { ...options, group }

  const show = useCallback((next: HostGroup) => {
    const { group: before, onCart, onNews } = latest.current
    if (next.url) remember(next)
    setGroup({ ...next, url: next.url ?? (next.active ? recall(next) : null) })
    onCart(next.cart)
    const news = before?.active && next.active ? additions(before, next) : []
    if (news.length) onNews(news)
  }, [])
  const refresh = useCallback(async () => show(await api<HostGroup>('/api/group')), [show])
  const active = group?.active ?? false

  useEffect(() => { refresh().catch(() => undefined) }, [refresh])
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      if (!latest.current.paused && document.visibilityState === 'visible') refresh().catch(() => undefined)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [active, refresh])

  return {
    group,
    refresh,
    open: useCallback(async () => show(await api<HostGroup>('/api/group', 'POST')), [show]),
    close: useCallback(async () => { await api('/api/group', 'DELETE'); await refresh() }, [refresh]),
  }
}
