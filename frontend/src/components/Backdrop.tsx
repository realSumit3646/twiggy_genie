import { useEffect, useState } from 'react'
import type { Scene } from '../food'

/** The table behind the page. A new scene fades in over the old one, once its photo has loaded. */
export function Backdrop({ scene }: { scene: Scene }) {
  const [layers, setLayers] = useState<Scene[]>([scene])
  useEffect(() => {
    if (layers.at(-1) === scene) return
    const next = new Image()
    next.onload = () => setLayers((now) => [...now.slice(-1), scene])
    next.src = `/food/${scene}-${matchMedia('(max-width: 700px)').matches ? 'tall' : 'wide'}.webp`
    const gone = setTimeout(() => setLayers((now) => now.slice(-1)), 4000)
    return () => { next.onload = null; clearTimeout(gone) }
  }, [scene]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="backdrop" aria-hidden="true">
      {layers.map((name) => (
        <picture key={name}>
          <source media="(max-width: 700px)" srcSet={`/food/${name}-tall.webp`} />
          <img src={`/food/${name}-wide.webp`} alt="" width={1600} height={1000} decoding="async" />
        </picture>
      ))}
    </div>
  )
}
