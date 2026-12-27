import { useEffect, useRef, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** The thin brass ornament under a menu heading. */
export function Flourish({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden="true" width="132" height="14" viewBox="0 0 132 14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" className={`text-brass ${className}`}>
      <path d="M2 7h38M130 7H92M46 7c4-6 9-6 12 0-3 6-8 6-12 0ZM86 7c-4-6-9-6-12 0 3 6 8 6 12 0Z" />
      <path d="M66 2.500 70.500 7 66 11.500 61.500 7Z" fill="currentColor" />
    </svg>
  )
}

const tones = {
  error: { box: 'bg-chilli-soft text-chilli', icon: 'shield', role: 'alert' },
  info: { box: 'bg-haldi-soft text-haldi-ink', icon: 'lamp', role: 'status' },
} as const

/** A short message on the card: something went wrong, or something worth knowing. */
export function Note({ tone, icon, live = true, className = '', children }: { tone: keyof typeof tones; icon?: IconName; live?: boolean; className?: string; children: ReactNode }) {
  const look = tones[tone]
  return (
    <div role={live ? look.role : undefined} className={`cut flex items-start gap-3 px-4 py-3 text-[15px] leading-snug [--cut:8px] ${look.box} ${className}`}>
      <Icon name={icon ?? look.icon} className="mt-px" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

interface Props { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }

/** A menu card held up in front of the page. On a phone it rests at the bottom, near the thumb. */
export function Dialog({ title, onClose, children, footer }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
    return () => el?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose() }}
      className="rise mx-auto mt-auto mb-1.5 max-h-none w-[min(42rem,calc(100vw-0.75rem))] max-w-none overflow-visible bg-transparent p-0 sm:my-auto sm:w-[min(42rem,calc(100vw-3rem))]"
    >
      <div className="paper flex max-h-[94dvh] flex-col [--cut:20px] sm:max-h-[90dvh]">
        <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-3 sm:px-9 sm:pt-8">
          <div>
            <h2 className="font-display text-[1.75rem] leading-tight sm:text-[2.125rem]">{title}</h2>
            <Flourish className="mt-2" />
          </div>
          <button type="button" className="btn-icon -mt-1 -mr-1 border border-line text-ink" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-2 sm:px-9 ${footer ? 'pb-5' : 'mb-2.5 pb-6'}`}>{children}</div>
        {footer && <div className="border-t border-line px-6 pt-4 pb-6 sm:px-9">{footer}</div>}
      </div>
    </dialog>
  )
}
