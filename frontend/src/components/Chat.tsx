import { useEffect, useRef, useState } from 'react'
import type { OrderHistory, User } from '../api'
import type { Item, useChat } from '../useChat'
import { allowSound, canListen, stopSpeaking, useListen, type VoiceLang } from '../voice'
import { OrderCard, PreviewCard, SecondCard } from './Cards'
import { Icon } from './Icon'
import { Markdown } from './Markdown'
import { Steps } from './Steps'

type ChatApi = ReturnType<typeof useChat>

function starters(user: User, usual: OrderHistory['usual']): { heading: string; prompts: string[] } {
  const hour = new Date().getHours()
  const limit = user.budget
  const [heading, meal] =
    hour >= 5 && hour < 11 ? ['Good morning. What’s for breakfast?', [`A light breakfast under ₹${limit}`, 'Idli or dosa, whichever is faster']]
    : hour >= 11 && hour < 16 ? ['What’s for lunch?', ['A filling lunch that arrives in 30 minutes', `A healthy lunch under ₹${limit}`]]
    : hour >= 16 && hour < 19 ? ['Time for a snack?', ['Something crunchy for the evening', 'Street food for two under ₹400']]
    : hour >= 19 && hour < 23 ? ['What’s for dinner?', [`Dinner for one under ₹${limit}`, 'Something spicy, but not too heavy']]
    : ['Hungry this late?', ['The quickest thing you can get me', 'Something sweet to end the day']]
  return {
    heading,
    prompts: [...(usual ? [`My usual from ${usual.restaurant_name}`] : []), ...meal, 'Kuch teekha khana hai, ₹300 ke andar'],
  }
}

function Reply({ item, chat, onEdit }: { item: Extract<Item, { kind: 'reply' }>; chat: ChatApi; onEdit: () => void }) {
  const actions = { live: chat.liveCard === item.id, busy: chat.busy, onConfirm: () => chat.send('yes'), onChange: onEdit }
  return (
    <div className="max-w-2xl space-y-3">
      {item.parts.map((p, i) => (p.type === 'text' ? <Markdown key={i} text={p.text} /> : <Steps key={i} steps={p.steps} />))}
      {item.busy && !item.card && item.parts.at(-1)?.type !== 'text' && <p className="pulse text-mute">Genie is thinking…</p>}
      {item.card?.type === 'preview' && <PreviewCard preview={item.card.preview} {...actions} />}
      {item.card?.type === 'second' && <SecondCard total={item.card.total} message={item.card.message} {...actions} />}
      {item.card?.type === 'order' && <OrderCard order={item.card.order} />}
      {item.error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-chilli">
          <span>{item.error}</span>
          {item.retry && <button type="button" className="btn-quiet" disabled={chat.busy} onClick={() => chat.send(item.retry!)}>Try again</button>}
        </div>
      )}
      {item.usage && (
        <p className="num text-[13px] text-mute" title={`${item.usage.model}: ${item.usage.input_tokens} tokens in, ${item.usage.output_tokens} out`}>
          {item.usage.tool_calls} tool {item.usage.tool_calls === 1 ? 'call' : 'calls'}, {(item.usage.latency_ms / 1000).toFixed(1)} s
        </p>
      )}
    </div>
  )
}

interface Props {
  chat: ChatApi; user: User; usual: OrderHistory['usual']; loading: boolean; lang: VoiceLang; onLang: (l: VoiceLang) => void
  onVoice: (spoken: boolean) => void // whether the message being sent came from the microphone
  listenAgain: { current: () => void }
}

