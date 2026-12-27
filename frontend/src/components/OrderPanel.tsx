import { useEffect, useState, type ReactNode } from 'react'
import type { Cart, HostGroup, Order, OrderHistory, OrderStatus } from '../api'
import { clock, day, isFinished, rupees, statusLabel } from '../format'
import { Note } from './Dialog'
import { Food } from './Food'
import { GroupShare, addedBy } from './GroupShare'
import { Icon, type IconName } from './Icon'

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

type CartProps = Pick<Props, 'busy' | 'chatBusy' | 'group' | 'onShare' | 'onStopSharing' | 'onQuantity' | 'onReview' | 'onUsual'> & { cart: Cart; usual: OrderHistory['usual'] }

const Steam = ({ x, y, delay = 0 }: { x: number; y: number; delay?: number }) => (
  <path className="steam" style={{ animationDelay: `${delay}s`, transformBox: 'fill-box', transformOrigin: 'bottom' }} d={`M${x} ${y}c-5-5 5-9 0-15s5-9 0-14`} fill="none" stroke="var(--brass)" strokeWidth="2" strokeLinecap="round" />
)

/** A brass thali with two empty bowls, waiting for food. */
function EmptyThali() {
  return (
    <svg aria-hidden="true" width="200" height="132" viewBox="0 0 200 132" className="mx-auto">
      <defs>
        <linearGradient id="brass-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6dd9f" /><stop offset=".45" stopColor="#c9963c" /><stop offset="1" stopColor="#8f611b" /></linearGradient>
        <radialGradient id="brass-well" cx=".42" cy=".3" r=".8"><stop offset="0" stopColor="#fbe9bd" /><stop offset=".6" stopColor="#e2b866" /><stop offset="1" stopColor="#c08c35" /></radialGradient>
      </defs>
      <ellipse cx="100" cy="116" rx="84" ry="9" fill="var(--sunk)" />
      
      <ellipse cx="100" cy="88" rx="86" ry="32" fill="url(#brass-rim)" />
      <ellipse cx="100" cy="85" rx="77" ry="26" fill="url(#brass-well)" />
      <ellipse cx="100" cy="85" rx="70" ry="22" fill="none" stroke="#a87626" strokeOpacity=".5" strokeDasharray="1.500 5" strokeWidth="2" strokeLinecap="round" />
      {[[54, 80], [100, 73], [146, 80]].map(([x, y]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path d="M-19 0c0 13 8 18 19 18S19 13 19 0Z" fill="url(#brass-rim)" />
          <ellipse rx="19" ry="7" fill="#f6dd9f" /><ellipse cy="1" rx="15.500" ry="4.800" fill="#9a6a22" />
        </g>
      ))}
      <Steam x={54} y={62} /><Steam x={100} y={54} delay={1.1} /><Steam x={146} y={62} delay={0.5} />
    </svg>
  )
}

/** Two round buttons with the number between them. */
function Stepper({ name, quantity, disabled, onChange }: { name: string; quantity: number; disabled: boolean; onChange: (n: number) => void }) {
  const button = 'group grid size-11 place-items-center rounded-full disabled:opacity-50'
  const face = 'grid size-8 place-items-center rounded-full transition-transform group-enabled:group-active:scale-90'
  return (
    <div className="-ml-1.5 flex items-center">
      <button type="button" className={button} disabled={disabled} onClick={() => onChange(quantity - 1)} aria-label={`One less ${name}`}>
        <span className={`${face} border-[1.5px] border-brass text-brass group-enabled:group-hover:bg-sunk`}><Icon name="minus" size={16} /></span>
      </button>
      <span role="img" className="num w-6 text-center text-lg font-bold" aria-label={`Quantity ${quantity}`}>{quantity}</span>
      <button type="button" className={button} disabled={disabled} onClick={() => onChange(quantity + 1)} aria-label={`One more ${name}`}>
        <span className={`${face} bg-wine text-on-wine group-enabled:group-hover:brightness-125`}><Icon name="plus" size={16} /></span>
      </button>
    </div>
  )
}

