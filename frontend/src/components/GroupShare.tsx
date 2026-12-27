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

interface Props { group: HostGroup | null; restaurant: string; busy: boolean; onShare: () => void; onStop: () => void }

export function GroupShare({ group, restaurant, busy, onShare, onStop }: Props) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')

  if (!group?.active) {
    return (
      <div>
        <button type="button" className="btn-quiet min-h-11 w-full" disabled={busy || !group} onClick={onShare}><Icon name="people" />Order with friends</button>
        <p className="mt-1.5 text-sm text-mute">Get a link that lets friends add dishes from {restaurant}. Only you can place the order.</p>
      </div>
    )
  }
  const { url } = group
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
    <section aria-label="Order with friends" className="space-y-2.5 rounded-lg bg-leaf-soft p-3">
      <p className="flex items-center gap-2 font-semibold"><Icon name="people" className="text-leaf" /><span>Friends can add dishes until <span className="whitespace-nowrap">{clock(group.expires_at!)}</span></span></p>
      {url ? (
        <>
          <input readOnly value={url} aria-label="Link for friends" className="field text-sm" onFocus={(e) => e.target.select()} />
          <div className="flex gap-2">
            <button type="button" className="btn-main flex-1" onClick={copy}><span aria-live="polite">{copied === 'copied' ? 'Copied' : copied === 'failed' ? 'Select the link to copy it' : 'Copy link'}</span></button>
            {'share' in navigator && <button type="button" className="btn-quiet" onClick={share}><Icon name="share" size={18} />Share</button>}
          </div>
        </>
      ) : (
        <>
          <p className="text-[15px]">The link can only be shown in the browser where you made it. A new link replaces the old one.</p>
          <button type="button" className="btn-main w-full" disabled={busy} onClick={onShare}>Make a new link</button>
        </>
      )}
      <p className="text-sm text-mute">Your own diet and allergies apply to everything they add.</p>
      <button type="button" className="min-h-8 text-sm font-semibold text-chilli hover:underline" disabled={busy} onClick={onStop}>Stop sharing</button>
    </section>
  )
}
