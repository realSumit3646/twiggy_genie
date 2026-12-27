import { useCallback, useEffect, useRef, useState } from 'react'
import { SESSION_EXPIRED, ApiError, api, type Cart, type Meta, type Order, type OrderHistory, type OrderStatus, type User } from './api'
import { AuthScreen } from './components/AuthScreen'
import { Chat } from './components/Chat'
import { ConnectDialog } from './components/ConnectDialog'
import { DietMark, Icon, Logo } from './components/Icon'
import { OrderPanel } from './components/OrderPanel'
import { ProfileDialog } from './components/ProfileDialog'
import { dietLabel, isFinished, statusLine, words } from './format'
import { useChat } from './useChat'
import { useGroup } from './useGroup'
import { allowSound, canSpeak, speak, stopSpeaking, type VoiceLang } from './voice'

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null)
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')

  const boot = useCallback(async () => {
    setFailure('')
    try {
      setMeta(await api<Meta>('/api/meta'))
      try {
        setUser(await api<User>('/api/me'))
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) throw err
        setUser(null)
      }
    } catch (err) {
      setFailure((err as Error).message)
    }
  }, [])
  useEffect(() => { void boot() }, [boot])
  useEffect(() => {
    const expired = () => { setUser(null); setNotice('You were logged out. Please log in again.') }
    window.addEventListener(SESSION_EXPIRED, expired)
    return () => window.removeEventListener(SESSION_EXPIRED, expired)
  }, [])

  if (failure) {
    return (
      <main className="grid h-dvh place-items-center p-6 text-center">
        <div><p role="alert" className="mb-4">{failure}</p><button type="button" className="btn-main" onClick={boot}>Try again</button></div>
      </main>
    )
  }
  if (!meta || user === undefined) return <main className="grid h-dvh place-items-center"><p className="pulse text-mute">Loading Twiggy…</p></main>
  if (!user) return <AuthScreen meta={meta} notice={notice} onSignedIn={(u) => { setNotice(''); setUser(u) }} />
  return <Home key={user.id} meta={meta} user={user} onUser={setUser} />
}

