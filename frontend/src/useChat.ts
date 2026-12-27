import { useCallback, useRef, useState } from 'react'
import { ApiError, api, streamChat, type Cart, type ChatEvent, type DishPick, type Order, type Preview, type Usage } from './api'

export interface Step {
  id: string
  name: string
  args: Record<string, unknown>
  state: 'running' | 'ok' | 'failed'
  summary?: string
  errorCode?: string | null
}
export type Part = { type: 'text'; text: string } | { type: 'steps'; steps: Step[] }
export type Card =
  | { type: 'preview'; preview: Preview }
  | { type: 'second'; total: number; message: string }
  | { type: 'order'; order: Order }
export type Item =
  | { kind: 'user'; id: number; text: string }
  | { kind: 'status'; id: number; text: string }
  | { kind: 'reply'; id: number; parts: Part[]; card?: Card; dishes?: DishPick[]; busy: boolean; error?: string; retry?: string; usage?: Usage }
type Reply = Extract<Item, { kind: 'reply' }>

interface Handlers {
  onCart: (cart: Cart) => void
  onOrder: (order: Order) => void
  onReply: (text: string, conversationId?: string) => void
}

let nextId = 1

function apply(reply: Reply, event: ChatEvent): Reply {
  const parts = [...reply.parts]
  const last = parts.at(-1)
  switch (event.type) {
    case 'text':
      if (last?.type === 'text') parts[parts.length - 1] = { type: 'text', text: last.text + event.delta }
      else parts.push({ type: 'text', text: event.delta })
      return { ...reply, parts }
    case 'retract': return last?.type === 'text' ? { ...reply, parts: parts.slice(0, -1) } : reply
    case 'tool_call': {
      const step: Step = { id: event.id, name: event.name, args: event.args ?? {}, state: 'running' }
      if (last?.type === 'steps') parts[parts.length - 1] = { type: 'steps', steps: [...last.steps, step] }
      else parts.push({ type: 'steps', steps: [step] })
      return { ...reply, parts }
    }
    case 'tool_result':
      return {
        ...reply,
        dishes: event.dishes ?? reply.dishes, // the last search wins
        parts: parts.map((p) =>
          p.type !== 'steps'
            ? p
            : {
                ...p,
                steps: p.steps.map((s) =>
                  s.id === event.id
                    ? { ...s, state: event.ok ? 'ok' : 'failed', summary: event.summary, errorCode: event.error_code }
                    : s,
                ),
              },
        ),
      }
    case 'preview': return { ...reply, card: { type: 'preview', preview: event.preview } }
    case 'second_confirmation': return { ...reply, card: { type: 'second', total: event.total, message: event.message } }
    case 'order': return { ...reply, card: { type: 'order', order: event.order } }
    case 'done': return { ...reply, usage: event.usage }
    case 'error': return { ...reply, error: event.message }
    default: return reply
  }
}

export const replyText = (reply: Reply) =>
  reply.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n')

export function useChat(handlers: Handlers) {
  const [items, setItems] = useState<Item[]>([])
  const [busy, setBusy] = useState(false)
  // The reply whose confirm button still works. Anything that changes the order clears it.
  const [liveCard, setLiveCard] = useState<number | null>(null)
  const conversation = useRef<string | undefined>(undefined)
  const abort = useRef<AbortController | null>(null)
  const latest = useRef(handlers)
  latest.current = handlers

  const load = useCallback(async () => {
    const past = await api<{
      conversation_id: string | null
      messages: { role: string; text: string }[]
      waiting: ChatEvent | null
    }>('/api/chat/latest')
    if (!past.conversation_id) return
    conversation.current = past.conversation_id
    const shown = past.messages.map((m): Item =>
      m.role === 'user'
        ? { kind: 'user', id: nextId++, text: m.text }
        : { kind: 'reply', id: nextId++, parts: [{ type: 'text', text: m.text }], busy: false },
    )
    const newest = shown.at(-1)
    if (past.waiting && newest?.kind === 'reply') {
      shown[shown.length - 1] = apply(newest, past.waiting)
      setLiveCard(newest.id)
    }
    setItems(shown)
  }, [])

  const send = useCallback(async (text: string) => {
    const message = text.trim()
    if (!message || abort.current) return
    const controller = new AbortController()
    abort.current = controller
    const id = nextId++
    let current: Reply = { kind: 'reply', id, parts: [], busy: true }
    const commit = (next: Reply) => {
      current = next
      setItems((all) => all.map((item) => (item.id === id ? next : item)))
    }
    setBusy(true)
    setLiveCard(null)
    setItems((all) => [...all, { kind: 'user', id: nextId++, text: message }, current])
    try {
      await streamChat(
        { message, conversation_id: conversation.current },
        (event) => {
          if (event.type === 'conversation') conversation.current = event.id
          else if (event.type === 'cart') latest.current.onCart(event.cart)
          else {
            if (event.type === 'preview' || event.type === 'second_confirmation') setLiveCard(id)
            if (event.type === 'order') latest.current.onOrder(event.order)
            commit(apply(current, event))
          }
        },
        controller.signal,
      )
      if (!current.error && !current.parts.length && !current.card) {
        commit({ ...current, error: 'Genie did not reply. Please try again.', retry: message })
      }
      latest.current.onReply(replyText(current), conversation.current)
    } catch (err) {
      const stopped = controller.signal.aborted
      const reason = err instanceof ApiError ? err.message : 'The reply was cut off. Please try again.'
      commit({ ...current, error: stopped ? 'Stopped.' : reason, retry: stopped ? undefined : message })
    } finally {
      commit({ ...current, busy: false })
      abort.current = null
      setBusy(false)
    }
  }, [])

  return {
    items,
    busy,
    liveCard,
    load,
    send,
    stop: useCallback(() => abort.current?.abort(), []),
    postStatus: useCallback((text: string) => setItems((all) => [...all, { kind: 'status', id: nextId++, text }]), []),
    cartChanged: useCallback(() => setLiveCard(null), []),
    reset: useCallback(() => {
      abort.current?.abort()
      conversation.current = undefined
      setLiveCard(null)
      setItems([])
    }, []),
  }
}
