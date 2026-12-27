import { rupees, sentence } from '../format'
import type { Step } from '../useChat'
import { Icon } from './Icon'

const labels: Record<string, [string, string]> = {
  search_restaurants: ['Searching restaurants', 'Searched restaurants'],
  get_menu: ['Reading the menu', 'Read the menu'],
  add_to_cart: ['Adding to your cart', 'Added to your cart'],
  update_cart_item: ['Updating your cart', 'Updated your cart'],
  view_cart: ['Checking your cart', 'Checked your cart'],
  preview_order: ['Preparing the preview', 'Prepared the preview'],
  place_order: ['Placing the order', 'Placed the order'],
  track_order: ['Checking your order', 'Checked your order'],
  cancel_order: ['Cancelling the order', 'Cancelled the order'],
  order_history: ['Looking at past orders', 'Looked at past orders'],
}
const blocked: Record<string, string> = {
  ALLERGEN_BLOCKED: 'Blocked: allergy',
  DIET_BLOCKED: 'Blocked: diet',
  RESTAURANT_CLOSED: 'Blocked: restaurant closed',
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

export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul className="space-y-0.5 border-l-2 border-line pl-3 text-[15px]">
      {steps.map((step) => {
        const [doing, done] = labels[step.name] ?? [sentence(step.name), sentence(step.name)]
        const title = step.state === 'running' ? doing : step.state === 'ok' ? done : (blocked[step.errorCode ?? ''] ?? `${doing} did not work`)
        const detail = hint(step.args)
        return (
          <li key={step.id}>
            <details className="group">
              <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded text-mute hover:text-ink [&::-webkit-details-marker]:hidden">
                {step.state === 'running' ? <span className="pulse mx-1 size-2 rounded-full bg-haldi" /> : (
                  <Icon name={step.state === 'ok' ? 'check' : 'shield'} size={16} className={step.state === 'ok' ? 'text-leaf' : 'text-chilli'} />
                )}
                <span className={`shrink-0 ${step.state === 'failed' ? 'text-chilli' : ''}`}>{title}</span>
                {detail && <span className="min-w-0 truncate">({detail})</span>}
                <Icon name="chevron" size={14} className="transition-transform group-open:rotate-90" />
              </summary>
              <div className="mt-1 mb-2 space-y-2 rounded-lg bg-sunk p-3 text-sm">
                <div><b>Tool</b> <code>{step.name}</code></div>
                {Object.keys(step.args).length > 0 && <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[13px]">{JSON.stringify(step.args, null, 2)}</pre>}
                {step.summary && <div><b>Result</b> {step.summary}</div>}
              </div>
            </details>
          </li>
        )
      })}
    </ul>
  )
}
