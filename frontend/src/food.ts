// Which photo fits which dish. The menus use 46 dish names in 8 cuisines, so a short list covers all of them.
// Photos: Unsplash licence, credits in public/food/CREDITS.md. They show the kind of dish, not the restaurant's own plate.

/** Photos that also exist as a full-screen background. */
export const SCENES = ['thali', 'biryani', 'dosa', 'idli', 'curry', 'tandoor', 'street', 'noodles', 'paneer', 'seafood', 'sweet', 'salad', 'spice'] as const
export type Scene = (typeof SCENES)[number]

// The first match wins, so the narrow names come first. [words, photo, background]
const DISHES: [RegExp, string, Scene][] = [
  [/(chicken|mutton|egg).*biryani|biryani.*(chicken|mutton|egg)/i, 'biryani-plate', 'biryani'],
  [/biryani/i, 'biryani', 'biryani'],
  [/dosa/i, 'dosa', 'dosa'],
  [/vada pav|dabeli|chole|bhature|paratha|samosa/i, 'plates', 'street'],
  [/\bpav\b|bhaji/i, 'street', 'street'],
  [/idli|sambar/i, 'idli', 'idli'],
  [/vada|upma|south indian|breakfast|nashta/i, 'vada', 'idli'],
  [/sprout|chaat|bhel|pani ?puri|golgappa|street|snack/i, 'chaat', 'street'],
  [/paneer tikka|chilli paneer|tikka/i, 'tikka', 'tandoor'],
  [/paneer/i, 'paneer', 'paneer'],
  [/manchurian|kung pao/i, 'kungpao', 'noodles'],
  [/rice|khichdi|pulao/i, 'rice', 'noodles'],
  [/noodle|hakka|chinese|schezwan/i, 'noodles', 'noodles'],
  [/prawn|shrimp|crab/i, 'prawn', 'seafood'],
  [/fish|seafood/i, 'seafood', 'seafood'],
  [/salad|quinoa|healthy|light/i, 'salad', 'salad'],
  [/kathi|roll|wrap/i, 'rolls', 'tandoor'],
  [/grilled|tandoor|kebab/i, 'tandoor', 'tandoor'],
  [/brownie|chocolate|cake/i, 'brownie', 'sweet'],
  [/custard/i, 'custard', 'sweet'],
  [/rasmalai|chikki|halwa/i, 'halwa', 'sweet'],
  [/gulab|jamun|sweet|dessert|meetha|mithai/i, 'sweet', 'sweet'],
  [/thali|north indian|dal|lunch|dinner/i, 'thali', 'thali'],
  [/rogan|mutton/i, 'mutton', 'curry'],
  [/chettinad/i, 'chicken', 'curry'],
  [/curry|masala|chicken/i, 'curry', 'curry'],
  [/spicy|teekha|chilli/i, 'chicken', 'spice'],
]

const WITH_MEAT: Scene[] = ['curry', 'tandoor', 'seafood']
/** The backgrounds for one person: nobody who avoids meat sees any on their table. */
export const scenesFor = (diet: string) => (diet === 'nonveg' ? [...SCENES] : SCENES.filter((s) => !WITH_MEAT.includes(s)))

export const photoFor = (dish: string) => DISHES.find(([words]) => words.test(dish))?.[1] ?? 'thali'
/** The background that fits what is being talked about, or null when no food is mentioned. */
export const sceneFor = (text: string): Scene | null => DISHES.find(([words]) => words.test(text))?.[2] ?? null
export const photo = (key: string, size: 'tile' | 'thumb') => `/food/${key}-${size}.webp`

export function sceneNow(hour = new Date().getHours()): Scene {
  return hour >= 5 && hour < 11 ? 'idli' : hour < 16 && hour >= 11 ? 'thali' : hour >= 16 && hour < 19 ? 'street' : hour >= 19 && hour < 23 ? 'biryani' : 'sweet'
}