export function Chat({ chat, user, usual, loading, lang, onLang, onVoice, listenAgain }: Props) {
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const last = useRef({ top: 0, height: 0 })
  const send = (message: string, spoken = false) => { if (chat.busy || !message.trim()) return; stopSpeaking(); onVoice(spoken); follow.current = true; setText(''); void chat.send(message) }
  const voice = useListen(lang, setText, (heard) => send(heard, true))
  listenAgain.current = () => { if (!voice.listening && !chat.busy && !input.current?.value) voice.toggle(true) }

  // Keep the newest message in view as content or the window changes size, unless the user scrolled up to read.
  useEffect(() => {
    const el = scroller.current
    if (!el || !content.current) return
    const observer = new ResizeObserver(() => { if (follow.current) el.scrollTop = el.scrollHeight })
    observer.observe(content.current)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [text])

  const start = starters(user, usual)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scroller} className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) follow.current = true
          else if (el.scrollTop < last.current.top && el.scrollHeight === last.current.height) follow.current = false
          last.current = { top: el.scrollTop, height: el.scrollHeight }
        }}
      >
        <div ref={content} className="mx-auto flex min-h-full max-w-3xl flex-col px-4 py-6 sm:px-6">
          {loading ? <p className="pulse m-auto text-mute">Loading your chat…</p> : chat.items.length === 0 ? (
            <div className="my-auto max-w-xl">
              <h1 className="text-3xl leading-tight font-bold sm:text-4xl">{start.heading}</h1>
              <p className="mt-2 mb-5 text-mute">Tell Genie what you feel like, in English or Hinglish. You see the full order before anything is placed.</p>
              <ul className="space-y-2">
                {start.prompts.map((p) => (
                  <li key={p}>
                    <button type="button" className="group flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-line bg-panel px-4 py-2 text-left hover:border-leaf" onClick={() => send(p)}>
                      {p}<Icon name="send" size={18} className="text-mute group-hover:text-leaf" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div role="log" aria-label="Chat with Genie" className="space-y-5">
              {chat.items.map((item) =>
                item.kind === 'user' ? (
                  <div key={item.id} className="flex justify-end"><p className="max-w-[85%] rounded-2xl rounded-br-sm bg-leaf px-4 py-2 break-words whitespace-pre-wrap text-on-leaf">{item.text}</p></div>
                ) : item.kind === 'status' ? (
                  <p key={item.id} className="rise flex items-center gap-2 text-[15px] font-semibold text-leaf"><Icon name="bag" size={18} />{item.text}</p>
                ) : (
                  <Reply key={item.id} item={item} chat={chat} onEdit={() => { setText('Change it: '); input.current?.focus() }} />
                ),
              )}
            </div>
          )}
        </div>
      </div>

      <form className="border-t border-line bg-bg px-3 pt-3 pb-3 sm:px-6" onSubmit={(e) => { e.preventDefault(); send(text) }}>
        <div className="mx-auto max-w-3xl">
          {voice.problem && <p role="alert" className="mb-2 text-sm text-chilli">{voice.problem}</p>}
          <div className="flex items-end gap-1 rounded-xl border border-line bg-panel p-1.5 focus-within:border-leaf">
            <textarea
              ref={input} rows={1} aria-label="Message Genie" value={text} maxLength={1000}
              placeholder={voice.listening ? 'Listening…' : 'What would you like to eat?'}
              className="min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 placeholder:text-mute focus-visible:outline-none"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text) } }}
            />
            {canListen && (
              <>
                <button type="button" className="min-h-10 rounded-lg px-2 text-sm font-semibold text-mute hover:bg-sunk hover:text-ink" onClick={() => onLang(lang === 'en-IN' ? 'hi-IN' : 'en-IN')} aria-label={`Voice language: ${lang === 'en-IN' ? 'English' : 'Hindi'}. Switch language`}>
                  {lang === 'en-IN' ? 'EN' : 'हिं'}
                </button>
                <button type="button" className={`btn-icon ${voice.listening ? 'pulse bg-chilli-soft text-chilli' : ''}`} aria-pressed={voice.listening} disabled={chat.busy} onClick={() => { allowSound(); voice.toggle() }} aria-label={voice.listening ? 'Stop listening' : 'Speak your order'}>
                  <Icon name="mic" />
                </button>
              </>
            )}
            {chat.busy ? (
              <button type="button" className="btn-quiet size-10 min-h-0 px-0" onClick={chat.stop} aria-label="Stop the reply"><Icon name="stop" /></button>
            ) : (
              <button className="btn-main size-10 min-h-0 px-0" disabled={!text.trim()} aria-label="Send"><Icon name="send" /></button>
            )}
          </div>
        </div>
      </form>
    </div>
  )
}
