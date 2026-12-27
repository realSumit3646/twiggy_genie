import { useEffect, useState, type FormEvent } from 'react'
import { api, type Meta, type User } from '../api'
import { photo, type Scene } from '../food'
import { Backdrop } from './Backdrop'
import { Flourish, Note } from './Dialog'
import { Genie } from './Genie'
import { Icon, Logo } from './Icon'
import { AboutFields, TasteFields, type ProfileDraft } from './ProfileFields'

// What people say to Genie. Each one brings its own photo to the table.
const requests: { dish: string; picture: string; scene: Scene; words: string }[] = [
  { dish: 'Spicy', picture: 'tikka', scene: 'spice', words: '“Something spicy under ₹300, here in 30 minutes, no peanuts.”' },
  { dish: 'Biryani', picture: 'biryani', scene: 'biryani', words: '“Biryani for two tonight, and keep it under ₹600.”' },
  { dish: 'Dosa', picture: 'dosa', scene: 'dosa', words: '“Kuch halka sa. A crisp dosa, and no dairy please.”' },
  { dish: 'Sweet', picture: 'sweet', scene: 'sweet', words: '“Gulab jamun for four, before the match starts.”' },
]
const TURN_MS = 9000

export function AuthScreen({ meta, notice, onSignedIn }: { meta: Meta; notice: string; onSignedIn: (user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [profile, setProfile] = useState<ProfileDraft>({ name: '', city: meta.cities[0], address: '', diet: 'veg', allergens: [], budget: 500 })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(0)
  const [still, setStill] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)

  // The photos take turns once, and stop as soon as someone touches anything.
  useEffect(() => {
    if (still || shown === requests.length) return
    const next = setTimeout(() => { if (shown === requests.length - 1) { setShown(0); setStill(true) } else setShown(shown + 1) }, TURN_MS)
    return () => clearTimeout(next)
  }, [shown, still])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const body = mode === 'login' ? { email, password } : { email, password, ...profile }
      onSignedIn(await api<User>(`/api/auth/${mode}`, 'POST', body))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  const swap = () => { setMode(mode === 'login' ? 'signup' : 'login'); setError('') }
  const signup = mode === 'signup'
  const longEnough = password.length >= 8

  const account = (
    <>
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input id="email" className="field" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor="password">Password</label>
        <div className="relative">
          <input
            id="password" className="field pr-18" type={showPassword ? 'text' : 'password'} required minLength={signup ? 8 : 1}
            autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)}
            aria-describedby={signup ? 'password-hint' : undefined}
          />
          <button type="button" className="absolute inset-y-0 right-0 min-w-16 px-3 text-sm font-semibold text-wine underline-offset-4 hover:underline" aria-pressed={showPassword} aria-label="Show password" onClick={() => setShowPassword(!showPassword)}>
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>
        {signup && (
          <p id="password-hint" className={`mt-1.5 flex items-center gap-1.5 text-sm ${longEnough ? 'font-semibold text-leaf' : 'text-mute'}`}>
            <span aria-hidden="true" className={`grid size-4 place-items-center rounded-full ${longEnough ? 'bg-leaf text-on-leaf' : 'border border-brass'}`}>{longEnough && <Icon name="check" size={11} />}</span>
            At least 8 characters
          </p>
        )}
      </div>
    </>
  )
  const send = (
    <>
      {error && <Note tone="error">{error}</Note>}
      <button className="btn-main min-h-13 w-full text-lg" disabled={busy}>
        {busy && <Icon name="lamp" className="pulse" />}
        {busy ? 'One moment…' : signup ? 'Create account' : 'Log in'}
      </button>
    </>
  )
  const other = (
    <p className="text-mute">
      {signup ? 'Already have an account?' : 'New to Twiggy?'}{' '}
      <button type="button" className="min-h-11 font-bold text-wine underline decoration-brass decoration-2 underline-offset-4 hover:decoration-wine" onClick={swap}>
        {signup ? 'Log in' : 'Create an account'}
      </button>
    </p>
  )

  const dishes = (
    <div role="group" aria-label="Try another request" className="flex gap-3 max-lg:justify-center">
      {requests.map((r, i) => (
        <button
          key={r.dish} type="button" aria-pressed={i === shown} onClick={() => { setShown(i); setStill(true) }}
          className={`group cut relative overflow-hidden [--cut:12px] ${signup ? 'size-18' : 'size-20 lg:size-22 xl:size-26'} ${i === shown ? 'bg-haldi' : 'bg-line'} p-[3px] transition-colors duration-300 hover:bg-haldi`}
        >
          <img src={photo(r.picture, 'thumb')} alt="" width={160} height={160} className="cut size-full object-cover transition-transform duration-500 [--cut:10px] group-hover:scale-105" />
          <span className="absolute inset-x-[3px] bottom-[3px] bg-linear-to-t from-black/85 to-transparent pt-5 pb-1.5 text-center text-sm leading-none font-semibold text-on-wine">{r.dish}</span>
        </button>
      ))}
    </div>
  )

  return (
    <main
      className={`mx-auto grid min-h-dvh max-w-[96rem] content-start gap-x-10 gap-y-5 px-4 py-4 sm:px-8 lg:content-center lg:items-center lg:px-12 lg:py-8 ${signup ? 'xl:grid-cols-[minmax(0,1fr)_minmax(0,56rem)]' : 'lg:grid-cols-[minmax(0,1fr)_27rem] xl:gap-x-20'}`}
    >
      <Backdrop scene={requests[shown].scene} />
      <section className={`flex flex-col ${signup ? 'xl:gap-6' : 'lg:gap-8'}`}>
        <div className="flex items-center gap-3 font-display text-[1.375rem] lg:text-2xl"><Logo size={38} /> Twiggy Genie</div>
        <div className={signup ? 'max-xl:hidden' : 'max-lg:mt-4'}>
          <div className="flex items-end gap-5">
            <div className={`shrink-0 max-lg:hidden ${signup ? 'size-36' : 'size-44 xl:size-52'}`}><Genie mood="happy" size={signup ? 144 : 208} className="h-full w-full" /></div>
            <p lang="hi" className="eyebrow mb-1 lg:hidden">बोलो, आज क्या खाओगे?</p>
            <p lang="hi" className={`relative -ml-4 self-start max-lg:hidden ${signup ? 'mt-3' : 'mt-6 xl:mt-8'}`}>
              <span className="paper block px-6 py-3 text-xl leading-snug font-semibold text-wine [--cut:12px]">बोलो, आज क्या खाओगे?</span>
              <svg aria-hidden="true" width="22" height="18" viewBox="0 0 22 18" className="absolute top-[calc(100%-1.75rem)] -left-[1.125rem] text-[#fbf0da]"><path d="M22 0v14C14 14 6 16 0 18 6 13 9 7 10 0Z" fill="currentColor" /></svg>
            </p>
          </div>
          <h1 className={`grid font-display leading-[1.08] [text-shadow:0_2px_24px_rgb(12_5_6/0.75)] lg:mt-4 ${signup ? 'text-[2.375rem]' : 'text-[1.75rem] sm:text-[2.375rem] xl:text-[3.625rem] lg:text-[2.75rem]'}`}>
            {requests.map((r, i) => (
              <span key={r.dish} aria-hidden={i !== shown} className={`col-start-1 row-start-1 transition-opacity duration-700 ${i === shown ? '' : 'invisible opacity-0'}`}>{r.words}</span>
            ))}
          </h1>
          <p className={`mt-4 max-w-md text-lg text-ink max-lg:hidden ${signup ? 'text-base' : ''}`}>Say it in your own words. Genie finds dishes that fit you, and orders only after you say yes.</p>
          <div className="mt-6 max-lg:hidden">{dishes}</div>
        </div>
      </section>

      {/* A keyed card, so switching between the two feels like being handed another menu. */}
      <section key={mode} className="rise relative w-full max-lg:mx-auto max-lg:max-w-xl" onFocus={() => setStill(true)} aria-label={signup ? 'Create your account' : 'Log in'}>
        <form onSubmit={submit} className="paper [--cut:22px]">
          {signup ? (
            <>
              <div className="grid md:grid-cols-2">
                <div className="space-y-4 px-6 pt-7 pb-6 sm:px-9 sm:pt-9">
                  <div>
                    <h2 className="font-display text-[1.75rem] leading-tight">First, you</h2>
                    <Flourish className="mt-2" />
                  </div>
                  {notice && !error && <Note tone="info">{notice}</Note>}
                  {account}
                  <AboutFields value={profile} meta={meta} onChange={setProfile} />
                </div>
                {/* The fold in the middle of an open menu. */}
                <div className="relative space-y-4 px-6 pt-7 pb-6 max-md:border-t max-md:border-line sm:px-9 sm:pt-9 md:before:absolute md:before:inset-y-6 md:before:left-0 md:before:w-8 md:before:border-l md:before:border-line md:before:bg-linear-to-r md:before:from-black/7 md:before:to-transparent">
                  <div className="relative">
                    <h2 className="font-display text-[1.75rem] leading-tight">What should Genie know?</h2>
                    <Flourish className="mt-2" />
                  </div>
                  <TasteFields value={profile} meta={meta} onChange={setProfile} />
                </div>
              </div>
              <div className="grid items-center gap-x-8 gap-y-3 px-6 pb-7 sm:px-9 md:grid-cols-2">
                <div className="max-md:order-2 max-md:text-center">{other}</div>
                <div className="space-y-3">{send}</div>
              </div>
            </>
          ) : (
            <div className="space-y-4 px-6 pt-6 pb-6 sm:px-9 sm:pt-9 sm:pb-8">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[1.75rem] leading-tight sm:text-[2.125rem]">Welcome back</h2>
                  <Flourish className="mt-2" />
                </div>
                <div className="-mt-2 -mr-2 size-18 shrink-0 lg:hidden"><Genie mood="happy" size={72} className="h-full w-full" /></div>
              </div>
              {notice && !error && <Note tone="info">{notice}</Note>}
              {account}
              {send}
              <div className="border-t border-line pt-2 text-center">{other}</div>
            </div>
          )}
        </form>
        {!signup && <div className="mt-6 lg:hidden">{dishes}</div>}
        <p className="mt-3 text-center text-sm text-ink max-lg:hidden">Also works in Claude, Cursor and other assistants that support MCP.</p>
      </section>
    </main>
  )
}
