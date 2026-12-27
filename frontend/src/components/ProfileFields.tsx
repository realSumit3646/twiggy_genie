import { useState } from 'react'
import type { Diet, Meta } from '../api'
import { dietLabel, sentence } from '../format'
import { DietMark, Icon } from './Icon'

export interface ProfileDraft {
  name: string
  city: string
  address: string
  diet: Diet
  allergens: string[]
  budget: number
  lat?: number
  lng?: number
}

export function ProfileFields({ value, meta, onChange }: { value: ProfileDraft; meta: Meta; onChange: (v: ProfileDraft) => void }) {
  const [place, setPlace] = useState<'idle' | 'finding' | 'found' | 'failed'>('idle')
  const [other, setOther] = useState('')
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch })
  const toggle = (a: string) =>
    set({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] })
  const addOther = () => {
    const a = other.trim().toLowerCase()
    if (a && !value.allergens.includes(a)) set({ allergens: [...value.allergens, a] })
    setOther('')
  }
  const locate = () => {
    setPlace('finding')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { set({ lat: coords.latitude, lng: coords.longitude }); setPlace('found') },
      () => setPlace('failed'),
      { timeout: 10_000 },
    )
  }
  const choices = [...meta.allergens, ...value.allergens.filter((a) => !meta.allergens.includes(a))]

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="p-name">Name</label>
          <input id="p-name" className="field" autoComplete="name" required maxLength={80} value={value.name} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="p-city">City</label>
          <select id="p-city" className="field" value={value.city} onChange={(e) => { set({ city: e.target.value, lat: undefined, lng: undefined }); setPlace('idle') }}>
            {meta.cities.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="p-address">Delivery address</label>
        <input id="p-address" className="field" autoComplete="street-address" required minLength={3} maxLength={300} placeholder="Flat, building, street, area" value={value.address} onChange={(e) => set({ address: e.target.value })} />
        {'geolocation' in navigator && (
          <button type="button" className="mt-1.5 inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-leaf hover:underline" onClick={locate} disabled={place === 'finding'}>
            <Icon name="pin" size={16} />
            {place === 'finding' ? 'Finding you…' : place === 'found' ? 'Location added' : 'Use my location for delivery times'}
          </button>
        )}
        {place === 'failed' && <p className="text-sm text-mute" role="status">Could not get your location. Times will be measured from the city centre.</p>}
      </div>
      <fieldset>
        <legend className="label">What do you eat?</legend>
        <div className="grid grid-cols-2 gap-2">
          {(meta.diets as Diet[]).map((d) => (
            <label key={d} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 has-checked:border-leaf has-checked:bg-leaf-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-leaf">
              <input type="radio" name="diet" className="sr-only" checked={value.diet === d} onChange={() => set({ diet: d })} />
              <DietMark diet={d} /> {dietLabel[d] ?? d}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Allergies</legend>
        <div className="flex flex-wrap gap-2">
          {choices.map((a) => {
            const on = value.allergens.includes(a)
            return (
              <button
                key={a} type="button" aria-pressed={on} onClick={() => toggle(a)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm ${on ? 'border-chilli bg-chilli-soft font-semibold text-chilli' : 'border-line hover:bg-sunk'}`}
              >
                {on && <Icon name="check" size={14} />}{sentence(a)}
              </button>
            )
          })}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            aria-label="Another allergy" className="field min-h-10" placeholder="Another allergy, such as fish" value={other} maxLength={40}
            onChange={(e) => setOther(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOther() } }}
          />
          <button type="button" className="btn-quiet" onClick={addOther} disabled={!other.trim()}>Add</button>
        </div>
        <p className="mt-1.5 text-sm text-mute">Genie can never add a dish labelled with these.</p>
      </fieldset>
      <div>
        <label className="label" htmlFor="p-budget">Usual budget per order (₹)</label>
        <input id="p-budget" className="field" type="number" inputMode="numeric" required min={50} max={20000} step={1} value={value.budget || ''} onChange={(e) => set({ budget: Number(e.target.value) })} />
      </div>
    </div>
  )
}