function CartTicket({ cart, busy, chatBusy, usual, group, onShare, onStopSharing, onQuantity, onReview, onUsual }: CartProps) {
  const lines = group?.active ? group.items : []
  const locked = busy || chatBusy
  if (cart.items.length === 0) {
    return (
      <section aria-label="Your cart" className="paper px-6 pt-6 pb-7 text-center">
        <EmptyThali />
        <h2 className="mt-3 font-display text-2xl leading-tight">Your plate is empty</h2>
        <p className="mx-auto mt-1.5 max-w-60 text-balance text-mute">Tell Genie what you feel like, and it lands here.</p>
        {usual && (
          <button type="button" className="group cut mt-5 flex w-full items-center gap-3 bg-sunk pr-3 text-left transition-colors enabled:hover:bg-haldi-soft disabled:opacity-60 [--cut:10px]" disabled={chatBusy} onClick={onUsual}>
            <Food name={usual.items[0]?.name ?? ''} className="size-18" />
            <span className="min-w-0 flex-1 py-2 leading-snug">
              <span className="block font-bold">Your usual from {usual.restaurant_name}</span>
              <span className="line-clamp-1 text-sm text-mute">{usual.items.map((i) => i.name).join(', ')}</span>
            </span>
            <Icon name="chevron" size={18} className="text-brass transition-transform group-enabled:group-hover:translate-x-0.5" />
          </button>
        )}
      </section>
    )
  }
  return (
    <section aria-label="Your cart" className="paper ticket px-5 pt-5 pb-8 [mask-position:50%_0] [mask-repeat:repeat-x] [mask-size:12px_calc(100%+1px)]">
      <div className="flex items-center justify-between gap-3 text-sm text-mute">
        <h2 className="font-semibold">Your cart</h2>
        {cart.eta_minutes !== null && <span className="num inline-flex items-center gap-1.5"><Icon name="clock" size={16} className="text-brass" />about {cart.eta_minutes} min</span>}
      </div>
      <p className="mt-0.5 font-display text-2xl leading-tight text-balance">{cart.restaurant_name}</p>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {cart.items.map((item) => {
          const shared = addedBy(lines.find((l) => l.dish_id === item.dish_id), 'You')
          return (
            <li key={item.dish_id} className="flex gap-3.5 py-3">
              <Food name={item.name} className="cut size-17 [--cut:9px]" />
              <div className="min-w-0 flex-1">
                <div className="flex items-end gap-2 leading-snug font-semibold">
                  <span className="min-w-0">{item.name}</span><span className="leader" /><span className="num">{rupees(item.line_total)}</span>
                </div>
                {shared && <p className="flex items-center gap-1.5 text-sm text-mute"><Icon name="people" size={15} className="text-leaf" />{shared}</p>}
                <div className="-mb-1.5 flex items-center justify-between">
                  <Stepper name={item.name} quantity={item.quantity} disabled={locked} onChange={(n) => onQuantity(item.dish_id, n)} />
                  <button type="button" className="btn-icon -mr-2.5" disabled={locked} onClick={() => onQuantity(item.dish_id, 0)} aria-label={`Remove ${item.name}`}><Icon name="trash" size={18} /></button>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
      <div className="flex items-baseline justify-between py-3"><span className="text-lg font-bold">Total</span><span className="num font-display text-[2rem] leading-none">{rupees(cart.total)}</span></div>
      <div className="space-y-4">
        {cart.over_budget && <Note tone="info" live={false} icon="shield">This is above your usual budget of {rupees(cart.budget)}.</Note>}
        <button type="button" className="btn-main min-h-12 w-full text-lg" disabled={locked} onClick={onReview}>Review order</button>
        <GroupShare group={group} restaurant={cart.restaurant_name ?? 'this restaurant'} busy={locked} onShare={onShare} onStop={onStopSharing} />
      </div>
    </section>
  )
}

// One small picture for every stage of the journey, all on the same counter.
const scenes: Record<OrderStatus, ReactNode> = {
  PLACED: (
    <>
      <path d="M50 14h40v58l-5-4-5 4-5-4-5 4-5-4-5 4-5-4-5 4Z" fill="var(--panel)" stroke="var(--brass)" strokeWidth="1.500" />
      <path d="M57 25h18M57 33h26M57 41h22" stroke="var(--brass)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="84" cy="56" r="11" fill="var(--leaf)" /><path d="m79 56 4 4 7-7.500" fill="none" stroke="var(--on-leaf)" strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  ACCEPTED: (
    <>
      <path d="M52 48c-9-1-14-7-14-14 0-8 7-14 15-13 3-7 9-11 17-11s14 4 17 11c8-1 15 5 15 13 0 7-5 13-14 14v20H52Z" fill="var(--panel)" stroke="var(--brass)" strokeWidth="1.500" strokeLinejoin="round" />
      <path d="M52 58h36" stroke="var(--wine)" strokeWidth="5" /><path d="M61 46V34M70 46V31M79 46V34" stroke="var(--line)" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  PREPARING: (
    <>
      <Steam x={58} y={34} /><Steam x={72} y={32} delay={0.9} /><Steam x={86} y={34} delay={0.4} />
      <path d="M36 42h68c0 15-14 24-34 24S36 57 36 42Z" fill="#3a1f18" /><ellipse cx="70" cy="42" rx="34" ry="7" fill="#c4511d" /><ellipse cx="70" cy="42" rx="34" ry="7" fill="none" stroke="var(--brass)" strokeWidth="2" />
      <path d="M36 41c-7-3-11 0-10 3s6 4 11 2M104 41c7-3 11 0 10 3s-6 4-11 2" fill="none" stroke="var(--brass)" strokeWidth="2.500" />
      <circle cx="60" cy="41" r="3" fill="#ffd894" /><circle cx="73" cy="43.500" r="3.500" fill="#fff2da" /><circle cx="84" cy="40.500" r="2.500" fill="#4f9a3d" />
      <path className="pulse" d="M56 74c-3-4 1-6 1-9 4 2 5 6 3 9Zm13 0c-4-5 1-7 1-11 5 3 6 8 3 11Zm13 0c-3-4 1-6 1-9 4 2 5 6 3 9Z" fill="var(--haldi)" />
    </>
  ),
  OUT_FOR_DELIVERY: (
    <>
      <path className="pulse" d="M18 40h16M12 50h18M20 60h10" stroke="var(--brass)" strokeWidth="2" strokeLinecap="round" />
      <path d="M42 24h26v24H42Z" fill="var(--wine)" /><path d="M42 31h26" stroke="var(--haldi)" strokeWidth="2.500" />
      <path d="M44 62c0-9 6-14 14-14h16l6 10h8L83 28h9" fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M44 62c0-9 6-14 14-14h16l6 14Z" fill="var(--haldi)" /><path d="M89 48c8 0 13 5 14 11" fill="none" stroke="var(--haldi)" strokeWidth="4" strokeLinecap="round" />
      {[55, 95].map((x) => <g key={x}><circle cx={x} cy="65" r="9" fill="#2c1410" /><circle cx={x} cy="65" r="3.500" fill="#dfba74" /></g>)}
    </>
  ),
  DELIVERED: (
    <>
      <Steam x={62} y={36} /><Steam x={78} y={36} delay={0.8} />
      <path d="M38 58c1-14 14-22 32-22s31 8 32 22Z" fill="#c4511d" /><circle cx="58" cy="48" r="4" fill="#ffd894" /><circle cx="72" cy="43" r="4.500" fill="#fff2da" /><circle cx="84" cy="50" r="3.500" fill="#4f9a3d" />
      <path d="M26 58h88c-3 9-12 14-22 14H48c-10 0-19-5-22-14Z" fill="#dfba74" /><path d="M26 58h88" stroke="#8f611b" strokeWidth="2.500" strokeLinecap="round" />
    </>
  ),
  CANCELLED: (
    <>
      <path d="M36 66c0-19 15-32 34-32s34 13 34 32Z" fill="var(--sunk)" stroke="var(--brass)" strokeWidth="1.500" /><circle cx="70" cy="30" r="4.500" fill="none" stroke="var(--brass)" strokeWidth="2" />
      <path d="M28 68h84" stroke="var(--brass)" strokeWidth="4" strokeLinecap="round" /><path d="m62 45 16 14M78 45 62 59" stroke="var(--chilli)" strokeWidth="3" strokeLinecap="round" />
    </>
  ),
}
const stops: Record<OrderStatus, IconName> = { PLACED: 'bag', ACCEPTED: 'check', PREPARING: 'lamp', OUT_FOR_DELIVERY: 'pin', DELIVERED: 'heart', CANCELLED: 'close' }

/** Seconds matter here: the picture, the line and the minutes move on without waiting for the server. */
function useNow(running: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 2000)
    return () => clearInterval(timer)
  }, [running])
  return now
}

function Tracker({ order, busy, onCancel }: { order: Order; busy: boolean; onCancel: (o: Order) => void }) {
  const over = isFinished(order.status)
  const now = useNow(!over)
  const cancelled = order.status === 'CANCELLED'
  const steps = order.timeline
  // The kitchen in this demo works faster than the clock, so the minutes shrink from the promised time in step with its stages.
  const start = Date.parse(order.placed_at)
  const end = Date.parse(steps.at(-1)?.at ?? order.placed_at)
  const gone = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)))
  const minutes = Math.max(1, Math.ceil(order.eta_minutes * (1 - gone)))
  const reached = Math.max(0, steps.findLastIndex((s) => s.reached))
  // The line creeps towards the next stop while this stage lasts, and never arrives before the server says so.
  const since = Date.parse(steps[reached]?.at ?? '')
  const until = Date.parse(steps[reached + 1]?.at ?? '')
  const part = over || !(until > since) ? 0 : Math.min(0.72, Math.max(0, (now - since) / (until - since)) * 0.72)
  const filled = steps.length > 1 ? ((reached + part) / (steps.length - 1)) * 100 : 0
  return (
    <section aria-label="Current order" className="paper px-5 pt-5 pb-6">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className={`font-display text-2xl leading-tight ${cancelled ? 'text-chilli' : ''}`} aria-live="polite">{statusLabel[order.status]}</h2>
          <p className="mt-1 text-[15px] leading-snug text-mute">{order.restaurant_name}, <span className="num">{rupees(order.total)}</span></p>
          {!over && <p className="mt-2 flex items-baseline gap-1.5"><span className="num font-display text-[2.75rem] leading-none text-wine">{minutes}</span><span className="font-semibold">min left</span></p>}
        </div>
        <svg key={order.status} aria-hidden="true" width="140" height="84" viewBox="0 0 140 84" className="rise -mr-1 shrink-0"><ellipse cx="70" cy="75" rx="52" ry="5" fill="var(--sunk)" />{scenes[order.status]}</svg>
      </div>
      <ol className="relative mt-5 flex justify-between">
        <span aria-hidden="true" className="absolute inset-x-6 top-[1.0625rem] h-1 rounded-full bg-sunk">
          <span className={`block h-full rounded-full transition-[width] duration-1000 ${cancelled ? 'bg-chilli' : 'bg-leaf'}`} style={{ width: `${filled}%` }} />
        </span>
        {steps.map((step) => {
          const here = step.status === order.status
          const look = step.status === 'CANCELLED' ? 'bg-chilli text-panel' : here && !over ? 'bg-haldi text-on-haldi ring-4 ring-haldi-soft' : step.reached ? 'bg-leaf text-on-leaf' : 'border-2 border-line bg-panel text-mute'
          return (
            <li key={step.status} className="relative flex w-12 flex-col items-center gap-1.5" aria-current={here ? 'step' : undefined}>
              <span className={`grid size-[2.375rem] place-items-center rounded-full transition-colors duration-500 ${look}`}><Icon name={stops[step.status]} size={18} className={here && !over ? 'pulse' : ''} /></span>
              <span className="sr-only">{statusLabel[step.status]}{step.reached ? ' at ' : ', not yet'}</span>
              {step.reached && <span className={`num text-sm leading-none ${here ? 'font-bold' : 'text-mute'}`}>{clock(step.at).replace(/\s?[ap]\.?m\.?$/i, '')}</span>}
            </li>
          )
        })}
      </ol>
      {order.can_cancel && <button type="button" className="btn-quiet mt-5 w-full text-chilli" disabled={busy} onClick={() => onCancel(order)}>Cancel order</button>}
    </section>
  )
}

