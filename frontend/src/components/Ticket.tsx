import type { LineItem } from '../api'
import { rupees } from '../format'

export function TicketLines({ items }: { items: LineItem[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li key={item.dish_id} className="flex items-end gap-2">
          <span className="num self-start text-mute">{item.quantity} ×</span>
          <span className="min-w-0">{item.name}</span>
          <span className="leader" />
          <span className="num">{rupees(item.line_total)}</span>
        </li>
      ))}
    </ul>
  )
}

export function TicketTotal({ total }: { total: number }) {
  return (
    <div className="flex items-baseline justify-between border-t border-line pt-2 text-lg font-bold">
      <span>Total</span>
      <span className="num">{rupees(total)}</span>
    </div>
  )
}
