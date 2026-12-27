import { rupees, sentence } from '../format'
import type { Step } from '../useChat'
import { Icon, type IconName } from './Icon'

const labels: Record<string, [icon: IconName, doing: string, done: string]> = {
  search_restaurants: ['search', 'Looking through the kitchens near you', 'Looked through the kitchens near you'],
  get_menu: ['chat', 'Reading the menu', 'Read the menu'],
  add_to_cart: ['bag', 'Adding it to your cart', 'Added it to your cart'],
  update_cart_item: ['edit', 'Changing your cart', 'Changed your cart'],
  view_cart: ['bag', 'Checking your cart', 'Checked your cart'],
  preview_order: ['edit', 'Writing up the bill', 'Wrote up the bill'],
  place_order: ['lamp', 'Sending your order to the kitchen', 'Sent your order to the kitchen'],
  track_order: ['pin', 'Asking where your food is', 'Asked where your food is'],
  cancel_order: ['close', 'Cancelling the order', 'Cancelled the order'],
  order_history: ['repeat', 'Looking at your past orders', 'Looked at your past orders'],
}
const blocked: Record<string, string> = {
  ALLERGEN_BLOCKED: 'Kept off your plate: allergy',
  DIET_BLOCKED: 'Kept off your plate: diet',
  RESTAURANT_CLOSED: 'That kitchen is closed',
  SECOND_CONFIRMATION_REQUIRED: 'Held for a second yes',
}

function hint(args: Step['args']): string {
  const bits: string[] = []
  for (const key of ['query', 'dish', 'cuisine']) if (typeof args[key] === 'string' && args[key]) bits.push(String(args[key]))
  if (typeof args.max_price === 'number') bits.push(`up to ${rupees(args.max_price)}`)
  if (typeof args.max_total === 'number') bits.push(`limit ${rupees(args.max_total)}`)
  if (typeof args.max_eta_minutes === 'number') bits.push(`within ${args.max_eta_minutes} min`)
  if (typeof args.quantity === 'number') bits.push(`quantity ${args.quantity}`)
  return bits.join(', ')
}

/** What Genie did in the kitchen, one line per tool call. Each line opens to the tool, its arguments and its result. */
export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul aria-label="What Genie did" className="cut max-w-[38rem] bg-panel/90 px-3 py-1 text-[15px] [--cut:9px]">
      {steps.map((step, i) => {
        const [icon, doing, done] = labels[step.name] ?? ['lamp', sentence(step.name), sentence(step.name)]
        const title = step.state === 'running' ? doing : step.state === 'ok' ? done : (blocked[step.errorCode ?? ''] ?? `${doing} did not work`)
        const detail = hint(step.args)
        return (
          <li key={step.id} className="rise relative">
            {i < steps.length - 1 && <span aria-hidden="true" className="absolute top-9 -bottom-2 left-3.5 w-px bg-line" />}
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 py-1 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
                <span className={`relative grid size-7 shrink-0 place-items-center rounded-full ${step.state === 'failed' ? 'bg-chilli-soft text-chilli' : 'bg-sunk text-brass'}`}><Icon name={step.state === 'failed' ? 'shield' : icon} size={16} /></span>
                <span className="min-w-0 flex-1 leading-snug">
                  <span className={step.state === 'failed' ? 'text-chilli' : ''}>{title}</span>
                  {detail && <span className="text-mute">, {detail}</span>}
                </span>
                {step.state === 'running' ? <span className="pulse mr-1 size-2 shrink-0 rounded-full bg-haldi" /> : step.state === 'ok' && <Icon name="check" size={17} className="text-leaf" />}
                <Icon name="chevron" size={14} className="text-mute transition-transform group-open:rotate-90" />
              </summary>
              <div className="mb-2 ml-9.5 space-y-2 bg-sunk p-3 text-sm">
                <p><b>Tool</b> <code>{step.name}</code></p>
                {Object.keys(step.args).length > 0 && <pre className="overflow-x-auto font-mono break-words whitespace-pre-wrap">{JSON.stringify(step.args, null, 2)}</pre>}
                {step.summary && <p className="break-words"><b>Result</b> {step.summary}</p>}
              </div>
            </details>
          </li>
        )
      })}
    </ul>
  )
}