function Home({ meta, user, onUser }: { meta: Meta; user: User; onUser: (u: User | null) => void }) {
  const [cart, setCart] = useState<Cart | null>(null)
  const [history, setHistory] = useState<OrderHistory | null>(null)
  const [active, setActive] = useState<Order | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingChat, setLoadingChat] = useState(true)
  const [tab, setTab] = useState<'chat' | 'cart'>('chat')
  const [dialog, setDialog] = useState<'profile' | 'connect' | null>(null)
  const [lang, setLang] = useState<VoiceLang>('en-IN')
  // Speaking to Genie turns its voice on, unless the user has switched it off.
  const [aloud, setAloud] = useState<boolean | null>(null)
  const byVoice = useRef(false)
  const listenAgain = useRef(() => {})
  const lastStatus = useRef<Record<string, OrderStatus>>({})

  const loadOrders = useCallback(async () => {
    const h = await api<OrderHistory>('/api/orders')
    setHistory(h)
    setActive((now) => h.orders.find((o) => o.id === now?.id) ?? h.orders.find((o) => !isFinished(o.status)) ?? null)
  }, [])
  const refresh = useCallback(async () => {
    try {
      const [c] = await Promise.all([api<Cart>('/api/cart'), loadOrders()])
      setCart(c)
      setProblem('')
    } catch (err) {
      setProblem((err as Error).message)
    }
  }, [loadOrders])

  const chat = useChat({
    onCart: setCart,
    onOrder: (order) => {
      lastStatus.current[order.id] = order.status
      setActive(order)
      void refresh()
    },
    onReply: async (text, conversationId) => {
      if (!aloud) return
      const heard = await speak(text, lang, conversationId)
      // Hands-free: after a spoken question or preview, listen for the answer.
      if (heard && byVoice.current && /\?|\byes\b|haan|हाँ|हां/i.test(text)) listenAgain.current()
    },
  })
  const { load, postStatus, cartChanged } = chat
  const sharing = useGroup({
    paused: busy || chat.busy,
    onCart: setCart,
    onNews: (lines) => { cartChanged(); lines.forEach(postStatus) },
  })

  useEffect(() => {
    void refresh()
    load().catch(() => undefined).finally(() => setLoadingChat(false))
    return stopSpeaking
  }, [refresh, load])

  // Live tracking. The server sends one event per status change; EventSource reconnects by itself.
  const trackId = active && !isFinished(active.status) ? active.id : null
  useEffect(() => {
    if (!trackId) return
    const source = new EventSource(`/api/orders/${encodeURIComponent(trackId)}/events`)
    source.onmessage = (e) => {
      const order = JSON.parse(e.data) as Order
      if (!order.status) return
      const before = lastStatus.current[order.id]
      lastStatus.current[order.id] = order.status
      setActive((now) => (now?.id === order.id ? order : now))
      if (before && before !== order.status) postStatus(statusLine(order.status, order.restaurant_name))
      if (isFinished(order.status)) {
        source.close()
        void loadOrders().catch(() => undefined)
      }
    }
    return () => source.close()
  }, [trackId, postStatus, loadOrders])

  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem('')
    try { await work() } catch (err) { setProblem((err as Error).message) }
    setBusy(false)
  }
  const ask = (message: string) => { setTab('chat'); void chat.send(message) }
  const count = cart?.item_count ?? 0

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2 sm:px-5">
        <Logo />
        <span className="text-lg font-bold max-sm:sr-only">Twiggy Genie</span>
        <button type="button" onClick={() => setDialog('profile')} className="mr-auto ml-1 flex min-h-10 min-w-0 items-center gap-2 rounded-lg px-2 text-left text-[15px] hover:bg-sunk sm:ml-4" aria-label="Edit your profile">
          <DietMark diet={user.diet} />
          <span className="truncate">
            {dietLabel[user.diet]}<span className="max-sm:hidden"> in {user.city}</span>
            {user.allergens.length > 0 && <span className="text-chilli max-sm:hidden">, no {user.allergens.map(words).join(', ')}</span>}
          </span>
          <Icon name="edit" size={16} className="text-mute" />
        </button>
        {canSpeak && (
          <button type="button" className="btn-icon" aria-pressed={Boolean(aloud)} onClick={() => { if (aloud) stopSpeaking(); else allowSound(); setAloud(!aloud) }} aria-label="Read replies aloud" title={aloud ? 'Reading replies aloud' : 'Read replies aloud'}>
            <Icon name={aloud ? 'sound' : 'mute'} className={aloud ? 'text-leaf' : ''} />
          </button>
        )}
        <button type="button" className="btn-icon sm:w-auto sm:gap-2 sm:px-3 sm:font-semibold" onClick={() => setDialog('connect')} aria-label="Connect your assistant"><Icon name="plug" /><span className="max-lg:hidden">Connect your assistant</span></button>
        <button type="button" className="btn-icon sm:w-auto sm:gap-2 sm:px-3 sm:font-semibold" onClick={() => { stopSpeaking(); chat.reset(); setTab('chat') }} aria-label="New chat"><Icon name="chat" /><span className="max-lg:hidden">New chat</span></button>
        <button type="button" className="btn-icon" aria-label="Log out" title="Log out" onClick={() => act(async () => { chat.stop(); await api('/api/auth/logout', 'POST'); onUser(null) })}><Icon name="exit" /></button>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className={`min-w-0 flex-1 ${tab === 'chat' ? '' : 'max-lg:hidden'}`}>
          <Chat
            chat={chat} user={user} usual={history?.usual ?? null} loading={loadingChat} lang={lang} onLang={setLang}
            onVoice={(spoken) => { byVoice.current = spoken; if (spoken) setAloud((now) => now ?? true) }} listenAgain={listenAgain}
          />
        </main>
        <aside aria-label="Cart and orders" className={`w-full overflow-y-auto bg-sunk lg:w-[23.5rem] lg:shrink-0 lg:border-l lg:border-line ${tab === 'cart' ? '' : 'max-lg:hidden'}`}>
          <OrderPanel
            cart={cart} history={history} active={active} busy={busy} chatBusy={chat.busy} problem={problem}
            group={sharing.group}
            onShare={() => act(sharing.open)}
            onStopSharing={() => act(sharing.close)}
            onQuantity={(id, quantity) => act(async () => {
              setCart(await api<Cart>(`/api/cart/items/${id}`, 'PUT', { quantity }))
              cartChanged()
              if (sharing.group?.active) await sharing.refresh()
            })}
            onReview={() => ask('Show me the order preview')}
            onUsual={() => ask(`Order my usual from ${history?.usual?.restaurant_name}`)}
            onCancel={(o) => act(async () => { const done = await api<Order>(`/api/orders/${o.id}/cancel`, 'POST'); lastStatus.current[o.id] = done.status; setActive(done); postStatus(statusLine(done.status, done.restaurant_name)); await loadOrders() })}
          />
        </aside>
      </div>

      <nav aria-label="Sections" className="grid grid-cols-2 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] lg:hidden">
        {(['chat', 'cart'] as const).map((t) => (
          <button key={t} type="button" aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)} className={`flex min-h-13 items-center justify-center gap-2 font-semibold ${tab === t ? 'text-leaf' : 'text-mute'}`}>
            <Icon name={t === 'chat' ? 'chat' : 'bag'} />{t === 'chat' ? 'Chat' : 'Cart and orders'}
            {t === 'cart' && count > 0 && <span className="num min-w-6 rounded-full bg-haldi px-1.5 text-center text-sm text-on-haldi">{count}</span>}
          </button>
        ))}
      </nav>

      {dialog === 'profile' && <ProfileDialog user={user} meta={meta} onClose={() => setDialog(null)} onSaved={(u) => { onUser(u); setDialog(null); cartChanged(); void refresh() }} />}
      {dialog === 'connect' && <ConnectDialog meta={meta} onClose={() => setDialog(null)} />}
    </div>
  )
}
