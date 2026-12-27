import { useEffect, useRef, useState } from 'react'
import { ApiError, type Cart, type DishPick } from '../api'
import { photo, photoFor } from '../food'
import { rupees } from '../format'
import { DietMark, Icon } from './Icon'

/** Puts one plate in the cart. With replace, the cart is emptied first. Rejects when it did not work. */
export type AddDish = (dish: DishPick, replace?: boolean) => Promise<unknown>

const CARD = 'paper flex min-h-[21.5rem] w-60 flex-col'
const heat = ['', 'Mild', 'Medium hot', 'Very hot']
const kinds: Record<string, [mark: string, words: string]> = { veg: ['veg', 'Veg'], egg: ['eggetarian', 'Contains egg'], nonveg: ['nonveg', 'Non-veg'] }

interface CardProps { dish: DishPick; inCart?: boolean; disabled?: boolean; onAdd: AddDish }

export function DishCard({ dish, inCart, disabled, onAdd }: CardProps) {
  const [state, setState] = useState<'idle' | 'busy' | 'added' | 'other' | 'failed'>('idle')
  const [problem, setProblem] = useState('')
  const [mark, kind] = kinds[dish.veg_type] ?? kinds.veg
  const spice = Math.min(3, Math.ceil(dish.spice_level / 2))
  // The real cart decides when it is known, so a dish removed elsewhere can be added again.
  const added = inCart ?? state === 'added'
  const stuck = !added && (state === 'other' || state === 'failed')

  const add = async () => {
    if (state === 'busy' || added) return
    setState('busy')
    try {
      await onAdd(dish, state === 'other')
      setState('added')
    } catch (err) {
      const other = err instanceof ApiError && err.code === 'DIFFERENT_RESTAURANT'
      setProblem(other ? 'Your cart holds food from another restaurant.' : (err as Error).message)
      setState(other ? 'other' : 'failed')
    }
  }
  const label = added ? 'In your cart' : state === 'busy' ? 'Adding…' : state === 'other' ? 'Start a new cart' : state === 'failed' ? 'Try again' : 'Add'

  return (
    <article className={`${CARD} group`}>
      <div className="relative aspect-[3/2] overflow-hidden bg-sunk">
        <img src={photo(photoFor(dish.name), 'tile')} alt="" width={400} height={300} loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-700 ease-out group-hover:scale-107" />
        {dish.over_budget && !stuck && <p className="cut absolute bottom-2.5 left-3 bg-haldi-soft px-3 py-0.5 text-sm font-semibold text-haldi-ink [--cut:6px]">Over your budget</p>}
        {stuck && <p role="alert" className="rise absolute inset-x-0 bottom-0 bg-wine px-4 py-2 text-[15px] leading-snug text-on-wine">{problem}</p>}
      </div>
      <div className="flex flex-1 flex-col px-4 pt-3 pb-4">
        <h3 className="line-clamp-2 font-display text-[19px] leading-[1.2]">
          <span className="mr-1.5 inline-block translate-y-[2px]"><DietMark diet={mark} /><span className="sr-only">{kind}</span></span>{dish.name}
        </h3>
        <p className="mt-0.5 truncate text-[15px] text-mute">{dish.restaurant_name}</p>
        <p className="num mt-1 flex items-center gap-3 text-[15px]">
          <span className="flex items-center gap-1 font-semibold"><Icon name="star" size={15} className="fill-current text-brass" /><span className="sr-only">Rated</span>{dish.rating.toFixed(1)}</span>
          {dish.eta_minutes !== null && <span className="flex items-center gap-1"><Icon name="clock" size={15} className="text-brass" />{dish.eta_minutes} min</span>}
          {spice > 0 && <span className="ml-auto flex text-chilli"><span className="sr-only">{heat[spice]}</span>{Array.from({ length: spice }, (_, i) => <Icon key={i} name="chilli" size={16} className="-ml-1 fill-current" />)}</span>}
        </p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-2.5">
          {!stuck && <span className="num font-display text-[22px] leading-none">{rupees(dish.price)}</span>}
          <button
            type="button" onClick={add} disabled={disabled} aria-disabled={added || state === 'busy'} aria-label={added ? undefined : state === 'other' ? `${label} with ${dish.name}` : `${label} ${dish.name}`}
            className={`btn-quiet px-3.5 text-[15px] ${stuck ? 'w-full' : ''} ${added ? 'cursor-default text-leaf' : ''}`}
          >
            {(added || !stuck) && state !== 'busy' && <Icon name={added ? 'check' : 'plus'} size={17} />}{label}
          </button>
        </div>
        <span role="status" className="sr-only">{state === 'added' && added ? `${dish.name} is in your cart` : ''}</span>
      </div>
    </article>
  )
}

