import { useEffect, useState } from 'react'
import type { Order, Preview } from '../api'
import { clock, rupees, statusLabel } from '../format'
import { Icon } from './Icon'
import { TicketLines, TicketTotal } from './Ticket'

interface Actions { live: boolean; busy: boolean; onConfirm: () => void; onChange: () => void }

function Buttons({ live, busy, onConfirm, onChange, confirm, expired }: Actions & { confirm: string; expired: boolean }) {
  if (!live || expired) {
    return <p className="flex items-center gap-2 text-[15px] text-mute"><Icon name="clock" size={17} />{expired && live ? 'This preview has expired. Ask Genie for a new one.' : 'This preview is no longer active.'}</p>
  }
  return (
    <div className="flex flex-wrap gap-2.5">
      <button type="button" className="btn-main min-h-13 flex-1 text-[17px] whitespace-nowrap" disabled={busy} onClick={onConfirm}>{confirm}</button>
      <button type="button" className="btn-quiet min-h-13 max-sm:flex-1" disabled={busy} onClick={onChange}>Change something</button>
    </div>
  )
}

export function PreviewCard({ preview, ...actions }: Actions & { preview: Preview }) {
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const left = new Date(preview.expires_at).getTime() - Date.now()
    if (left <= 0) return setExpired(true)
    const timer = setTimeout(() => setExpired(true), left)
    return () => clearTimeout(timer)
  }, [preview.expires_at])
  return (
    <section aria-label="Order preview" className="paper ticket rise w-full max-w-[27rem] space-y-4 px-5 pt-5 pb-8 sm:px-7 sm:pt-6">
      <header className="text-center">
        <p className="text-[15px] text-brass">Your bill from</p>
        <h3 className="font-display text-[26px] leading-tight">{preview.restaurant_name}</h3>
        <div aria-hidden="true" className="mt-2.5 h-1 border-y border-line" />
      </header>
      <TicketLines items={preview.items} />
      <TicketTotal total={preview.total} />
      <ul className="space-y-1 text-[15px]">
        <li className="flex gap-2"><Icon name="clock" size={18} className="mt-0.5 text-brass" />Arrives in about {preview.eta_minutes} min</li>
        <li className="flex min-w-0 gap-2"><Icon name="pin" size={18} className="mt-0.5 text-brass" /><span className="min-w-0 break-words">To {preview.address}</span></li>
      </ul>
      {preview.warnings.length > 0 && (
        <div className="cut flex gap-2.5 bg-haldi-soft px-4 py-3 text-[15px] leading-snug text-haldi-ink [--cut:8px]">
          <Icon name="shield" />
          <ul aria-label="Please note" className="min-w-0 space-y-1 font-semibold">{preview.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      <Buttons {...actions} expired={expired} confirm={`Confirm order, ${rupees(preview.total)}`} />
    </section>
  )
}

export function SecondCard({ total, message, ...actions }: Actions & { total: number; message: string }) {
  return (
    <section aria-label="Second confirmation" className="paper ticket rise w-full max-w-[27rem] space-y-4 pb-8">
      <p className="flex items-center justify-center gap-2 bg-wine px-5 py-2.5 font-semibold text-on-wine"><Icon name="shield" size={18} />One more check for a large order</p>
      <div className="space-y-4 px-5 sm:px-7">
        <h3 className="text-center font-display text-[26px] leading-tight">Are you sure? This order is {rupees(total)}</h3>
        <p className="text-center text-balance">{message}</p>
        <Buttons {...actions} expired={false} confirm={`Yes, order for ${rupees(total)}`} />
      </div>
    </section>
  )
}

// Marigold and wine petals around the seal: [left %, top px, turn, size].
const petals = [[8, 22, 20, 13], [17, 58, -35, 10], [27, 16, 70, 9], [36, 46, 10, 7], [64, 44, -15, 8], [73, 14, 45, 10], [82, 56, -60, 12], [91, 24, 15, 9]]

export function OrderCard({ order }: { order: Order }) {
  const cancelled = order.status === 'CANCELLED'
  const steps = order.timeline.filter((s) => s.status !== 'CANCELLED')
  return (
    <section aria-label="Order" className="paper rise w-full max-w-[27rem] px-6 pt-6 pb-6 text-center">
      {order.status === 'PLACED' && petals.map(([left, top, turn, size], i) => (
        <span key={left} aria-hidden="true" className={`rise absolute rounded-tl-full rounded-br-full ${i % 3 === 1 ? 'bg-wine' : 'bg-haldi'}`} style={{ left: `${left}%`, top, width: size, height: size, rotate: `${turn}deg` }} />
      ))}
      <span className={`relative mx-auto grid size-15 place-items-center rounded-full ${cancelled ? 'bg-sunk text-chilli' : 'bg-wine text-on-wine outline-1 outline-offset-3 outline-brass'}`}><Icon name={cancelled ? 'close' : 'check'} size={30} /></span>
      <h3 className="mt-4 font-display text-[28px] leading-tight">{statusLabel[order.status]}</h3>
      <p className="mt-1">{order.restaurant_name}, <span className="num font-semibold">{rupees(order.total)}</span></p>
      {!cancelled && steps.length > 0 && <div aria-hidden="true" className="mx-auto mt-4 flex max-w-60 gap-1.5">{steps.map((s) => <span key={s.status} className={`h-1.5 flex-1 ${s.reached ? 'bg-leaf' : 'bg-line'}`} />)}</div>}
      <p className="num mt-3 text-[15px] whitespace-normal text-mute">Order {order.id}, placed at {clock(order.placed_at)}</p>
    </section>
  )
}
