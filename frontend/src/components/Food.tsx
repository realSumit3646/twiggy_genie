import { photo, photoFor } from '../food'

/** A square photo of this kind of dish. It decorates the name next to it, so it has no text of its own. */
export function Food({ name, className = 'size-14' }: { name: string; className?: string }) {
  return <img src={photo(photoFor(name), 'thumb')} alt="" width={160} height={160} loading="lazy" decoding="async" className={`shrink-0 object-cover ${className}`} />
}
