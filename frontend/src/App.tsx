import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { SESSION_EXPIRED, api, type Cart, type Meta, type Order, type OrderHistory, type OrderStatus, type User } from './api'
import { AuthScreen } from './components/AuthScreen'
import { Backdrop } from './components/Backdrop'
import { Genie } from './components/Genie'
import { DietMark, Icon, Logo } from './components/Icon'
import { sceneFor, sceneNow, scenesFor, type Scene } from './food'
import { dietLabel, isFinished, statusLine, words } from './format'
import { useChat, type Item } from './useChat'
import { useGroup } from './useGroup'
import { allowSound, canSpeak, speak, stopSpeaking, type VoiceLang } from './voice'

// The login page does not wait for these. They are fetched as soon as it is on the screen.
const parts = {
  chat: () => import('./components/Chat'), talk: () => import('./components/TalkStage'), panel: () => import('./components/OrderPanel'),
  profile: () => import('./components/ProfileDialog'), connect: () => import('./components/ConnectDialog'),
}
const Chat = lazy(async () => ({ default: (await parts.chat()).Chat }))
const TalkStage = lazy(async () => ({ default: (await parts.talk()).TalkStage }))
const OrderPanel = lazy(async () => ({ default: (await parts.panel()).OrderPanel }))
const ProfileDialog = lazy(async () => ({ default: (await parts.profile()).ProfileDialog }))
const ConnectDialog = lazy(async () => ({ default: (await parts.connect()).ConnectDialog }))

function Trouble({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="grid h-dvh place-items-center p-6 text-center">
      <Backdrop scene="spice" />
      <div className="paper max-w-sm px-8 py-9">
        <h1 className="font-display text-2xl">The kitchen did not answer</h1>
        <p role="alert" className="mt-2 mb-5">{message}</p>
        <button type="button" className="btn-main" onClick={onRetry}>Try again</button>
      </div>
    </main>
  )
}

