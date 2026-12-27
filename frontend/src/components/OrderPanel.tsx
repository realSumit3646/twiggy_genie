import type { Cart, HostGroup, Order, OrderHistory } from '../api'
import { clock, day, isFinished, rupees, statusLabel } from '../format'
import { GroupShare, addedBy } from './GroupShare'
import { Icon } from './Icon'

interface Props {
  cart: Cart | null
  history: OrderHistory | null
  active: Order | null
  busy: boolean
  chatBusy: boolean
  problem: string
  group: HostGroup | null
  onShare: () => void
  onStopSharing: () => void
  onQuantity: (dishId: string, quantity: number) => void
  onReview: () => void
  onCancel: (order: Order) => void
  onUsual: () => void
}

const AddedBy = ({ text }: { text: string }) => (text ? <p className="text-sm text-mute">{text}</p> : null)

type CartProps = Pick<Props, 'busy' | 'chatBusy' | 'group' | 'onShare' | 'onStopSharing' | 'onQuantity' | 'onReview' | 'onUsual'> & { cart: Cart; usual: OrderHistory['usual'] }

function CartTicket({ cart, busy, chatBusy, usual, group, onShare, onStopSharing, onQuantity, onReview, onUsual }: CartProps) {
  const lines = group?.active ? group.items : []
  return (
    <section aria-label="Your cart" className="ticket space-y-3 px-5 pt-4 pb-7">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-bold">Your cart</h2>
        {cart.eta_minutes !== null && cart.items.length > 0 && <span className="num text-sm text-mute">about {cart.eta_minutes} min</span>}
      </div>
      {cart.items.length === 0 ? (
        <>
          <p className="text-mute">Nothing here yet. Tell Genie what you feel like and it will show up here.</p>
          {usual && <button type="button" className="btn-quiet w-full" disabled={chatBusy} onClick={onUsual}>Your usual from {usual.restaurant_name}</button>}
        </>
      ) : (
        <>
          <p className="font-semibold">{cart.restaurant_name}</p>
          <ul className="divide-y divide-line">
            {cart.items.map((item) => (
              <li key={item.dish_id} className="py-2">
                <div className="flex justify-between gap-3"><span>{item.name}</span><span className="num font-semibold">{rupees(item.line_total)}</span></div>
                <AddedBy text={addedBy(lines.find((l) => l.dish_id === item.dish_id), 'You')} />
                <div className="mt-1 flex items-center justify-between">
                  <div className="flex items-center rounded-lg border border-line">
                    <button type="button" className="btn-icon size-9" disabled={busy || chatBusy} onClick={() => onQuantity(item.dish_id, item.quantity - 1)} aria-label={`One less ${item.name}`}><Icon name="minus" size={16} /></button>
                    <span className="num w-7 text-center font-semibold" aria-label={`Quantity ${item.quantity}`}>{item.quantity}</span>
                    <button type="button" className="btn-icon size-9" disabled={busy || chatBusy} onClick={() => onQuantity(item.dish_id, item.quantity + 1)} aria-label={`One more ${item.name}`}><Icon name="plus" size={16} /></button>
                  </div>
                  <button type="button" className="btn-icon size-9" disabled={busy || chatBusy} onClick={() => onQuantity(item.dish_id, 0)} aria-label={`Remove ${item.name}`}><Icon name="trash" size={18} /></button>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex items-baseline justify-between border-t border-line pt-2 text-lg font-bold"><span>Total</span><span className="num">{rupees(cart.total)}</span></div>
          {cart.over_budget && <p className="rounded-lg bg-haldi-soft px-3 py-2 text-[15px] text-haldi-ink">This is above your usual budget of {rupees(cart.budget)}.</p>}
          <button type="button" className="btn-main min-h-11 w-full" disabled={busy || chatBusy} onClick={onReview}>Review order</button>
          <GroupShare group={group} restaurant={cart.restaurant_name ?? 'this restaurant'} busy={busy || chatBusy} onShare={onShare} onStop={onStopSharing} />
        </>
      )}
    </section>
  )
}

function Tracker({ order, busy, onCancel }: { order: Order; busy: boolean; onCancel: (o: Order) => void }) {
  return (
    <section aria-label="Current order" className="rounded-xl border border-line bg-panel p-5">
      <h2 className="text-xl font-bold" aria-live="polite">{statusLabel[order.status]}</h2>
      <p className="mb-3 text-[15px] text-mute">{order.restaurant_name}, <span className="num">{rupees(order.total)}</span></p>
      <ol>
        {order.timeline.map((step, i) => {
          const now = step.status === order.status
          return (
            <li key={step.status} className="relative flex gap-3 pb-3 last:pb-0" aria-current={now ? 'step' : undefined}>
              {i < order.timeline.length - 1 && <span className={`absolute top-5 bottom-0 left-[7px] w-0.5 ${order.timeline[i + 1].reached ? 'bg-leaf' : 'bg-line'}`} />}
              <span className={`mt-1 size-4 shrink-0 rounded-tl-full rounded-br-full ${step.status === 'CANCELLED' ? 'bg-chilli' : step.reached ? 'bg-leaf' : 'border-2 border-line'} ${now && !isFinished(order.status) ? 'pulse' : ''}`} />
              <span className={`flex flex-1 justify-between gap-3 ${now ? 'font-bold' : step.reached ? '' : 'text-mute'}`}>
                {statusLabel[step.status]}
                {step.reached && <span className="num text-sm font-normal text-mute">{clock(step.at)}</span>}
              </span>
            </li>
          )
        })}
      </ol>
      {order.can_cancel && <button type="button" className="btn-quiet mt-4 w-full text-chilli" disabled={busy} onClick={() => onCancel(order)}>Cancel order</button>}
    </section>
  )
}

export function OrderPanel({ cart, history, active, problem, ...rest }: Props) {
  const past = history?.orders.filter((o) => o.id !== active?.id) ?? []
  return (
    <div className="space-y-5 p-4 lg:p-5">
      {problem && <p role="alert" className="rounded-lg bg-chilli-soft px-3 py-2 text-chilli">{problem}</p>}
      {active && <Tracker order={active} busy={rest.busy} onCancel={rest.onCancel} />}
      {cart ? <CartTicket cart={cart} usual={history?.usual ?? null} {...rest} /> : <p className="pulse text-mute">Loading your cart…</p>}
      {past.length > 0 && (
        <section aria-label="Past orders">
          <h2 className="mb-1 font-bold">Past orders</h2>
          <ul className="divide-y divide-line">
            {past.slice(0, 10).map((o) => (
              <li key={o.id}>
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-1.5 [&::-webkit-details-marker]:hidden">
                    <Icon name="chevron" size={14} className="text-mute transition-transform group-open:rotate-90" />
                    <span className="min-w-0 flex-1 truncate">{o.restaurant_name}</span>
                    <span className={`text-sm ${o.status === 'CANCELLED' ? 'text-chilli' : 'text-mute'}`}>{o.status === 'CANCELLED' ? 'Cancelled' : day(o.placed_at)}</span>
                    <span className="num font-semibold">{rupees(o.total)}</span>
                  </summary>
                  <ul className="pb-2 pl-6 text-[15px] text-mute">{o.items.map((i) => <li key={i.dish_id}>{i.quantity} × {i.name}</li>)}</ul>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
