import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, api, type GuestDish, type GuestView, type Meta } from '../api'
import { sceneFor, type Scene } from '../food'
import { clock, rupees, words } from '../format'
import { Backdrop } from './Backdrop'
import { Flourish, Note } from './Dialog'
import { Food } from './Food'
import { Genie } from './Genie'
import { Seal } from './GroupShare'
import { DietMark, Icon, Logo } from './Icon'
import { AllergyChips } from './ProfileFields'

interface Guest { name: string; avoid: string[] }

const POLL_MS = 5000
const vegLabel: Record<string, string> = { veg: 'Veg', egg: 'Contains egg', nonveg: 'Non-veg' }
const spice = ['Not spicy', 'Mild', 'Mild', 'Medium spicy', 'Spicy', 'Very spicy']

function Frame({ scene = 'thali', children }: { scene?: Scene; children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <Backdrop scene={scene} />
      <header className="flex items-center gap-3 px-4 pt-4 font-display text-xl sm:px-8 sm:pt-6"><Logo size={34} />Twiggy Genie</header>
      <main className="mx-auto max-w-6xl px-3 pt-6 pb-8 sm:px-8 sm:pt-8">{children}</main>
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
    <form onSubmit={submit} className="paper rise mt-6 max-w-xl space-y-5 px-6 pt-7 pb-7 [--cut:20px] sm:px-9 sm:pt-8 sm:pb-9">
      <div>
        <h2 className="font-display text-[1.75rem] leading-tight">Pull up a chair</h2>
        <Flourish className="mt-2" />
      </div>
      <div>
        <label className="label" htmlFor="guest-name">Your name</label>
        <input id="guest-name" className="field" required maxLength={40} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
        <p className="mt-1 text-sm text-mute">Shown next to the dishes you add.</p>
      </div>
      <fieldset>
        <legend className="label">Any allergies? (optional)</legend>
        <AllergyChips choices={allergens} chosen={avoid} onToggle={toggle} />
        <p className="mt-2 text-sm text-mute">Dishes labelled with these are left out.</p>
      </fieldset>
      <button className="btn-main min-h-13 w-full text-lg">See the dishes</button>
    </form>
  )
}

function Chillies({ level }: { level: number }) {
  if (level < 1) return <span>Not spicy</span>
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className="inline-flex text-chilli">{Array.from({ length: Math.min(level, 5) }, (_, i) => <Icon key={i} name="chilli" size={15} className="-mr-1 last:mr-0" />)}</span>
      {spice[level] ?? 'Spicy'}
    </span>
  )
}

