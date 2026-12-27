import { useState } from 'react'
import type { HostGroup, SharedLine } from '../api'
import { clock } from '../format'
import { Icon } from './Icon'

/** "You 1, Ravi 2" once a friend has added this dish, otherwise nothing. */
export function addedBy(line: SharedLine | undefined, host: string): string {
  if (!line?.added_by.length) return ''
  const shares = line.host_quantity > 0 ? [{ name: host, quantity: line.host_quantity }, ...line.added_by] : line.added_by
  return shares.map((s) => `${s.name} ${s.quantity}`).join(', ')
}

const inks = ['bg-wine text-on-wine', 'bg-leaf text-on-leaf', 'bg-brass text-panel', 'bg-haldi text-on-haldi', 'bg-chilli text-panel']

/** A friend as a round seal with their first letter. The same name always gets the same colour. */
export function Seal({ name, className = 'size-7 text-sm' }: { name: string; className?: string }) {
  const ink = inks[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % inks.length]
  return <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full font-bold uppercase ring-2 ring-panel ${ink} ${className}`}>{[...name][0]}</span>
}

interface Props { group: HostGroup | null; restaurant: string; busy: boolean; onShare: () => void; onStop: () => void }

export function GroupShare({ group, restaurant, busy, onShare, onStop }: Props) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')

  if (!group?.active) {
    return (
      <div className="text-center">
        <button type="button" className="btn-quiet w-full" disabled={busy || !group} onClick={onShare}><Icon name="people" />Order with friends</button>
        <p className="mt-2 text-sm leading-snug text-balance text-mute">Get a link that lets friends add dishes from {restaurant}. Only you can place the order.</p>
      </div>
    )
  }
  const { url } = group
  const friends = [...new Set(group.items.flatMap((l) => l.added_by.map((s) => s.name)))]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url!)
      setCopied('copied')
    } catch {
      setCopied('failed')
    }
    setTimeout(() => setCopied('idle'), 2500)
  }
  const share = () => navigator.share({ title: 'Twiggy group order', text: `Add your dishes to our order from ${restaurant}`, url: url! }).catch(() => undefined)

  return (
    <section aria-label="Order with friends" className="cut space-y-3 bg-leaf-soft px-4 py-4">
      <div className="flex items-center gap-3">
        {friends.length > 0
          ? <span className="flex -space-x-2">{friends.slice(0, 4).map((f) => <Seal key={f} name={f} className="size-9" />)}</span>
          : <span className="grid size-9 shrink-0 place-items-center rounded-full bg-leaf text-on-leaf"><Icon name="people" /></span>}
        <p className="leading-snug font-semibold">Friends can add dishes until <span className="whitespace-nowrap">{clock(group.expires_at!)}</span></p>
      </div>
      {url ? (
        <>
          <input readOnly value={url} aria-label="Link for friends" className="field min-h-11 truncate text-sm" onFocus={(e) => e.target.select()} />
          <div className="flex gap-2.5">
            <button type="button" className="btn-quiet flex-1 bg-panel" onClick={copy}>
              {copied === 'copied' && <Icon name="check" size={18} className="text-leaf" />}
              <span aria-live="polite">{copied === 'copied' ? 'Copied' : copied === 'failed' ? 'Select the link to copy it' : 'Copy link'}</span>
            </button>
            {'share' in navigator && <button type="button" className="btn-quiet flex-1 bg-panel" onClick={share}><Icon name="share" size={18} />Share</button>}
          </div>
        </>
      ) : (
        <>
          <p className="text-[15px] leading-snug">The link can only be shown in the browser where you made it. A new link replaces the old one.</p>
          <button type="button" className="btn-quiet w-full bg-panel" disabled={busy} onClick={onShare}>Make a new link</button>
        </>
      )}
      <p className="text-sm leading-snug text-mute">Your own diet and allergies apply to everything they add.</p>
      <button type="button" className="-my-2 min-h-11 text-[15px] font-semibold text-chilli underline-offset-4 hover:underline" disabled={busy} onClick={onStop}>Stop sharing</button>
    </section>
  )
}
