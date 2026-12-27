import { useEffect, useState } from 'react'
import { api, type Cart, type DishPick, type OrderHistory, type SearchResult, type User } from '../api'
import { photo, photoFor } from '../food'
import { DishRow, type AddDish } from './DishCards'
import { Icon } from './Icon'
import { Frame } from './Ticket'

function starters(user: User, usual: OrderHistory['usual']): { eyebrow: string; heading: string; prompts: string[] } {
  const hour = new Date().getHours()
  const limit = user.budget
  const [eyebrow, heading, meal] =
    hour >= 5 && hour < 11 ? ['नाश्ता तैयार है', 'Good morning. What’s for breakfast?', [`A light breakfast under ₹${limit}`, 'Idli or dosa, whichever is faster']]
    : hour >= 11 && hour < 16 ? ['दोपहर के खाने का वक़्त', 'What’s for lunch?', ['A filling lunch that arrives in 30 minutes', `A healthy lunch under ₹${limit}`]]
    : hour >= 16 && hour < 19 ? ['शाम की चटपटी भूख', 'Time for a snack?', ['Something crunchy for the evening', 'Street food for two under ₹400']]
    : hour >= 19 && hour < 23 ? ['रात के खाने का वक़्त', 'What’s for dinner?', [`Dinner for one under ₹${limit}`, 'Something spicy, but not too heavy']]
    : ['देर रात की भूख', 'Hungry this late?', ['The quickest thing you can get me', 'Something sweet to end the day']]
  return {
    eyebrow, heading,
    prompts: [...(usual ? [`My usual from ${usual.restaurant_name}`] : []), ...meal, 'Kuch teekha khana hai, ₹300 ke andar'],
  }
}

/** The name on the tile, and what tapping it asks Genie. Nobody who avoids meat and fish gets to see them here. */
const cuisines = (user: User): [string, string][] => [
  ['Biryani', 'Show me good biryani near me'],
  ['South Indian', 'Show me good South Indian food near me'],
  ['North Indian', 'Show me good North Indian food near me'],
  ['Chinese', 'Show me good Chinese food near me'],
  ['Street Food', 'Show me good street food near me'],
  user.diet === 'nonveg' ? ['Seafood', 'Show me good seafood near me'] : ['Paneer', 'Show me good paneer dishes near me'],
  ['Healthy', 'Show me something healthy near me'],
  ['Desserts', 'Show me good desserts near me'],
]

/** The best dish of every restaurant first, then their second best, without repeating a dish. */
function popular({ restaurants }: SearchResult, budget: number): DishPick[] {
  const picks = new Map<string, DishPick>()
  for (let place = 0; place < 3; place++) {
    for (const r of restaurants) {
      const d = r.dishes[place]
      if (d?.orderable && !picks.has(d.name)) picks.set(d.name, { ...d, dish_id: d.id, restaurant_name: r.name, over_budget: d.price > budget })
    }
  }
  return [...picks.values()].slice(0, 8)
}

interface Props { user: User; usual: OrderHistory['usual']; cart?: Cart | null; disabled: boolean; onSend: (message: string) => void; onAdd: AddDish }

export function HomeMenu({ user, usual, cart, disabled, onSend, onAdd }: Props) {
  const [dishes, setDishes] = useState<DishPick[] | null>(null)
  const eater = [user.diet, user.city, user.address, user.budget, ...user.allergens].join()
  useEffect(() => {
    let current = true
    setDishes(null)
    api<SearchResult>('/api/restaurants?sort_by=rating&limit=8')
      .then((found) => popular(found, user.budget))
      .catch(() => [])
      .then((found) => { if (current) setDishes(found) })
    return () => { current = false }
  }, [eater]) // eslint-disable-line react-hooks/exhaustive-deps

  const { eyebrow, heading, prompts } = starters(user, usual)
  return (
    <div className="space-y-8 pt-2 pb-4 sm:pt-6">
      <header className="text-center [text-shadow:0_2px_18px_var(--bg)]">
        <p lang="hi" className="eyebrow flex items-center justify-center gap-3"><span className="h-px w-10 bg-brass sm:w-16" />{eyebrow}<span className="h-px w-10 bg-brass sm:w-16" /></p>
        <h1 className="mt-1 font-display text-[2.600rem] leading-[1.08] sm:text-5xl xl:text-6xl">{heading}</h1>
        <p className="mx-auto mt-3 max-w-lg text-[17px] leading-snug text-balance">Pick a craving or tell Genie in your own words. You see the bill before anything is ordered.</p>
      </header>

      <ul aria-label="Cuisines" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3.5">
        {cuisines(user).map(([name, request]) => (
          <li key={name}>
            <button type="button" disabled={disabled} onClick={() => onSend(request)} className="cut group relative block aspect-[2/1] w-full overflow-hidden bg-panel [--cut:14px] focus-visible:-outline-offset-4 sm:aspect-[3/2]">
              <img src={photo(photoFor(name), 'tile')} alt="" width={400} height={300} decoding="async" className="size-full object-cover transition-transform duration-700 ease-out group-hover:scale-110" />
              <span className="absolute inset-0 bg-linear-to-t from-bg via-bg/50 via-45% to-transparent" />
              <Frame inset={5} corner={12} className="opacity-70 transition-opacity group-hover:opacity-100" />
              <span className="absolute inset-x-1 bottom-3.5 text-center font-display text-xl leading-none [text-shadow:0_1px_8px_var(--bg)] sm:bottom-4 sm:text-lg xl:text-[22px]">{name}</span>
            </button>
          </li>
        ))}
      </ul>

      {dishes?.length !== 0 && <DishRow large title="Popular near you now" dishes={dishes} cart={cart} disabled={disabled} onAdd={onAdd} />}

      <section aria-label="Ideas to start with">
        <h2 className="mb-3 font-display text-[26px] leading-tight [text-shadow:0_1px_12px_var(--bg)]">Or just say</h2>
        <ul className="flex flex-wrap gap-2.5">
          {prompts.map((p, i) => (
            <li key={p} className="max-w-full"><button type="button" className="chip" disabled={disabled} onClick={() => onSend(p)}>{usual && i === 0 && <Icon name="repeat" size={18} className="text-brass" />}{p}</button></li>
          ))}
        </ul>
      </section>
    </div>
  )
}
