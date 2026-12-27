import { useEffect, useRef, useState } from 'react'
import type { Cart, User } from '../api'
import { replyText, type Item, type useChat } from '../useChat'
import { allowSound, canListen, stopSpeaking, useListen, useSpeaking, type VoiceLang } from '../voice'
import { OrderCard, PreviewCard, SecondCard } from './Cards'
import { Genie, type Mood } from './Genie'
import { Icon } from './Icon'
import { Markdown } from './Markdown'

export interface TalkProps {
  chat: ReturnType<typeof useChat>
  user: User
  cart: Cart | null
  lang: VoiceLang
  onLang: (l: VoiceLang) => void
  onVoice: (spoken: boolean) => void // whether the message being sent came from the microphone
  listenAgain: { current: () => void }
  onChat: () => void // go to the typed chat
}

const working: Record<string, string> = {
  search_restaurants: 'Looking through the kitchens',
  get_menu: 'Reading the menu',
  add_to_cart: 'Putting it in your cart',
  update_cart_item: 'Changing your cart',
  view_cart: 'Checking your cart',
  preview_order: 'Writing the bill',
  place_order: 'Placing your order',
  track_order: 'Checking on your order',
  cancel_order: 'Cancelling the order',
  order_history: 'Looking at past orders',
}

/** Talk to Genie face to face. The same conversation as the typed chat, but only the latest words are on stage. */
export function TalkStage({ chat, user, lang, onLang, onVoice, listenAgain, onChat }: TalkProps) {
  const [words, setWords] = useState('')
  const [pleased, setPleased] = useState(false)
  const speaking = useSpeaking()
  const field = useRef<HTMLInputElement>(null)
  const send = (message: string) => {
    if (chat.busy || !message.trim()) return
    stopSpeaking()
    onVoice(true)
    setWords('')
    void chat.send(message)
  }
  const voice = useListen(lang, setWords, send)
  listenAgain.current = () => { if (!voice.listening && !chat.busy && !field.current?.value) voice.toggle(true) }

  const reply = chat.items.findLast((i): i is Extract<Item, { kind: 'reply' }> => i.kind === 'reply')
  const asked = chat.items.findLast((i) => i.kind === 'user')
  const news = chat.items.at(-1)
  const text = reply ? replyText(reply).trim() : ''
  const step = reply?.busy ? reply.parts.flatMap((p) => (p.type === 'steps' ? p.steps : [])).findLast((s) => s.state === 'running') : undefined
  const problem = voice.problem || (!voice.listening && reply?.error) || ''
  const ordered = reply?.card?.type === 'order' && reply.card.order.status !== 'CANCELLED' ? reply.card.order.id : ''

  // An order that has just been placed makes Genie smile for a moment.
  const before = useRef(ordered)
  useEffect(() => {
    if (ordered === before.current) return
    before.current = ordered
    if (!ordered) return
    setPleased(true)
    const timer = setTimeout(() => setPleased(false), 5000)
    return () => clearTimeout(timer)
  }, [ordered])

  const mood: Mood = voice.listening ? 'listening' : speaking ? 'speaking' : chat.busy ? 'thinking' : pleased ? 'happy' : 'idle'
  const state = voice.listening ? 'Listening' : speaking ? 'Speaking. Tap to interrupt' : chat.busy ? (working[step?.name ?? ''] ?? 'Thinking')
    : problem && canListen ? 'Tap to try again' : canListen ? 'Tap and speak' : 'Type what you feel like'
  const first = chat.items.length === 0
  const actions = { live: chat.liveCard === reply?.id, busy: chat.busy, onConfirm: () => { allowSound(); send('yes') }, onChange: () => { if (canListen) { allowSound(); voice.toggle() } else field.current?.focus() } }
  const card = !voice.listening && reply?.card

  return (
    <section aria-label="Talk to Genie" className="talk" data-card={card ? card.type : undefined}>
      <div className="talk-body">
        <div className="talk-genie"><Genie mood={mood} size={460} /></div>
        <div className="talk-words">
          {voice.listening ? (
            <p className="talk-line font-display" aria-live="off">{words || (lang === 'hi-IN' ? 'बोलिए, Genie आपके साथ है' : 'Go on, Genie hears you')}</p>
          ) : first ? (
            <div className="rise">
              <h1 className="talk-line font-display">Namaste {user.name.split(' ')[0]}, what are you hungry for?</h1>
              <ul className="mt-4 flex flex-wrap justify-center gap-2">
                {[`Dinner for one under ₹${user.budget}`, 'Kuch teekha khana hai'].map((p) => <li key={p}><button type="button" className="chip" onClick={() => { allowSound(); send(p) }}>{p}</button></li>)}
              </ul>
            </div>
          ) : (
            <>
              {asked?.kind === 'user' && <p className="talk-asked">{asked.text}</p>}
              <div aria-live="polite" className="talk-caption" tabIndex={text.length > 220 ? 0 : undefined}>
                {text && <div key={reply?.id} className={text.length < 70 && !text.includes('\n') ? 'rise font-display talk-short' : 'rise'}><Markdown text={text} /></div>}
              </div>
              {news?.kind === 'status' && <p className="rise mt-2 flex items-center justify-center gap-2 font-semibold text-leaf"><Icon name="bag" size={18} />{news.text}</p>}
            </>
          )}
          {problem && (
            <div role="alert" className="rise mt-3 flex flex-wrap items-center justify-center gap-3 text-chilli">
              <span>{problem}</span>
              {!voice.problem && reply?.retry && <button type="button" className="btn-quiet" disabled={chat.busy} onClick={() => { allowSound(); send(reply.retry!) }}>Try again</button>}
            </div>
          )}
          {card && (
            <div className="talk-card">
              {card.type === 'preview' && <PreviewCard preview={card.preview} {...actions} />}
              {card.type === 'second' && <SecondCard total={card.total} message={card.message} {...actions} />}
              {card.type === 'order' && <OrderCard order={card.order} />}
            </div>
          )}
        </div>
      </div>

      <div className="talk-bar">
        <p role="status" className={`talk-state ${chat.busy && !speaking ? 'pulse' : ''}`}>{state}</p>
        <div className="talk-controls">
          <button type="button" className="chip justify-self-end" onClick={() => onLang(lang === 'en-IN' ? 'hi-IN' : 'en-IN')} aria-label={`Voice language: ${lang === 'en-IN' ? 'English' : 'Hindi'}. Switch language`}>
            <span className={lang === 'en-IN' ? 'font-bold' : 'text-mute'}>EN</span><span aria-hidden="true" className="h-4 w-px bg-line" /><span className={lang === 'hi-IN' ? 'font-bold' : 'text-mute'}>हिं</span>
          </button>
          {canListen ? (
            <button type="button" className="talk-mic" aria-pressed={voice.listening} disabled={chat.busy && !speaking} onClick={() => { allowSound(); setWords(''); voice.toggle() }} aria-label={voice.listening ? 'Stop listening' : speaking ? 'Interrupt Genie and speak' : 'Speak your order'}>
              <i /><i />
              <Icon name={voice.listening ? 'stop' : 'mic'} size={34} />
            </button>
          ) : (
            <form className="talk-form" onSubmit={(e) => { e.preventDefault(); const el = field.current!; allowSound(); send(el.value); el.value = '' }}>
              <input ref={field} className="field min-w-0" aria-label="Message Genie" placeholder="A light lunch" maxLength={1000} />
              <button className="btn-icon" aria-label="Send" disabled={chat.busy}><Icon name="send" /></button>
            </form>
          )}
          <button type="button" className="chip justify-self-start" onClick={onChat}><Icon name="chat" size={18} className="max-sm:hidden" />Type instead</button>
        </div>
      </div>
    </section>
  )
}