/** A part of the page that fails to load or draw shows a way back, never an empty screen. */
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <Trouble message="Part of the page did not load. Your cart and orders are safe." onRetry={() => window.location.reload()} />
  }
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null)
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')

  const boot = useCallback(async () => {
    setFailure('')
    try {
      const [info, session] = await Promise.all([api<Meta>('/api/meta'), api<{ user: User | null }>('/api/session')])
      setMeta(info)
      setUser(session.user)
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

  useEffect(() => {
    if (user === undefined) return
    const timer = setTimeout(() => { for (const load of Object.values(parts)) load().catch(() => undefined) }, user ? 0 : 2500)
    return () => clearTimeout(timer)
  }, [user])

  if (failure) return <Trouble message={failure} onRetry={boot} />
  if (!meta || user === undefined) {
    return (
      <main className="grid h-dvh place-items-center">
        <Backdrop scene="spice" />
        <p className="pulse font-display text-2xl">Warming up the kitchen…</p>
      </main>
    )
  }
  if (!user) return <AuthScreen meta={meta} notice={notice} onSignedIn={(u) => { setNotice(''); setUser(u) }} />
  return (
    <Safe>
      <Suspense fallback={<main className="grid h-dvh place-items-center"><Backdrop scene={sceneNow()} /><p className="pulse font-display text-2xl">Laying the table…</p></main>}>
        <Home key={user.id} meta={meta} user={user} onUser={setUser} />
      </Suspense>
    </Safe>
  )
}

const dishOf = ({ card, dishes }: Extract<Item, { kind: 'reply' }>) =>
  card?.type === 'preview' ? card.preview.items[0].name : card?.type === 'order' ? card.order.items[0].name : dishes?.[0]?.name

/** The photo behind the page follows the food being talked about. When there is none, it wanders through the kitchens. */
function useScene(items: Item[], cart: Cart | null, diet: string): Scene {
  const [turn, setTurn] = useState(0)
  const topic = useMemo(() => {
    // Only what the user says and real dishes count: a restaurant called Sweet Corner may well sell paneer.
    for (const item of items.slice(-6).reverse()) {
      const food = item.kind === 'user' ? item.text : item.kind === 'reply' && !item.busy ? dishOf(item) : undefined
      const found = food && sceneFor(food)
      if (found) return found
    }
    return cart?.items[0] ? sceneFor(cart.items[0].name) : null
  }, [items, cart])
  useEffect(() => {
    if (topic || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') setTurn((n) => n + 1) }, 14_000)
    return () => clearInterval(timer)
  }, [topic])
  const scenes = scenesFor(diet)
  return topic && scenes.includes(topic) ? topic : scenes[(scenes.indexOf(sceneNow()) + turn) % scenes.length]
}

function Home({ meta, user, onUser }: { meta: Meta; user: User; onUser: (u: User | null) => void }) {
  const [cart, setCart] = useState<Cart | null>(null)
  const [history, setHistory] = useState<OrderHistory | null>(null)
  const [active, setActive] = useState<Order | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingChat, setLoadingChat] = useState(true)
  const [tab, setTab] = useState<'talk' | 'chat' | 'cart'>('chat')
  // On a wide screen the cart is always in view, so this side keeps showing the last way of talking to Genie.
  const [mode, setMode] = useState<'talk' | 'chat'>('chat')
  const go = (next: 'talk' | 'chat' | 'cart') => { setTab(next); if (next !== 'cart') setMode(next) }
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
  const ask = (message: string) => { go(mode); void chat.send(message) }
  const count = cart?.item_count ?? 0
  const scene = useScene(chat.items, cart, user.diet)
  const voice = {
    lang, onLang: setLang, listenAgain,
    onVoice: (spoken: boolean) => { byVoice.current = spoken; if (spoken) setAloud((now) => now ?? true) },
  }

  return (
    <div className="flex h-dvh flex-col">
      <Backdrop scene={scene} />
      <header className="glass flex items-center gap-1 border-b border-line px-3 py-2 sm:gap-2 sm:px-5">
        <Logo />
        <span className="font-display text-xl max-sm:sr-only">Twiggy</span>
        <div role="group" aria-label="How to talk to Genie" className="ml-3 flex rounded-full border border-line p-1 max-lg:hidden">
          {(['talk', 'chat'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => go(m)} className={`flex min-h-9 items-center gap-2 rounded-full px-4 font-semibold transition-colors ${mode === m ? 'bg-haldi text-on-haldi' : 'text-mute hover:text-ink'}`}>
              {m === 'talk' ? <Genie face mood="idle" size={26} className="-my-1 -ml-1" /> : <Icon name="chat" size={18} />}{m === 'talk' ? 'Talk to Genie' : 'Chat'}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setDialog('profile')} className="mr-auto flex min-h-11 min-w-0 items-center gap-2 rounded-full px-3 text-left text-[15px] hover:bg-sunk" aria-label="Edit your profile">
          <DietMark diet={user.diet} />
          <span className="truncate">
            {dietLabel[user.diet]}<span className="max-sm:hidden"> in {user.city}</span>
            {user.allergens.length > 0 && <span className="text-chilli max-sm:hidden">, no {user.allergens.map(words).join(', ')}</span>}
          </span>
          <Icon name="edit" size={16} className="text-mute" />
        </button>
        {canSpeak && (
          <button type="button" className="btn-icon" aria-pressed={Boolean(aloud)} onClick={() => { if (aloud) stopSpeaking(); else allowSound(); setAloud(!aloud) }} aria-label="Read replies aloud" title={aloud ? 'Reading replies aloud' : 'Read replies aloud'}>
            <Icon name={aloud ? 'sound' : 'mute'} className={aloud ? 'text-brass' : ''} />
          </button>
        )}
        <button type="button" className="btn-icon xl:w-auto xl:gap-2 xl:px-4 xl:font-semibold" onClick={() => setDialog('connect')} aria-label="Connect your assistant" title="Connect your assistant"><Icon name="plug" /><span className="max-xl:hidden">Connect your assistant</span></button>
        <button type="button" className="btn-icon xl:w-auto xl:gap-2 xl:px-4 xl:font-semibold" onClick={() => { stopSpeaking(); chat.reset(); go(mode) }} aria-label="New chat" title="New chat"><Icon name="repeat" /><span className="max-xl:hidden">New chat</span></button>
        <button type="button" className="btn-icon" aria-label="Log out" title="Log out" onClick={() => act(async () => { chat.stop(); await api('/api/auth/logout', 'POST'); onUser(null) })}><Icon name="exit" /></button>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className={`min-w-0 flex-1 ${tab === 'cart' ? 'max-lg:hidden' : ''}`}>
          {mode === 'talk'
            ? <TalkStage chat={chat} user={user} cart={cart} {...voice} onChat={() => go('chat')} />
            : <Chat chat={chat} user={user} usual={history?.usual ?? null} loading={loadingChat} {...voice} cart={cart} onCart={(c) => { setCart(c); if (sharing.group?.active) void sharing.refresh() }} />}
        </main>
        <aside aria-label="Cart and orders" className={`glass w-full overflow-y-auto lg:w-[23.5rem] lg:shrink-0 lg:border-l lg:border-line ${tab === 'cart' ? '' : 'max-lg:hidden'}`}>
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

      <nav aria-label="Sections" className="glass grid grid-cols-3 border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden">
        {([['talk', 'Talk', 'mic'], ['chat', 'Chat', 'chat'], ['cart', 'Cart', 'bag']] as const).map(([t, label, icon]) => (
          <button key={t} type="button" aria-current={tab === t ? 'page' : undefined} onClick={() => go(t)} className={`relative flex min-h-14 items-center justify-center gap-2 font-semibold ${tab === t ? 'text-haldi' : 'text-mute'}`}>
            {tab === t && <span className="absolute top-0 h-0.5 w-12 bg-haldi" />}
            <Icon name={icon} />{label}
            {t === 'cart' && count > 0 && <span className="num min-w-6 rounded-full bg-haldi px-1.5 text-center text-sm text-on-haldi">{count}</span>}
          </button>
        ))}
      </nav>

      <Suspense>
      {dialog === 'profile' && <ProfileDialog user={user} meta={meta} onClose={() => setDialog(null)} onSaved={(u) => { onUser(u); setDialog(null); cartChanged(); void refresh() }} />}
      {dialog === 'connect' && <ConnectDialog meta={meta} onClose={() => setDialog(null)} />}
      </Suspense>
    </div>
  )
}
