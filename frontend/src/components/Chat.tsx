import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, type Cart, type OrderHistory, type User } from '../api'
import type { Item, useChat } from '../useChat'
import { allowSound, canListen, stopSpeaking, useListen, type VoiceLang } from '../voice'
import { OrderCard, PreviewCard, SecondCard } from './Cards'
import { DishRow, type AddDish } from './DishCards'
import { Genie } from './Genie'
import { HomeMenu } from './HomeMenu'
import { Icon } from './Icon'
import { Markdown } from './Markdown'
import { Steps } from './Steps'
import { Frame } from './Ticket'

type ChatApi = ReturnType<typeof useChat>

/** A bowl with steam rising from it, for everything that takes a moment. */
function Cooking({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-3 text-[17px]">
      <svg aria-hidden="true" width="40" height="40" viewBox="0 0 40 40" fill="none" strokeWidth="2" strokeLinecap="round" className="shrink-0">
        {[13, 20, 27].map((x, i) => <path key={x} d={`M${x} 17c-3-3 3-5 0-9`} className="steam stroke-brass" style={{ animationDelay: `${i * 0.5}s`, transformBox: 'fill-box', transformOrigin: 'center' }} />)}
        <path d="M5 21h30c0 8-5 13-11 14h-8C10 34 5 29 5 21Z" className="fill-wine" />
        <path d="M4 21h32" strokeWidth="3" className="stroke-haldi" />
      </svg>
      {children}
    </p>
  )
}

/** Genie's words on a cream card. The width is fixed, so nothing moves sideways while the text streams in. */
function Speech({ children }: { children: ReactNode }) {
  return (
    <div className="relative max-w-[38rem]">
      <span aria-hidden="true" className="paper absolute top-5 -left-2 h-4 w-3" style={{ clipPath: 'polygon(100% 0, 0 50%, 100% 100%)' }} />
      <div className="paper px-5 py-4 sm:px-6">{children}</div>
    </div>
  )
}

interface ReplyProps { item: Extract<Item, { kind: 'reply' }>; chat: ChatApi; newest: boolean; cart?: Cart | null; onAdd: AddDish; onEdit: () => void }

function Reply({ item, chat, newest, cart, onAdd, onEdit }: ReplyProps) {
  const actions = { live: chat.liveCard === item.id, busy: chat.busy, onConfirm: () => chat.send('yes'), onChange: onEdit }
  const waiting = item.busy && !item.card && item.parts.at(-1)?.type !== 'text'
  const working = item.parts.some((p) => p.type === 'steps' && p.steps.some((step) => step.state === 'running'))
  const ordered = item.card?.type === 'order' && item.card.order.status !== 'CANCELLED'
  return (
    <div className="flex gap-2.5 sm:gap-4">
      <div className="flex w-9 shrink-0 justify-center self-start pt-2 sm:w-10">
        <Genie face size={newest ? 40 : 28} mood={item.busy ? 'thinking' : newest && ordered ? 'happy' : 'idle'} className={newest ? 'shrink-0' : 'opacity-75'} />
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        {item.parts.map((p, i) => (p.type === 'text' ? <Speech key={i}><Markdown text={p.text} /></Speech> : <Steps key={i} steps={p.steps} />))}
        {waiting && <Speech><Cooking>{item.parts.length && !working ? 'Plating it up…' : 'Asking the kitchen…'}</Cooking></Speech>}
        {item.card && (
          <div className="max-sm:-ml-11.5">
            {item.card.type === 'preview' && <PreviewCard preview={item.card.preview} {...actions} />}
            {item.card.type === 'second' && <SecondCard total={item.card.total} message={item.card.message} {...actions} />}
            {item.card.type === 'order' && <OrderCard order={item.card.order} />}
          </div>
        )}
        {item.error && (
          <div role="alert" className="paper flex max-w-[38rem] flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 text-chilli">
            <span className="flex min-w-0 flex-1 basis-48 gap-2.5"><Icon name="shield" className="mt-0.5" />{item.error}</span>
            {item.retry && <button type="button" className="btn-quiet" disabled={chat.busy} onClick={() => chat.send(item.retry!)}><Icon name="repeat" size={17} />Try again</button>}
          </div>
        )}
        {/* Once the bill is there, other dishes would only push its button away. */}
        {!item.busy && !item.card && item.dishes && item.dishes.length > 0 && (
          <div className="rise max-sm:-ml-11.5"><DishRow title="From the kitchens near you" dishes={item.dishes} cart={cart} disabled={chat.busy} onAdd={onAdd} /></div>
        )}
        {item.usage && (
          <p className="num w-fit rounded-full bg-panel/85 px-3 py-0.5 text-sm text-mute" title={`${item.usage.model}: ${item.usage.input_tokens} tokens in, ${item.usage.output_tokens} out`}>
            {item.usage.tool_calls} tool {item.usage.tool_calls === 1 ? 'call' : 'calls'}, {(item.usage.latency_ms / 1000).toFixed(1)} s
          </p>
        )}
      </div>
    </div>
  )
}

interface Props {
  chat: ChatApi; user: User; usual: OrderHistory['usual']; loading: boolean; lang: VoiceLang; onLang: (l: VoiceLang) => void
  onVoice: (spoken: boolean) => void // whether the message being sent came from the microphone
  listenAgain: { current: () => void }
  cart?: Cart | null // lets the dish cards say what is already in the cart
  onCart?: (cart: Cart) => void // the cart after a dish card was added to it
}