function Skeleton() {
  return (
    <div className={CARD}>
      <div className="aspect-[3/2] bg-sunk" />
      <div className="pulse flex flex-1 flex-col gap-2.5 px-4 pt-4 pb-4">
        <div className="h-5 w-4/5 bg-sunk" /><div className="h-4 w-3/5 bg-sunk" /><div className="h-4 w-2/3 bg-sunk" />
        <div className="mt-auto flex items-center justify-between"><div className="h-6 w-14 bg-sunk" /><div className="cut h-11 w-20 bg-sunk [--cut:10px]" /></div>
      </div>
    </div>
  )
}

interface RowProps { title: string; dishes: DishPick[] | null; cart?: Cart | null; disabled?: boolean; onAdd: AddDish; large?: boolean }

/** Dish cards side by side. While dishes is null it shows empty cards of the same size. */
export function DishRow({ title, dishes, cart, disabled, onAdd, large }: RowProps) {
  const row = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState({ start: true, end: true })
  const measure = () => {
    const el = row.current
    if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 })
  }
  useEffect(() => {
    if (!row.current) return
    const observer = new ResizeObserver(measure)
    observer.observe(row.current)
    measure()
    return () => observer.disconnect()
  }, [dishes])
  const move = (way: number) => row.current?.scrollBy({ left: way * row.current.clientWidth * 0.8 })

  return (
    <section aria-label={title} aria-busy={!dishes}>
      <div className="mb-2 flex min-h-11 items-center gap-1">
        <h2 className={`mr-auto font-display [text-shadow:0_1px_12px_var(--bg)] ${large ? 'text-[26px] leading-tight' : 'text-xl'}`}>{title}</h2>
        {!(edge.start && edge.end) && (
          <span className="flex max-sm:hidden">
            <button type="button" className="btn-icon text-ink" aria-label="Show earlier dishes" disabled={edge.start} onClick={() => move(-1)}><Icon name="chevron" className="rotate-180" /></button>
            <button type="button" className="btn-icon text-ink" aria-label="Show more dishes" disabled={edge.end} onClick={() => move(1)}><Icon name="chevron" /></button>
          </span>
        )}
      </div>
      <div
        ref={row} role="group" aria-label={`${title}, scroll sideways`} tabIndex={0} onScroll={measure}
        className="-mx-4 snap-x snap-proximity scroll-px-4 overflow-x-auto scroll-smooth px-4 pb-3 sm:mx-0 sm:scroll-px-0 sm:px-0"
        style={edge.end ? undefined : { maskImage: 'linear-gradient(to right, black calc(100% - 3.500rem), transparent)' }}
      >
        <ul className="flex w-max gap-3.5" aria-hidden={dishes ? undefined : true}>
          {dishes
            ? dishes.map((d) => <li key={d.dish_id} className="flex snap-start"><DishCard dish={d} disabled={disabled} onAdd={onAdd} inCart={cart?.items.some((i) => i.dish_id === d.dish_id)} /></li>)
            : [0, 1, 2, 3, 4].map((n) => <li key={n} className="flex"><Skeleton /></li>)}
        </ul>
      </div>
    </section>
  )
}
