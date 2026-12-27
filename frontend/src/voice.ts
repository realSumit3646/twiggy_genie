import { useCallback, useEffect, useRef, useState } from 'react'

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

  const toggle = useCallback(() => {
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
      if (e.error !== 'aborted') setProblem(problems[e.error] ?? 'Voice input stopped working. Please type instead.')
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

export function speak(text: string, lang: VoiceLang) {
  if (!canSpeak || !text) return
  stopSpeaking()
  const plain = text.replace(/[*_`#]/g, '').replace(/₹\s?/g, 'rupees ')
  const utterance = new SpeechSynthesisUtterance(plain)
  utterance.lang = lang
  const voice = speechSynthesis.getVoices().find((v) => v.lang === lang)
  if (voice) utterance.voice = voice
  speechSynthesis.speak(utterance)
}

export function stopSpeaking() {
  if (canSpeak) speechSynthesis.cancel()
}
