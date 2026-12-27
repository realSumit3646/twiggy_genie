import { useState, type FormEvent } from 'react'
import { api, type Meta, type User } from '../api'
import { Icon, Logo } from './Icon'
import { ProfileFields, type ProfileDraft } from './ProfileFields'
import { TicketLines, TicketTotal } from './Ticket'

const sample = [
  { dish_id: 'a', name: 'Pav Bhaji', quantity: 1, unit_price: 171, line_total: 171 },
  { dish_id: 'b', name: 'Pani Puri', quantity: 1, unit_price: 115, line_total: 115 },
]

export function AuthScreen({ meta, notice, onSignedIn }: { meta: Meta; notice: string; onSignedIn: (user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [profile, setProfile] = useState<ProfileDraft>({ name: '', city: meta.cities[0], address: '', diet: 'veg', allergens: [], budget: 500 })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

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

  return (
    <main className="min-h-dvh lg:grid lg:grid-cols-[1fr_minmax(30rem,0.9fr)]">
      <section className="flex flex-col justify-between gap-8 bg-[#1a5f3f] px-6 py-6 text-white sm:px-10 lg:sticky lg:top-0 lg:h-dvh lg:p-14">
        <div className="flex items-center gap-3 text-xl font-bold"><Logo size={36} /> Twiggy Genie</div>
        <div className="max-w-xl">
          <h1 className="text-3xl leading-tight font-bold sm:text-4xl lg:text-[3.25rem] lg:leading-[1.12]">
            “Something spicy under ₹300, here in 30 minutes, no peanuts.”
          </h1>
          <p className="mt-4 max-w-md text-lg text-[#d5eadd]">Say it in your own words. Genie finds dishes that fit, and orders only after you say yes.</p>
          <figure className="mt-8 hidden max-w-xs lg:block">
            <div className="ticket space-y-3 px-5 pt-4 pb-6 text-ink">
              <div className="flex items-baseline justify-between gap-3"><b>Your order</b><span className="text-sm text-mute">about 28 min</span></div>
              <TicketLines items={sample} />
              <TicketTotal total={286} />
            </div>
            <figcaption className="mt-2 text-sm text-[#d5eadd]">An example order</figcaption>
          </figure>
        </div>
        <p className="hidden text-[#d5eadd] lg:block">Also works in Claude, Cursor and other assistants that support MCP.</p>
      </section>

      <section className="mx-auto flex w-full max-w-xl flex-col justify-center px-6 py-8 sm:px-10">
        <h2 className="text-2xl font-bold">{mode === 'login' ? 'Log in' : 'Create your account'}</h2>
        <p className="mb-5 text-mute">
          {mode === 'login' ? 'New to Twiggy?' : 'Already have an account?'}{' '}
          <button type="button" className="min-h-8 font-semibold text-leaf underline underline-offset-2" onClick={swap}>
            {mode === 'login' ? 'Create an account' : 'Log in'}
          </button>
        </p>
        {notice && !error && <p role="status" className="mb-4 rounded-lg bg-haldi-soft px-3 py-2 text-haldi-ink">{notice}</p>}
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" className="field" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input
              id="password" className="field" type="password" required minLength={mode === 'signup' ? 8 : 1}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)}
              aria-describedby={mode === 'signup' ? 'password-hint' : undefined}
            />
            {mode === 'signup' && <p id="password-hint" className="mt-1 text-sm text-mute">At least 8 characters.</p>}
          </div>
          {mode === 'signup' && <ProfileFields value={profile} meta={meta} onChange={setProfile} />}
          {error && <p role="alert" className="flex items-start gap-2 rounded-lg bg-chilli-soft px-3 py-2 text-chilli"><Icon name="shield" className="mt-0.5" />{error}</p>}
          <button className="btn-main min-h-12 w-full text-lg" disabled={busy}>
            {busy ? 'One moment…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>
      </section>
    </main>
  )
}