function PastOrder({ order: o }: { order: Order }) {
  const cancelled = o.status === 'CANCELLED'
  return (
    <li>
      <details className="group">
        <summary className="-mx-2 flex min-h-16 cursor-pointer list-none items-center gap-3 px-2 py-2 transition-colors hover:bg-brass/10 [&::-webkit-details-marker]:hidden">
          <Food name={o.items[0]?.name ?? ''} className={`cut size-13 [--cut:8px] ${cancelled ? 'opacity-60 grayscale' : ''}`} />
          <span className="min-w-0 flex-1 leading-snug">
            <span className="block truncate font-semibold">{o.restaurant_name}</span>
            <span className={`text-sm ${cancelled ? 'text-chilli' : 'text-mute'}`}>{cancelled ? 'Cancelled' : day(o.placed_at)}</span>
          </span>
          <span className="num font-display text-lg">{rupees(o.total)}</span>
          <Icon name="down" size={18} className="text-brass transition-transform group-open:rotate-180" />
        </summary>
        <ul className="space-y-1 pt-1 pb-4 pl-16 text-[15px]">
          {o.items.map((i) => (
            <li key={i.dish_id} className="flex items-end gap-2">
              <span className="num self-start text-mute">{i.quantity} ×</span><span className="min-w-0">{i.name}</span><span className="leader" /><span className="num text-mute">{rupees(i.line_total)}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  )
}

function LoadingBill() {
  return (
    <div className="paper ticket space-y-4 px-5 pt-5 pb-9 [mask-position:50%_0] [mask-repeat:repeat-x] [mask-size:12px_calc(100%+1px)]" role="status">
      <p className="text-sm text-mute">Loading your cart…</p>
      <div aria-hidden="true" className="pulse space-y-4">
        <div className="cut h-7 w-2/3 bg-sunk [--cut:5px]" />
        {[0, 1].map((n) => <div key={n} className="flex items-center gap-3.5"><div className="cut size-17 bg-sunk [--cut:9px]" /><div className="flex-1 space-y-2.5"><div className="h-4 bg-sunk" /><div className="h-4 w-1/2 bg-sunk" /></div></div>)}
      </div>
    </div>
  )
}

export function OrderPanel({ cart, history, active, problem, ...rest }: Props) {
  const past = history?.orders.filter((o) => o.id !== active?.id) ?? []
  return (
    <div className="mx-auto max-w-xl space-y-5 p-4 lg:p-5">
      {problem && <Note tone="error">{problem}</Note>}
      {active && <Tracker order={active} busy={rest.busy} onCancel={rest.onCancel} />}
      {cart ? <CartTicket cart={cart} usual={history?.usual ?? null} {...rest} /> : !problem && <LoadingBill />}
      {past.length > 0 && (
        <section aria-label="Past orders" className="pt-1">
          <h2 className="mb-1 font-display text-xl">Past orders</h2>
          <ul className="divide-y divide-line">{past.slice(0, 10).map((o) => <PastOrder key={o.id} order={o} />)}</ul>
        </section>
      )}
    </div>
  )
}
