import { useState } from 'react'
import type { Diet, Meta } from '../api'
import { photo } from '../food'
import { dietLabel, rupees, sentence } from '../format'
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

interface FieldsProps { value: ProfileDraft; meta: Meta; onChange: (v: ProfileDraft) => void }

// Small drawings of what people react to. Anything else gets its first letter.
const drawings: [RegExp, string][] = [
  [/peanut|groundnut/, 'M9.600 3.200c2.900 0 4.300 2.100 3.900 4.400-.3 1.700.2 2.700 1.500 3.700 2.500 1.900 3 5.100 1 7.300s-5.900 2.300-7.700-.2c-1.600-2.300-1.200-4.700-.5-6.600.4-1.200.2-2-.5-3.200C5.900 6 7 3.200 9.600 3.200ZM10 7.500v.01M11 13.500v.01M13 16.500v.01M10.500 17.500v.01'],
  [/nut|almond|cashew/, 'M12 3c4 4 6 7.500 6 11a6 6 0 0 1-12 0c0-3.500 2-7 6-11ZM12 8v9M9.500 12v3.500M14.500 12v3.500'],
  [/dairy|milk|lactose/, 'M6.500 3h11L16 21H8L6.500 3ZM7.100 10c2.400-1.700 4 1.600 9.800 0'],
  [/gluten|wheat/, 'M12 21.500V8M12 8c-2-1.200-2-3.800 0-5.500 2 1.700 2 4.300 0 5.500ZM12 13c-3 0-4.200-1.600-4.200-4.200C10.500 8.800 12 10.400 12 13ZM12 13c3 0 4.200-1.600 4.200-4.200C13.500 8.800 12 10.400 12 13ZM12 18c-3 0-4.200-1.600-4.200-4.200 2.700 0 4.200 1.600 4.200 4.200ZM12 18c3 0 4.200-1.600 4.200-4.200-2.700 0-4.200 1.600-4.200 4.200Z'],
  [/soy/, 'M4 17.500C3.500 9.500 9.500 4 20 4c.3 9.500-5 15.500-13 15.500-1.900 0-2.900-.6-3-2ZM8.500 15.200a1.200 1.200 0 1 0 0-.01M12 11.700a1.200 1.200 0 1 0 0-.01M15.500 8.200a1.200 1.200 0 1 0 0-.01'],
  [/egg/, 'M12 3c3.600 0 6.500 5.600 6.500 10.500a6.500 6.500 0 0 1-13 0C5.500 8.600 8.400 3 12 3ZM9 12.500c.2-2 .9-3.600 2-4.700'],
  [/shell|prawn|crab|crustacean/, 'M17.500 5.500C10.500 4.500 5.500 8 5.500 13.500c0 3.500 2.500 6 5.700 6 1.700 0 2.800-1.100 2.800-2.500 0-1.300-1-2.200-2.300-2.200M17.500 5.500 20.500 3M17.500 5.500l3.500 1M8.700 8l2.600 2.700M5.900 12l3.300 1.100M7.300 17.500l2.300-2.200'],
  [/fish/, 'M3 12c3-4.500 8.200-6 12.200-3.300L20.500 5v14l-5.300-3.700C11.200 18 6 16.500 3 12ZM8 11v.01'],
  [/sesame|til/, 'M8 5.500c1.500 1.100 1.500 3.200 0 4.300-1.500-1.100-1.500-3.200 0-4.300ZM15.500 4.500c1.500 1.100 1.500 3.200 0 4.300-1.500-1.100-1.500-3.200 0-4.300ZM12 11c1.500 1.100 1.500 3.200 0 4.300-1.500-1.100-1.500-3.200 0-4.300ZM17.500 13c1.500 1.100 1.500 3.200 0 4.300-1.500-1.100-1.500-3.200 0-4.300ZM6.500 14.500c1.500 1.100 1.500 3.200 0 4.300-1.500-1.100-1.500-3.200 0-4.300Z'],
]
const drawingOf = (allergen: string) => drawings.find(([name]) => name.test(allergen.toLowerCase()))?.[1]

