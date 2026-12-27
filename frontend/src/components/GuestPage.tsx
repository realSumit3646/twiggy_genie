import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, api, type GuestDish, type GuestView, type Meta } from '../api'
import { clock, rupees, sentence, words } from '../format'
import { addedBy } from './GroupShare'
import { DietMark, Icon, Logo } from './Icon'
import { TicketTotal } from './Ticket'

interface Guest { name: string; avoid: string[] }

const POLL_MS = 5000
const vegLabel: Record<string, string> = { veg: 'Veg', egg: 'Contains egg', nonveg: 'Non-veg' }
const spice = ['Not spicy', 'Mild', 'Mild', 'Medium spicy', 'Spicy', 'Very spicy']

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="flex items-center gap-2 border-b border-line bg-panel px-4 py-2.5 text-lg font-bold sm:px-6"><Logo />Twiggy Genie</header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  )
}

function GuestForm({ guest, allergens, onDone }: { guest: Guest; allergens: string[]; onDone: (g: Guest) => void }) {
  const [name, setName] = useState(guest.name)
  const [avoid, setAvoid] = useState(guest.avoid)
  const toggle = (a: string) => setAvoid((now) => (now.includes(a) ? now.filter((x) => x !== a) : [...now, a]))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) onDone({ name: name.trim().replace(/\s+/g, ' '), avoid })
  }
  return (
    <form onSubmit={submit} className="mt-6 max-w-lg space-y-5 rounded-xl border border-line bg-panel p-5">
      <div>
        <label className="label" htmlFor="guest-name">Your name</label>
        <input id="guest-name" className="field" required maxLength={40} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
        <p className="mt-1 text-sm text-mute">Shown next to the dishes you add.</p>
      </div>
      <fieldset>
        <legend className="label">Any allergies? (optional)</legend>
        <div className="flex flex-wrap gap-2">
          {allergens.map((a) => {
            const on = avoid.includes(a)
            return (
              <button
                key={a} type="button" aria-pressed={on} onClick={() => toggle(a)}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-[15px] ${on ? 'border-chilli bg-chilli-soft font-semibold text-chilli' : 'border-line hover:bg-sunk'}`}
              >
                {on && <Icon name="check" size={14} />}{sentence(a)}
              </button>
            )
          })}
        </div>
        <p className="mt-1.5 text-sm text-mute">Dishes labelled with these are left out.</p>
      </fieldset>
      <button className="btn-main min-h-12 w-full text-lg">See the dishes</button>
    </form>
  )
}

function DishRow({ dish, mine, busy, failed, onAdd }: { dish: GuestDish; mine: number; busy: boolean; failed?: string; onAdd: () => void }) {
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-start gap-2 font-semibold">
            <span className="mt-1"><DietMark diet={dish.veg_type === 'egg' ? 'eggetarian' : dish.veg_type} /></span>
            <span><span className="sr-only">{vegLabel[dish.veg_type]}, </span>{dish.name}</span>
          </p>
          <p className="pl-6 text-sm text-mute">
            <span className="num font-semibold text-ink">{rupees(dish.price)}</span>, {spice[dish.spice_level]?.toLowerCase()}
            {dish.allergens.length > 0 && `, contains ${dish.allergens.map(words).join(', ')}`}
          </p>
          {mine > 0 && <p className="pl-6 text-sm font-semibold text-leaf">You added {mine}</p>}
        </div>
        <button type="button" className="btn-quiet min-h-11 min-w-20" disabled={busy} onClick={onAdd} aria-label={`Add ${dish.name}, ${rupees(dish.price)}`}><Icon name="plus" size={16} />Add</button>
      </div>
      {failed && <p role="alert" className="mt-2 rounded-lg bg-chilli-soft px-3 py-2 text-[15px] text-chilli">{failed}</p>}
    </li>
  )
}

export function GuestPage({ token }: { token: string }) {
  const storeKey = `twiggy:guest:${token.slice(0, 12)}`
  const [guest, setGuest] = useState<Guest>(() => {
    try { return JSON.parse(sessionStorage.getItem(storeKey) ?? '') as Guest } catch { return { name: '', avoid: [] } }
  })
  const [editing, setEditing] = useState(!guest.name)
  const [allergens, setAllergens] = useState<string[]>([])
  const [view, setView] = useState<GuestView | null>(null)
  const [ended, setEnded] = useState(false)
  const [offline, setOffline] = useState('')
  const [adding, setAdding] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ dish: string; message: string } | null>(null)
  const path = `/api/group/${encodeURIComponent(token)}`
  const busy = useRef(false)

  const fail = useCallback((err: unknown): string => {
    if (err instanceof ApiError && err.status === 404) setEnded(true)
    return (err as Error).message
  }, [])
  const load = useCallback(async () => {
    const query = new URLSearchParams(guest.avoid.map((a) => ['avoid', a]))
    try {
      const next = await api<GuestView>(`${path}?${query}`)
      if (!busy.current) setView(next)
      setOffline('')
    } catch (err) {
      setOffline(fail(err))
    }
  }, [path, guest.avoid, fail])

  useEffect(() => { document.title = 'Group order | Twiggy Genie' }, [])
  useEffect(() => { api<Meta>('/api/meta').then((m) => setAllergens([...m.allergens, 'fish'])).catch(() => undefined) }, [])
  useEffect(() => {
    if (ended) return
    void load()
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !busy.current) void load() }, POLL_MS)
    return () => clearInterval(timer)
  }, [load, ended])

  const save = (next: Guest) => {
    setGuest(next)
    setEditing(false)
    setFailed(null)
    try { sessionStorage.setItem(storeKey, JSON.stringify(next)) } catch { /* Only means asking again after a reload. */ }
  }
  const add = async (dish: GuestDish) => {
    busy.current = true
    setAdding(dish.id)
    setFailed(null)
    try {
      setView(await api<GuestView>(`${path}/items`, 'POST', { guest_name: guest.name, dish_id: dish.id, quantity: 1, avoid_allergens: guest.avoid }))
    } catch (err) {
      setFailed({ dish: dish.id, message: fail(err) })
    }
    busy.current = false
    setAdding(null)
  }

  if (ended) {
    return (
      <Frame>
        <div className="mx-auto max-w-md py-12 text-center">
          <h1 className="text-2xl font-bold">This group order has ended</h1>
          <p className="mt-2 mb-6 text-mute">It was ordered, closed or has expired, or the link is incomplete. Ask your friend for a new one.</p>
          <a className="btn-main min-h-11" href="/">Order for yourself</a>
        </div>
      </Frame>
    )
  }
  if (!view) {
    return (
      <Frame>
        {offline
          ? <div className="py-12 text-center"><p role="alert" className="mb-4">{offline}</p><button type="button" className="btn-main" onClick={load}>Try again</button></div>
          : <p className="pulse py-12 text-center text-mute">Loading the group order…</p>}
      </Frame>
    )
  }

  const mine = (id: string) => view.items.find((l) => l.dish_id === id)?.added_by.find((s) => s.name === guest.name)?.quantity ?? 0
  const count = view.items.reduce((n, l) => n + l.quantity, 0)
  return (
    <Frame>
      <h1 className="text-2xl leading-tight font-bold sm:text-3xl">Add your dishes to {view.host_name}’s order</h1>
      <p className="mt-1 text-mute">From {view.restaurant_name}, {view.cuisine}. {view.host_name} places the order at the end. Open until {clock(view.expires_at)}.</p>
      {offline && <p role="alert" className="mt-4 rounded-lg bg-chilli-soft px-3 py-2 text-chilli">{offline}</p>}

      {editing ? <GuestForm guest={guest} allergens={allergens} onDone={save} /> : (
        <div className="mt-5 grid items-start gap-6 lg:grid-cols-[1fr_21rem]">
          <section aria-label="Dishes">
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <p className="text-[15px]">Adding as <b>{guest.name}</b>{guest.avoid.length > 0 && <span className="text-chilli">, no {guest.avoid.map(words).join(', ')}</span>}</p>
              <button type="button" className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-leaf hover:underline" onClick={() => setEditing(true)}><Icon name="edit" size={16} />Change</button>
            </div>
            {view.notes.map((n) => <p key={n} className="my-2 rounded-lg bg-haldi-soft px-3 py-2 text-[15px] text-haldi-ink">{n}</p>)}
            {view.dishes.length === 0 ? <p className="py-6 text-mute">No dishes are available for this group order right now.</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line bg-panel px-4">
                {view.dishes.map((d) => (
                  <DishRow key={d.id} dish={d} mine={mine(d.id)} busy={adding !== null} failed={failed?.dish === d.id ? failed.message : undefined} onAdd={() => add(d)} />
                ))}
              </ul>
            )}
          </section>
          <section id="shared-cart" aria-label="Shared cart" className="ticket space-y-3 px-5 pt-4 pb-7 lg:sticky lg:top-6">
            <h2 className="text-xl font-bold">Shared cart</h2>
            <ul className="divide-y divide-line" aria-live="polite">
              {view.items.map((l) => (
                <li key={l.dish_id} className="py-2">
                  <div className="flex justify-between gap-3"><span><span className="num text-mute">{l.quantity} ×</span> {l.name}</span><span className="num font-semibold">{rupees(l.line_total)}</span></div>
                  <p className="text-sm text-mute">{addedBy(l, view.host_name) || view.host_name}</p>
                </li>
              ))}
            </ul>
            <TicketTotal total={view.total} />
            <p className="text-sm text-mute">Added something by mistake? Ask {view.host_name} to remove it.</p>
          </section>
          <a href="#shared-cart" className="sticky bottom-3 flex min-h-12 items-center justify-between rounded-lg bg-haldi px-4 font-semibold text-on-haldi lg:hidden">
            <span className="flex items-center gap-2"><Icon name="bag" />Shared cart, {count} {count === 1 ? 'dish' : 'dishes'}</span><span className="num">{rupees(view.total)}</span>
          </a>
        </div>
      )}
    </Frame>
  )
}