function DishRow({ dish, mine, busy, adding, failed, onAdd }: { dish: GuestDish; mine: number; busy: boolean; adding: boolean; failed?: string; onAdd: () => void }) {
  return (
    <li className="py-3.5">
      <div className="flex items-center gap-3.5 sm:gap-4">
        <Food name={dish.name} className="cut size-22 [--cut:11px] sm:size-24" />
        <div className="min-w-0 flex-1">
          <p className="flex items-start gap-2 text-[17px] leading-snug font-bold">
            <span className="mt-[3px]"><DietMark diet={dish.veg_type === 'egg' ? 'eggetarian' : dish.veg_type} /></span>
            <span><span className="sr-only">{vegLabel[dish.veg_type]}, </span>{dish.name}</span>
          </p>
          <p className="num mt-0.5 font-display text-xl leading-tight">{rupees(dish.price)}</p>
          <p className="mt-0.5 text-sm leading-snug text-mute"><Chillies level={dish.spice_level} /></p>
          {dish.allergens.length > 0 && <p className="text-sm leading-snug text-mute">Contains {dish.allergens.map(words).join(', ')}</p>}
        </div>
        <button type="button" className="group flex shrink-0 flex-col items-center gap-0.5 disabled:opacity-60" disabled={busy} onClick={onAdd} aria-label={`Add ${dish.name}, ${rupees(dish.price)}`}>
          <span className="relative grid size-12 place-items-center rounded-full bg-haldi text-on-haldi ring-1 ring-haldi ring-offset-3 ring-offset-panel transition-transform group-enabled:group-hover:scale-105 group-enabled:group-active:scale-95">
            <Icon name="plus" size={22} className={adding ? 'pulse' : ''} />
          </span>
          <span aria-hidden="true" className={`mt-1 min-h-5 text-sm leading-5 font-semibold ${mine > 0 ? 'text-leaf' : 'text-mute'}`}>{mine > 0 ? `You: ${mine}` : 'Add'}</span>
        </button>
      </div>
      {mine > 0 && <p className="sr-only">You added {mine}</p>}
      {failed && <Note tone="error" className="mt-3">{failed}</Note>}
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
        <div className="paper rise mx-auto mt-[8dvh] max-w-md px-7 pt-8 pb-9 text-center [--cut:20px]">
          <div className="mx-auto size-32"><Genie mood="idle" size={128} className="h-full w-full" /></div>
          <h1 className="mt-3 font-display text-[1.75rem] leading-tight">This group order has ended</h1>
          <p className="mt-2 mb-6 text-mute">It was ordered, closed or has expired, or the link is incomplete. Ask your friend for a new one.</p>
          <a className="btn-main min-h-12" href="/">Order for yourself</a>
        </div>
      </Frame>
    )
  }
  if (!view) {
    return (
      <Frame>
        <div className="paper rise mx-auto mt-[8dvh] max-w-md px-7 pt-8 pb-9 text-center [--cut:20px]">
          <div className="mx-auto size-32"><Genie mood={offline ? 'idle' : 'thinking'} size={128} className="h-full w-full" /></div>
          {offline
            ? <><p role="alert" className="mt-3 mb-5 text-lg">{offline}</p><button type="button" className="btn-main" onClick={load}>Try again</button></>
            : <p role="status" className="pulse mt-3 text-lg text-mute">Loading the group order…</p>}
        </div>
      </Frame>
    )
  }

  const mine = (id: string) => view.items.find((l) => l.dish_id === id)?.added_by.find((s) => s.name === guest.name)?.quantity ?? 0
  const count = view.items.reduce((n, l) => n + l.quantity, 0)
  const toggle = (a: string) => save({ ...guest, avoid: guest.avoid.includes(a) ? guest.avoid.filter((x) => x !== a) : [...guest.avoid, a] })
  return (
    <Frame scene={sceneFor(view.cuisine) ?? 'thali'}>
      <h1 className="px-1 [text-shadow:0_2px_24px_rgb(12_5_6/0.8)]">
        <span className="block text-lg font-semibold sm:text-xl">Add your dishes to {view.host_name}’s order</span>
        <span className="sr-only"> from </span>
        <span className="mt-1 block font-display text-[2.75rem] leading-[1.05] sm:text-6xl">{view.restaurant_name}</span>
      </h1>
      <p className="mt-3 max-w-xl px-1 text-ink [text-shadow:0_1px_12px_rgb(12_5_6/0.9)]">{view.cuisine}. {view.host_name} places the order at the end. Open until <span className="whitespace-nowrap">{clock(view.expires_at)}</span>.</p>
      {offline && <Note tone="error" className="mt-4 max-w-xl">{offline}</Note>}

      {editing ? <GuestForm guest={guest} allergens={allergens} onDone={save} /> : (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
          <section aria-label="Dishes" className="paper px-5 pt-6 pb-4 [--cut:20px] sm:px-8 sm:pt-7">
            <div className="flex items-center gap-3">
              <Seal name={guest.name} className="size-10 text-lg" />
              <p className="min-w-0 flex-1 leading-snug">Adding as <b className="break-words">{guest.name}</b></p>
              <button type="button" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-wine underline-offset-4 hover:underline" onClick={() => setEditing(true)}><Icon name="edit" size={16} />Change</button>
            </div>
            <details className="group mt-3 border-y border-line" open={guest.avoid.length > 0}>
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden">
                <span>{guest.avoid.length > 0 ? <>Leaving out <span className="text-chilli">{guest.avoid.map(words).join(', ')}</span></> : 'Leave out something you are allergic to'}</span>
                <Icon name="down" size={18} className="text-brass transition-transform group-open:rotate-180" />
              </summary>
              <div className="pb-4"><AllergyChips choices={allergens} chosen={guest.avoid} onToggle={toggle} /></div>
            </details>
            {view.notes.map((n) => <Note key={n} tone="info" live={false} className="mt-3">{n}</Note>)}
            {view.dishes.length === 0 ? <p className="py-10 text-center text-mute">No dishes are available for this group order right now.</p> : (
              <ul className="divide-y divide-line">
                {view.dishes.map((d) => (
                  <DishRow key={d.id} dish={d} mine={mine(d.id)} busy={adding !== null} adding={adding === d.id} failed={failed?.dish === d.id ? failed.message : undefined} onAdd={() => add(d)} />
                ))}
              </ul>
            )}
          </section>
          <section id="shared-cart" aria-label="Shared cart" className="paper ticket px-6 pt-6 pb-9 [mask-position:50%_0] [mask-repeat:repeat-x] [mask-size:12px_calc(100%+1px)] lg:sticky lg:top-6">
            <h2 className="font-display text-2xl">Shared cart</h2>
            <ul className="mt-2 divide-y divide-line border-y border-line" aria-live="polite">
              {view.items.map((l) => {
                const people = l.host_quantity > 0 || l.added_by.length === 0 ? [{ name: view.host_name, quantity: l.host_quantity || l.quantity }, ...l.added_by] : l.added_by
                return (
                  <li key={l.dish_id} className="py-3">
                    <div className="flex items-end gap-2 leading-snug font-semibold"><span className="num self-start font-normal text-mute">{l.quantity} ×</span><span className="min-w-0">{l.name}</span><span className="leader" /><span className="num">{rupees(l.line_total)}</span></div>
                    <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-sm text-mute">
                      {people.map((p) => <span key={p.name} className="inline-flex items-center gap-1.5"><Seal name={p.name} className="size-6 text-xs" />{p.name === guest.name ? 'You' : p.name} {p.quantity}</span>)}
                    </p>
                  </li>
                )
              })}
              {view.items.length === 0 && <li className="py-4 text-mute">Nothing yet. Add the first dish.</li>}
            </ul>
            <div className="flex items-baseline justify-between pt-3"><span className="text-lg font-bold">Total</span><span className="num font-display text-[2rem] leading-none">{rupees(view.total)}</span></div>
            <p className="mt-3 text-sm text-mute">Added something by mistake? Ask {view.host_name} to remove it.</p>
          </section>
          <a href="#shared-cart" className="btn-main sticky bottom-3 z-10 min-h-14 justify-between! px-5 lg:hidden">
            <span className="flex items-center gap-2.5"><Icon name="bag" />Shared cart, {count} {count === 1 ? 'dish' : 'dishes'}</span><span className="num font-display text-xl">{rupees(view.total)}</span>
          </a>
        </div>
      )}
    </Frame>
  )
}
