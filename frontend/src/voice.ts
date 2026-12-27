import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

// SpeechRecognition is not in TypeScript's DOM types yet.
interface Recognition {
  lang: string
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}
type RecognitionClass = new () => Recognition

const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }
const Recognizer = w.SpeechRecognition ?? w.webkitSpeechRecognition

export const canListen = Boolean(Recognizer)
export const canSpeak = 'speechSynthesis' in window
export type VoiceLang = 'en-IN' | 'hi-IN'

const problems: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow it in your browser settings to speak your order.',
  'service-not-allowed': 'Voice input is turned off in this browser.',
  'no-speech': 'Nothing was heard. Tap the microphone and try again.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice input needs an internet connection.',
}

export function useListen(lang: VoiceLang, onInterim: (text: string) => void, onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [problem, setProblem] = useState('')
  const active = useRef<Recognition | null>(null)
  const callbacks = useRef({ onInterim, onFinal })
  callbacks.current = { onInterim, onFinal }

  useEffect(() => () => active.current?.abort(), [])

  /** `quiet` is for listening that starts by itself after Genie spoke: hearing nothing is then not a problem. */
  const toggle = useCallback((quiet = false) => {
    if (active.current) return active.current.stop()
    if (!Recognizer) return
    stopSpeaking()
    setProblem('')
    const rec = new Recognizer()
    let heard = ''
    rec.lang = lang
    rec.interimResults = true
    rec.onresult = (e) => {
      heard = Array.from(e.results, (r) => r[0].transcript).join(' ').trim()
      callbacks.current.onInterim(heard)
    }
    rec.onerror = (e) => {
      if (e.error !== 'aborted' && !quiet) setProblem(problems[e.error] ?? 'Voice input stopped working. Please type instead.')
    }
    rec.onend = () => {
      active.current = null
      setListening(false)
      if (heard) callbacks.current.onFinal(heard)
    }
    active.current = rec
    setListening(true)
    rec.start()
  }, [lang])

  return { listening, problem, toggle }
}

// --- Speaking: Genie's own voice from the server, or the best voice in this browser ---

const RATE = 24000
let output: AudioContext | null = null
let current: AbortController | null = null

/** Browsers only allow sound after a tap, so this has to be called from the tap that turns the voice on. */
export function allowSound() {
  if (typeof AudioContext === 'undefined') return
  output ??= new AudioContext({ sampleRate: RATE })
  void output.resume()
}

// --- What the face needs: is a reply being heard, and how loud is it right now ---

let audible: AbortController | null = null // the reply that is being heard
let meter: AnalyserNode | null = null
let wave = new Float32Array(0)
let fromServer = false
const watchers = new Set<() => void>()
function hear(job: AbortController | null) {
  if (audible === job) return
  audible = job
  watchers.forEach((tell) => tell())
}
const watch = (tell: () => void) => { watchers.add(tell); return () => void watchers.delete(tell) }

/** True while a reply is really being heard, not while it is still being fetched. */
export const useSpeaking = () => useSyncExternalStore(watch, () => audible !== null)

/** How loud Genie is right now, 0 to 1. Cheap enough to call on every animation frame. */
export function loudness(): number {
  if (!audible) return 0
  if (!fromServer || !meter) return rhythm(performance.now())
  if (wave.length !== meter.fftSize) wave = new Float32Array(meter.fftSize)
  meter.getFloatTimeDomainData(wave)
  let sum = 0
  for (const v of wave) sum += v * v
  return Math.min(1, Math.sqrt(sum / wave.length) * 5)
}

// The browser's own voice gives no audio, only (in most voices) a signal at each word. The mouth opens once per syllable.
const SYLLABLE = 165
const word = { at: 0, syllables: 0, seen: false }
function rhythm(now: number): number {
  let since = now - word.at
  let syllables = word.syllables
  if (!word.seen) {
    // No word signals: phrases of nine syllables with a breath in between.
    since %= SYLLABLE * 11
    syllables = 9
  }
  const n = Math.floor(since / SYLLABLE)
  if (n >= syllables) return 0
  const stress = 0.55 + 0.45 * Math.abs(Math.sin((n + word.at) * 2.4))
  return stress * Math.sin((Math.PI * (since % SYLLABLE)) / SYLLABLE) ** 0.8
}
function startWord(text: string, seen: boolean) {
  word.at = performance.now()
  word.seen = seen
  // Vowel groups in Latin letters; in Devanagari about every second letter carries one.
  word.syllables = Math.min(6, (text.match(/[aeiouy]+/gi)?.length ?? 0) + Math.ceil((text.match(/[\u0904-\u0939]/g)?.length ?? 0) / 1.5) || 1)
}

