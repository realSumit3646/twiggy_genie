import type { LineItem } from '../api'
import { rupees } from '../format'
import { Food } from './Food'

/** The thin brass line inside a box with cut corners. The parent needs a position and .cut with the same --cut. */
export function Frame({ inset = 4, corner = 12, className = '' }: { inset?: number; corner?: number; className?: string }) {
  return <span aria-hidden="true" className={`pointer-events-none absolute ${className}`} style={{ inset, border: '1px solid transparent', borderImage: `var(--frame) 14 / ${corner}px stretch` }} />
}

export function TicketLines({ items }: { items: LineItem[] }) {
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={item.dish_id} className="flex items-center gap-3">
          <Food name={item.name} className="cut size-13 [--cut:7px]" />
          <span className="flex min-w-0 flex-1 items-end gap-2">
            <span className="min-w-0 leading-snug"><span className="num text-mute">{item.quantity} ×</span> {item.name}</span>
            <span className="leader" />
            <span className="num leading-snug font-semibold">{rupees(item.line_total)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

export function TicketTotal({ total }: { total: number }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t-3 border-double border-line pt-2.5">
      <span className="font-semibold">Total</span>
      <span className="num font-display text-[2rem] leading-none">{rupees(total)}</span>
    </div>
  )
}