export function Chat({ chat, user, usual, loading, lang, onLang, onVoice, listenAgain, cart, onCart }: Props) {
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const last = useRef({ top: 0, height: 0 })
  const empty = chat.items.length === 0
  const talking = useRef(false) // the home screen is read from the top
  talking.current = !empty
  const send = (message: string, spoken = false) => { if (chat.busy || !message.trim()) return; stopSpeaking(); onVoice(spoken); follow.current = true; setText(''); void chat.send(message) }
  const voice = useListen(lang, setText, (heard) => send(heard, true))
  listenAgain.current = () => { if (!voice.listening && !chat.busy && !input.current?.value) voice.toggle(true) }

  const add: AddDish = async (dish, replace = false) => {
    const next = await api<Cart>('/api/cart/items', 'POST', { dish_id: dish.dish_id, quantity: 1, replace_cart: replace })
    chat.cartChanged()
    onCart?.(next)
  }

  // Keep the newest message in view as content or the window changes size, unless the user scrolled up to read.
  useEffect(() => {
    const el = scroller.current
    if (!el || !content.current) return
    const observer = new ResizeObserver(() => { if (talking.current && follow.current) el.scrollTop = el.scrollHeight })
    observer.observe(content.current)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { if (empty) scroller.current?.scrollTo(0, 0) }, [empty])
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [text])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scroller} className="min-h-0 flex-1 overflow-y-auto [mask-image:linear-gradient(transparent,black_1rem,black_calc(100%-1.250rem),transparent)]"
        onScroll={(e) => {
          const el = e.currentTarget
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) follow.current = true
          else if (el.scrollTop < last.current.top && el.scrollHeight === last.current.height) follow.current = false
          last.current = { top: el.scrollTop, height: el.scrollHeight }
        }}
      >
        <div ref={content} className={`mx-auto flex min-h-full flex-col px-4 py-6 sm:px-6 ${empty ? 'max-w-5xl' : 'max-w-3xl'}`}>
          {loading ? <div className="m-auto"><Cooking>Setting your table…</Cooking></div> : empty ? (
            <div className="my-auto"><HomeMenu user={user} usual={usual} cart={cart} disabled={chat.busy} onSend={send} onAdd={add} /></div>
          ) : (
            <div role="log" aria-label="Chat with Genie" className="mt-auto space-y-6">
              {chat.items.map((item, i) =>
                item.kind === 'user' ? (
                  <div key={item.id} className="rise flex justify-end pl-12"><p className="min-w-0 rounded-lg bg-wine px-5 py-2.5 text-[17px] leading-relaxed break-words whitespace-pre-wrap text-on-wine" style={{ clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%)' }}>{item.text}</p></div>
                ) : item.kind === 'status' ? (
                  <p key={item.id} className="rise flex items-center gap-3 text-brass">
                    <span className="h-px min-w-4 flex-1 bg-brass/60" />
                    <span className="flex items-center gap-2 rounded-full bg-panel/90 px-4 py-1.5 leading-snug"><Icon name="lamp" size={18} />{item.text}</span>
                    <span className="h-px min-w-4 flex-1 bg-brass/60" />
                  </p>
                ) : (
                  <Reply
                    key={item.id} item={item} chat={chat} cart={cart} onAdd={add} newest={!chat.items.slice(i + 1).some((later) => later.kind === 'reply')}
                    onEdit={() => { setText('Change it: '); input.current?.focus() }}
                  />
                ),
              )}
            </div>
          )}
        </div>
      </div>

      <form className="px-3 pt-1 pb-3 sm:px-6 sm:pb-5" onSubmit={(e) => { e.preventDefault(); send(text) }}>
        <div className="mx-auto max-w-3xl">
          {voice.problem && <p role="alert" className="mb-2 w-fit rounded-md bg-panel/90 px-3 py-1 text-[15px] text-chilli">{voice.problem}</p>}
          <div className="cut glass group relative flex items-center gap-0.5 p-2.5 pl-4 [--cut:18px] sm:gap-1">
            <Frame inset={3} corner={16} className="opacity-70 transition-opacity group-focus-within:opacity-100" />
            <textarea
              ref={input} rows={1} aria-label="Message Genie" value={text} maxLength={1000}
              placeholder={voice.listening ? 'Listening…' : 'What are you craving?'}
              className="min-h-12 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2.5 text-lg placeholder:text-mute focus-visible:outline-none"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text) } }}
            />
            {canListen && (
              <>
                <button type="button" className="btn-icon font-semibold sm:size-12" onClick={() => onLang(lang === 'en-IN' ? 'hi-IN' : 'en-IN')} aria-label={`Voice language: ${lang === 'en-IN' ? 'English' : 'Hindi'}. Switch language`}>
                  {lang === 'en-IN' ? 'EN' : 'हिं'}
                </button>
                <button type="button" className={`btn-icon sm:size-12 ${voice.listening ? 'pulse bg-chilli-soft text-chilli' : ''}`} aria-pressed={voice.listening} disabled={chat.busy} onClick={() => { allowSound(); voice.toggle() }} aria-label={voice.listening ? 'Stop listening' : 'Speak your order'}>
                  <Icon name="mic" size={22} />
                </button>
              </>
            )}
            {chat.busy ? (
              <button type="button" className="btn-icon ml-1 size-12 border border-brass text-ink" onClick={chat.stop} aria-label="Stop the reply"><Icon name="stop" /></button>
            ) : (
              <button className="btn-icon ml-1 size-12 bg-linear-to-b from-haldi-hover to-haldi text-on-haldi hover:text-on-haldi hover:brightness-110" disabled={!text.trim()} aria-label="Send"><Icon name="send" size={22} /></button>
            )}
          </div>
        </div>
      </form>
    </div>
  )
}