/** The browser lists its voices late, so ask once at the start. */
if (canSpeak) speechSynthesis.getVoices()

const quality = (v: SpeechSynthesisVoice) =>
  /natural/i.test(v.name) ? 4 : /google|online|neural|premium|enhanced|siri/i.test(v.name) ? 3 : 1

function bestVoice(lang: VoiceLang): SpeechSynthesisVoice | undefined {
  if (!canSpeak) return undefined
  const rank = (v: SpeechSynthesisVoice) => quality(v) + (v.lang.replace('_', '-') === lang ? 0.5 : 0)
  return speechSynthesis.getVoices().filter((v) => v.lang.startsWith(lang.slice(0, 2))).sort((a, b) => rank(b) - rank(a))[0]
}

/** Read a reply aloud. Resolves to true when it was read to the end, false when it was interrupted. */
export async function speak(text: string, lang: VoiceLang, conversationId?: string): Promise<boolean> {
  stopSpeaking()
  if (!text) return false
  const job = new AbortController()
  current = job
  const own = bestVoice(/[\u0900-\u097f]/.test(text) ? 'hi-IN' : lang)
  // Edge has natural voices built in: they start at once and have no daily limit.
  const played = !(own && quality(own) === 4) && conversationId ? await playFromServer(conversationId, job) : false
  if (!played && !job.signal.aborted) await readWithBrowser(text, own, lang, job)
  if (audible === job) hear(null)
  return !job.signal.aborted
}

export function stopSpeaking() {
  current?.abort()
  current = null
  hear(null)
}

/** Play the reply while it arrives. False when the server has no voice to offer, so the browser should speak. */
async function playFromServer(conversationId: string, job: AbortController): Promise<boolean> {
  if (!output) return false
  const out = output
  const { signal } = job
  if (!meter) {
    meter = out.createAnalyser()
    meter.fftSize = 512
    meter.connect(out.destination)
  }
  const playing: AudioBufferSourceNode[] = []
  signal.addEventListener('abort', () => playing.forEach((node) => node.stop()))
  let end = 0
  try {
    const res = await fetch(`/api/chat/${encodeURIComponent(conversationId)}/speech`, { signal })
    if (!res.ok || !res.body) return false
    const reader = res.body.getReader()
    let left = new Uint8Array(0)
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      const bytes = new Uint8Array(left.length + next.value.length)
      bytes.set(left)
      bytes.set(next.value, left.length)
      const samples = bytes.length >> 1 // a chunk can end in the middle of a 16-bit sample
      left = bytes.slice(samples * 2)
      if (!samples) continue
      const view = new DataView(bytes.buffer)
      const buffer = out.createBuffer(1, samples, RATE)
      const channel = buffer.getChannelData(0)
      for (let i = 0; i < samples; i++) channel[i] = view.getInt16(i * 2, true) / 32768
      const node = out.createBufferSource()
      node.buffer = buffer
      node.connect(meter)
      end = Math.max(end, out.currentTime + 0.03)
      node.start(end)
      fromServer = true
      hear(job)
      end += buffer.duration
      playing.push(node)
    }
  } catch {
    // Interrupted, or the connection broke. What has arrived so far still plays to its end.
  }
  if (end && !signal.aborted) await wait((end - out.currentTime) * 1000, signal)
  return end > 0
}

function readWithBrowser(text: string, voice: SpeechSynthesisVoice | undefined, lang: VoiceLang, job: AbortController) {
  if (!canSpeak) return Promise.resolve()
  const { signal } = job
  return new Promise<void>((resolve) => {
    const plain = text.replace(/[*_`#]/g, '').replace(/₹\s?([\d,]+\d|\d)/g, '$1 rupees').replace(/(\d) x /g, '$1 ')
    const utterance = new SpeechSynthesisUtterance(plain)
    utterance.lang = voice?.lang ?? lang
    if (voice) utterance.voice = voice
    utterance.onend = utterance.onerror = () => resolve()
    utterance.onstart = () => { if (signal.aborted) return; fromServer = false; startWord('', false); hear(job) }
    utterance.onboundary = (e) => { if (e.name !== 'sentence') startWord(/^\S*/.exec(plain.slice(e.charIndex))![0], true) }
    signal.addEventListener('abort', () => { speechSynthesis.cancel(); resolve() })
    speechSynthesis.speak(utterance)
  })
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, Math.max(0, ms))
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() })
})