/** Allergies as chips to switch on and off. Shared with the page for friends. */
export function AllergyChips({ choices, chosen, onToggle }: { choices: string[]; chosen: string[]; onToggle: (a: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {choices.map((a) => {
        const on = chosen.includes(a)
        const drawing = drawingOf(a)
        return (
          <button
            key={a} type="button" aria-pressed={on} onClick={() => onToggle(a)}
            className={`chip py-1 pr-4 pl-1.5 text-[15px] ${on ? 'border-chilli! bg-chilli-soft! font-semibold text-chilli' : ''}`}
          >
            <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-full ${on ? 'bg-chilli text-panel' : 'bg-sunk text-brass'}`}>
              {on ? <Icon name="close" size={16} /> : drawing
                ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round"><path d={drawing} /></svg>
                : <span className="font-display text-lg leading-none uppercase">{a.charAt(0)}</span>}
            </span>
            {sentence(a)}
          </button>
        )
      })}
    </div>
  )
}

/** Name, city and address. */
export function AboutFields({ value, meta, onChange }: FieldsProps) {
  const [place, setPlace] = useState<'idle' | 'finding' | 'found' | 'failed'>('idle')
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch })
  const moveTo = (city: string) => { set({ city, lat: undefined, lng: undefined }); setPlace('idle') }
  const locate = () => {
    setPlace('finding')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { set({ lat: coords.latitude, lng: coords.longitude }); setPlace('found') },
      () => setPlace('failed'),
      { timeout: 10_000 },
    )
  }
  return (
    <>
      <div>
        <label className="label" htmlFor="p-name">Name</label>
        <input id="p-name" className="field" autoComplete="name" required maxLength={80} value={value.name} onChange={(e) => set({ name: e.target.value })} />
      </div>
      <fieldset>
        <legend className="label">City</legend>
        <div className="flex flex-wrap gap-2">
          {meta.cities.map((c) => (
            <label key={c} className="chip cursor-pointer px-4 text-[15px] has-checked:border-brass has-checked:bg-haldi-soft! has-checked:font-semibold has-checked:text-haldi-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-wine">
              <input type="radio" name="city" className="sr-only" checked={value.city === c} onChange={() => moveTo(c)} />
              {c}
            </label>
          ))}
        </div>
        {/* The browser fills a saved address into this one. People use the chips above. */}
        <select id="p-city" className="sr-only" tabIndex={-1} aria-hidden="true" autoComplete="address-level2" value={value.city} onChange={(e) => moveTo(e.target.value)}>
          {meta.cities.map((c) => <option key={c}>{c}</option>)}
        </select>
      </fieldset>
      <div>
        <label className="label" htmlFor="p-address">Delivery address</label>
        <input id="p-address" className="field" autoComplete="street-address" required minLength={3} maxLength={300} placeholder="Flat, building, street, area" value={value.address} onChange={(e) => set({ address: e.target.value })} />
        {'geolocation' in navigator && (
          <button type="button" className="mt-1 inline-flex min-h-11 items-center gap-2 text-left text-[15px] font-semibold text-leaf underline-offset-4 hover:underline" onClick={locate} disabled={place === 'finding'}>
            <Icon name={place === 'found' ? 'check' : 'pin'} size={18} className={place === 'finding' ? 'pulse' : ''} />
            {place === 'finding' ? 'Finding you…' : place === 'found' ? 'Location added' : 'Use my location for delivery times'}
          </button>
        )}
        {place === 'failed' && <p className="text-sm text-mute" role="status">Could not get your location. Times will be measured from the city centre.</p>}
      </div>
    </>
  )
}

const plates: Record<Diet, { picture: string; note: string }> = {
  veg: { picture: 'paneer', note: 'No meat, fish or egg' },
  jain: { picture: 'thali', note: 'No onion, garlic or roots' },
  eggetarian: { picture: 'rice', note: 'Egg is fine, no meat' },
  nonveg: { picture: 'tandoor', note: 'Meat and fish too' },
}

/** Diet, allergies and budget: what Genie checks on every order. */
export function TasteFields({ value, meta, onChange }: FieldsProps) {
  const [other, setOther] = useState('')
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch })
  const toggle = (a: string) =>
    set({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] })
  const addOther = () => {
    const a = other.trim().toLowerCase()
    if (a && !value.allergens.includes(a)) set({ allergens: [...value.allergens, a] })
    setOther('')
  }
  const choices = [...meta.allergens, ...value.allergens.filter((a) => !meta.allergens.includes(a))]
  const most = Math.max(2000, value.budget)
  const filled = ((Math.max(value.budget, 50) - 50) / (most - 50)) * 100

  return (
    <>
      <fieldset>
        <legend className="label">What do you eat?</legend>
        <div className="grid grid-cols-2 gap-2.5">
          {(meta.diets as Diet[]).map((d) => (
            <label key={d} className="group cut block cursor-pointer bg-line p-[1.5px] transition-colors [--cut:10px] hover:bg-brass has-checked:bg-leaf has-focus-visible:outline-2 has-focus-visible:-outline-offset-4 has-focus-visible:outline-wine">
              <input type="radio" name="diet" className="sr-only" checked={value.diet === d} onChange={() => set({ diet: d })} />
              <span className="cut flex h-full items-center gap-2.5 bg-panel pr-1.5 transition-colors [--cut:9.5px] group-has-checked:bg-leaf-soft">
                <span className="relative shrink-0 self-stretch">
                  <img src={photo(plates[d]?.picture ?? 'thali', 'thumb')} alt="" width={160} height={160} loading="lazy" decoding="async" className="h-full min-h-19 w-15 object-cover transition-[filter] duration-200 group-not-has-checked:saturate-[0.7] sm:w-17" />
                  <span className="absolute right-1 bottom-1"><DietMark diet={d} /></span>
                </span>
                <span className="min-w-0 py-1.5 leading-tight">
                  <span className="block font-bold">{dietLabel[d] ?? d}</span>
                  <span className="mt-0.5 block text-sm leading-[1.2] text-mute">{plates[d]?.note}</span>
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Any allergies?</legend>
        <AllergyChips choices={choices} chosen={value.allergens} onToggle={toggle} />
        <div className="mt-2.5 flex gap-2">
          <input
            aria-label="Another allergy" className="field min-h-11" placeholder="Another one, such as fish" value={other} maxLength={40}
            onChange={(e) => setOther(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOther() } }}
          />
          <button type="button" className="btn-quiet" onClick={addOther} disabled={!other.trim()}>Add</button>
        </div>
        <p className="mt-1.5 text-sm text-mute">Genie can never add a dish labelled with these.</p>
      </fieldset>
      <div>
        <div className="flex items-end justify-between gap-4">
          <label className="label" htmlFor="p-budget">Usual budget per order</label>
          <span className="flex items-baseline border-b-2 border-line font-display text-[2rem] leading-none focus-within:border-wine">
            <span aria-hidden="true">₹</span>
            <input
              id="p-budget" type="number" inputMode="numeric" required min={50} max={20000} step={1} value={value.budget || ''} onChange={(e) => set({ budget: Number(e.target.value) })}
              style={{ width: `${Math.max(3, String(value.budget || '').length) * 0.6 + 0.1}em` }}
              className="min-h-11 bg-transparent pl-0.5 text-left outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            />
          </span>
        </div>
        <input
          type="range" aria-label="Budget slider" aria-valuetext={rupees(value.budget || 0)} min={50} max={most} step={50} value={value.budget || 50} onChange={(e) => set({ budget: Number(e.target.value) })}
          style={{ '--track': `linear-gradient(90deg, var(--haldi) ${filled}%, var(--sunk) ${filled}%)` } as React.CSSProperties}
          className="mt-1 h-11 w-full cursor-pointer appearance-none bg-transparent [&::-moz-range-thumb]:size-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[3px] [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-panel [&::-moz-range-thumb]:bg-wine [&::-moz-range-track]:h-2 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:[background:var(--track)] [&::-webkit-slider-runnable-track]:h-2 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:shadow-[inset_0_0_0_1px_var(--line)] [&::-webkit-slider-runnable-track]:[background:var(--track)] [&::-webkit-slider-thumb]:-mt-2.5 [&::-webkit-slider-thumb]:size-7 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-panel [&::-webkit-slider-thumb]:bg-wine [&::-webkit-slider-thumb]:shadow-[0_1px_5px_rgb(0_0_0/0.35)]"
        />
      </div>
    </>
  )
}

export function ProfileFields(props: FieldsProps) {
  return (
    <div className="space-y-6">
      <AboutFields {...props} />
      <TasteFields {...props} />
    </div>
  )
}
