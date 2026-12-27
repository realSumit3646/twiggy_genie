import { useEffect, useState } from 'react'
import type { Order, Preview } from '../api'
import { clock, rupees, statusLabel } from '../format'
import { Icon } from './Icon'
import { TicketLines, TicketTotal } from './Ticket'

interface Actions { live: boolean; busy: boolean; onConfirm: () => void; onChange: () => void }

function Buttons({ live, busy, onConfirm, onChange, confirm, expired }: Actions & { confirm: string; expired: boolean }) {
  if (!live || expired) {
    return <p className="text-sm text-mute">{expired && live ? 'This preview has expired. Ask Genie for a new one.' : 'This preview is no longer active.'}</p>
  }
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      <button type="button" className="btn-main min-h-11 flex-1" disabled={busy} onClick={onConfirm}>{confirm}</button>
      <button type="button" className="btn-quiet min-h-11" disabled={busy} onClick={onChange}>Change something</button>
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
    <section aria-label="Order preview" className="ticket rise max-w-md space-y-3 px-5 pt-4 pb-6">
      <div>
        <h3 className="text-lg leading-snug font-bold">{preview.restaurant_name}</h3>
        <p className="text-sm text-mute">Arrives in about {preview.eta_minutes} min, to {preview.address}</p>
      </div>
      <TicketLines items={preview.items} />
      <TicketTotal total={preview.total} />
      {preview.warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg bg-haldi-soft px-3 py-2 text-[15px] text-haldi-ink">
          {preview.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <Buttons {...actions} expired={expired} confirm={`Confirm order, ${rupees(preview.total)}`} />
    </section>
  )
}

export function SecondCard({ total, message, ...actions }: Actions & { total: number; message: string }) {
  return (
    <section aria-label="Second confirmation" className="ticket rise max-w-md space-y-3 border-t-4 border-haldi px-5 pt-4 pb-6">
      <h3 className="text-lg font-bold">Are you sure? This order is {rupees(total)}</h3>
      <p>{message}</p>
      <Buttons {...actions} expired={false} confirm={`Yes, order for ${rupees(total)}`} />
    </section>
  )
}

export function OrderCard({ order }: { order: Order }) {
  const cancelled = order.status === 'CANCELLED'
  return (
    <section aria-label="Order" className="rise flex max-w-md items-start gap-3 rounded-xl bg-leaf-soft px-4 py-3">
      <Icon name={cancelled ? 'close' : 'check'} className={cancelled ? 'mt-0.5 text-chilli' : 'mt-0.5 text-leaf'} />
      <div>
        <b>{statusLabel[order.status]}</b>
        <p className="text-[15px]">{order.restaurant_name}, <span className="num">{rupees(order.total)}</span></p>
        <p className="text-sm text-mute">Order {order.id}, placed at {clock(order.placed_at)}</p>
      </div>
    </section>
  )
}
