import { memo, useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react'
import { loudness } from '../voice'
import './genie.css'

export type Mood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy'
interface Props { mood: Mood; size?: number; face?: boolean; className?: string }

/** Draw the left half once and mirror it around the middle of the figure (x = 200). */
const Both = ({ children }: { children: ReactNode }) => <>{children}<g transform="matrix(-1 0 0 1 400 0)">{children}</g></>
const Star = ({ x, y, r, delay = 0 }: { x: number; y: number; r: number; delay?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${r / 10})`}><path className="gn-twinkle" style={{ animationDelay: `${delay}s` }} d="M0-10C1-3 3-1 10 0 3 1 1 3 0 10-1 3-3 1-10 0-3-1-1-3 0-10Z" /></g>
)

/** Hands are drawn with the wrist at 0,0 and the fingers pointing up. */
type Grip = 'open' | 'cup' | 'point' | 'fist'
const fingers: Record<Grip, string> = {
  open: 'M-7-15-13-29M-1-17-3-34M6-15 8-31M9-5 20-15',
  cup: 'M-7-14C-12-24-9-31-2-35M-1-15C-4-24-1-31 6-34M6-13C4-21 7-27 13-29M8-3 17-11',
  point: 'M-6-13-5-31',
  fist: '',
}
function Hand({ x, y, turn = 0, flip = false, grip, paint }: { x: number; y: number; turn?: number; flip?: boolean; grip: Grip; paint: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${flip ? -1 : 1} 1)`}>
      <path d={fingers[grip]} className="gn-line gn-deep" strokeWidth="11" />
      <path d="M-12 3C-15-8-14-17-8-20-2-22 5-22 9-19 14-15 13-5 10 3Z" className="gn-deep" strokeWidth="3" />
      <path d={fingers[grip]} className="gn-line" stroke="var(--gn-skin-2)" strokeWidth="8" />
      <path d="M-12 3C-15-8-14-17-8-20-2-22 5-22 9-19 14-15 13-5 10 3Z" fill={paint} />
      {grip === 'open' && <path d="M-7-6C-3-10 4-9 7-4" className="gn-line" stroke="var(--gn-skin-4)" strokeWidth="1.600" opacity=".55" />}
      {(grip === 'fist' || grip === 'point') && <path d="M-3-19C-1-13-1-9-3-5M4-18C6-13 6-9 4-5M-10-3C-3 1 5 1 12-4" className="gn-line" stroke="var(--gn-skin-4)" strokeWidth="1.800" opacity=".7" />}
      <path d="M-12 6C-5 10 5 10 11 6" className="gn-line" stroke="var(--gn-gold-4)" strokeWidth="8" />
      <path d="M-12 5C-5 9 5 9 11 5" className="gn-line" stroke="var(--gn-gold-2)" strokeWidth="5" />
      <path d="M-9 4C-6 6-3 6.500 0 6.500" className="gn-line" stroke="var(--gn-gold-1)" strokeWidth="1.800" />
    </g>
  )
}
const Arm = ({ d, paint }: { d: string; paint: string }) => (
  <>
    <path d={d} className="gn-line gn-deep" strokeWidth="27" />
    <path d={d} className="gn-line" stroke={paint} strokeWidth="23" />
    <path d={d} className="gn-line" stroke="var(--gn-skin-1)" strokeWidth="4" opacity=".5" transform="translate(-4 -5)" />
  </>
)

const petals = Array.from({ length: 13 }, (_, i) => ((i - 6) / 6) * 1.32)
const spices = [
  <g key="anise">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <path key={a} transform={`rotate(${a})`} d="M0 0C-3-4-3-9 0-13 3-9 3-4 0 0Z" fill="var(--gn-hair-2)" stroke="var(--gn-gold-3)" strokeWidth=".8" />)}<circle r="2.500" fill="var(--gn-gold-2)" /></g>,
  <g key="cardamom" transform="rotate(35)"><path d="M0-13C8-7 8 7 0 13-8 7-8-7 0-13Z" fill="var(--gn-green-2)" /><path d="M0-11V11M-3-8C-5-2-5 3-3 8" className="gn-line" stroke="var(--gn-green-1)" strokeWidth="1.400" /></g>,
  <g key="chilli" transform="rotate(-20)"><path d="M-12-5C-5-9 7-5 14 7 3 5-8 6-12-5Z" fill="var(--gn-red-1)" /><path d="M-12-5-17-10" className="gn-line" stroke="var(--gn-green-2)" strokeWidth="3" /><path d="M-7-4C-1-4 4-1 8 3" className="gn-line" stroke="var(--gn-steam)" strokeWidth="1.500" opacity=".6" /></g>,
  <g key="cinnamon" transform="rotate(28)"><rect x="-5" y="-15" width="10" height="30" rx="4" fill="var(--gn-gold-3)" /><path d="M0-13V13" stroke="var(--gn-hair-2)" strokeWidth="2.500" /></g>,
  <g key="clove" transform="rotate(-35)"><path d="M0 14V-3" className="gn-line" stroke="var(--gn-hair-2)" strokeWidth="4.500" /><path d="M-6-3H6M0-3V-6" className="gn-line" stroke="var(--gn-hair-2)" strokeWidth="4" /><circle cy="-9" r="4.500" fill="var(--gn-gold-3)" /></g>,
]

/** Genie: steam from a brass handi that took a shape. The parts of a mood carry data-on; genie.css shows them and moves them. */
export const Genie = memo(function Genie({ mood, size = 160, face = false, className = '' }: Props) {
  const id = 'gn' + useId().replace(/[^\w-]/g, '')
  const url = (name: string) => `url(#${id}${name})`
  const svg = useRef<SVGSVGElement>(null)

  // The mouth follows the voice. This runs every frame, so it writes to the element and never to React state.
  useEffect(() => {
    const el = svg.current
    if (!el || mood !== 'speaking') return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.dataset.mouth = 'mid'; return () => { delete el.dataset.mouth } }
    let frame = 0
    let changed = 0
    let syllable = 0
    let open = false
    let level = 0
    const tick = (now: number) => {
      const loud = loudness()
      level += (loud - level) * (loud > level ? 0.6 : 0.3)
      if (level > 0.22 && !open) { open = true; syllable++ } else if (level < 0.13) open = false
      el.style.setProperty('--loud', level.toFixed(3))
      if (now - changed > 65) {
        const next = level < 0.08 ? 'rest' : level < 0.24 ? 'small' : syllable % 3 === 1 ? 'round' : level < 0.55 ? 'mid' : 'wide'
        if (el.dataset.mouth !== next) { el.dataset.mouth = next; changed = now }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); delete el.dataset.mouth; el.style.removeProperty('--loud') }
  }, [mood])

  const grad = (name: string, stops: [number, string, number?][], box: Record<string, string | number>, radial = false) => {
    const Tag = radial ? 'radialGradient' : 'linearGradient'
    return <Tag id={id + name} {...box}>{stops.map(([at, color, alpha], i) => <stop key={i} offset={at} stopColor={`var(--gn-${color})`} stopOpacity={alpha} />)}</Tag>
  }
  const down = { x1: 0, y1: 0, x2: 0, y2: 1 }

  const head = (
    <g className="gn-head">
      {/* ears and earring */}
      <Both><path d="M134 142C122 132 110 142 112 158 114 174 126 184 136 176Z" fill={url('skin')} /><path d="M131 150C122 146 118 154 121 163 123 169 128 172 132 170" className="gn-line" stroke="var(--gn-skin-4)" strokeWidth="2.500" opacity=".65" /></Both>
      <g className="gn-earring"><circle cx="120" cy="188" r="9" fill="none" stroke="var(--gn-gold-4)" strokeWidth="5.500" /><circle cx="120" cy="188" r="9" fill="none" stroke={url('gold')} strokeWidth="3.500" /><circle cx="120" cy="199" r="3.800" fill="var(--gn-gold-1)" /></g>
      {/* face */}
      <path d="M128 142C128 104 160 92 200 92 240 92 272 104 272 142 273 186 244 224 200 224 156 224 127 186 128 142Z" fill={url('skin')} />
      <path d="M272 142C273 186 244 224 200 224 186 224 173 220 162 213 196 216 238 204 252 150 256 132 254 116 250 104 264 112 272 124 272 142Z" fill="var(--gn-skin-4)" opacity=".28" />
      <path d="M132 150C132 184 152 210 180 218" className="gn-line" stroke="var(--gn-steam)" strokeWidth="3.500" opacity=".7" />
      <Both><circle cx="152" cy="183" r="18" fill={url('blush')} /></Both>
      {/* eyes */}
      <g className="gn-eyes">
        <Both>
          <ellipse cx="172" cy="152" rx="19.500" ry="22" fill="var(--gn-skin-4)" opacity=".35" />
          <ellipse cx="172" cy="152" rx="18" ry="20.500" fill={url('white')} />
        </Both>
        <g className="gn-look">
          {[173, 227].map((x) => (
            <g key={x} transform={`translate(${x} 153)`}>
              <circle r="13" fill={url('iris')} /><circle r="7" fill="var(--gn-hair-1)" /><circle cx="-4.500" cy="-5.500" r="4.600" fill="#fff" /><circle cx="4.500" cy="5.500" r="2.200" fill="#fff" opacity=".85" />
            </g>
          ))}
        </g>
        <Both><path d="M152 148C155 134 164 129 174 129.500 184 130 190 137 191.500 146" className="gn-line" stroke="var(--gn-hair-1)" strokeWidth="4.500" /><path d="M153 147 146 141" className="gn-line" stroke="var(--gn-hair-1)" strokeWidth="3.500" /></Both>
      </g>
      <g className="gn-smile-eyes"><Both><path d="M154 158C160 140 184 140 191 157" className="gn-line" stroke="var(--gn-hair-1)" strokeWidth="6.500" /></Both></g>
      {/* mouth: one shape is shown at a time */}
      <g className="gn-mouth">
        <path data-m="rest" d="M184 200C192 208 208 208 216 200" className="gn-line" stroke="var(--gn-lip)" strokeWidth="4.500" />
        <path data-m="hum" d="M188 205C194 201 204 201 212 206" className="gn-line" stroke="var(--gn-lip)" strokeWidth="4.500" />
        <g data-m="small"><path d="M187 197C194 195 206 195 213 197 212 206 206 209 200 209 194 209 188 206 187 197Z" fill="var(--gn-mouth)" stroke="var(--gn-lip)" strokeWidth="3" /></g>
        <g data-m="round"><ellipse cx="200" cy="204" rx="9.500" ry="11" fill="var(--gn-mouth)" stroke="var(--gn-lip)" strokeWidth="3.500" /><ellipse cx="200" cy="210" rx="5.500" ry="3.500" fill="var(--gn-red-1)" /></g>
        <g data-m="mid"><path d="M182 195C192 193 208 193 218 195 217 209 209 215 200 215 191 215 183 209 182 195Z" fill="var(--gn-mouth)" stroke="var(--gn-lip)" strokeWidth="3" /><path d="M185 196.500C194 195 206 195 215 196.500L214 201C206 202 194 202 186 201Z" fill="#fff" /><path d="M191 211C195 206 205 206 209 211 204 214 196 214 191 211Z" fill="var(--gn-red-1)" /></g>
        <g data-m="wide"><path d="M178 194C190 192 210 192 222 194 222 212 211 220 200 220 189 220 178 212 178 194Z" fill="var(--gn-mouth)" stroke="var(--gn-lip)" strokeWidth="3" /><path d="M181 195.500C192 194 208 194 219 195.500L218 201.500C208 203 192 203 182 201.500Z" fill="#fff" /><path d="M188 214C193 207 207 207 212 214 206 219 194 219 188 214Z" fill="var(--gn-red-1)" /></g>
        <g data-m="grin"><path d="M174 192C188 196 212 196 226 192 224 211 212 219 200 219 188 219 176 211 174 192Z" fill="var(--gn-mouth)" stroke="var(--gn-lip)" strokeWidth="3" /><path d="M177.500 194.500C190 198 210 198 222.500 194.500 222 199 220 202 218 204 206 207 194 207 182 204 180 202 178 199 177.500 194.500Z" fill="#fff" /></g>
      </g>
      {/* moustache */}
      <g className="gn-moustache"><Both><path d="M201 179C190 171 173 173 162 182 154 189 144 187 141 179 139 172 146 168 149 173 151 168 146 162 139 164 129 167 129 182 139 191 153 203 175 198 187 191 194 187 198 187 201 189Z" fill={url('hair')} /><path d="M190 180C178 178 170 184 163 190 156 194 148 193 142 188" className="gn-line" stroke="var(--gn-hair-3)" strokeWidth="2" opacity=".7" /></Both></g>
      <ellipse cx="200" cy="173" rx="12" ry="9.500" fill="var(--gn-skin-4)" opacity=".45" /><ellipse cx="200" cy="171" rx="12" ry="9.500" fill={url('skin')} /><ellipse cx="196.500" cy="167.500" rx="4.500" ry="3" fill="#fff" opacity=".6" />
      {/* turban */}
      <path d="M113 136C92 84 128 28 200 27 272 28 308 84 287 136 270 116 238 106 200 105 162 106 130 116 113 136Z" fill="var(--gn-hair-1)" opacity=".28" transform="translate(0 5)" />
      <path d="M113 132C92 84 128 28 200 27 272 28 308 84 287 132 270 112 238 102 200 101 162 102 130 112 113 132Z" fill={url('cloth')} />
      <path d="M287 132C284 104 246 76 196 72 232 64 272 72 294 98 296 110 292 122 287 132Z" fill="var(--gn-wine-3)" opacity=".55" />
      <path d="M113 132C110 100 144 72 206 66 240 62 268 60 286 72 262 74 236 82 212 96 172 98 138 108 113 132Z" fill={url('cloth2')} />
      {['M107 104C116 72 150 54 196 50', 'M118 76C134 52 160 40 192 38', 'M122 116C140 92 172 80 208 78', 'M234 40C258 46 276 58 286 76', 'M216 34C236 44 252 56 262 68', 'M232 92C254 94 276 106 288 124', 'M246 84C268 86 286 96 294 108'].map((d) => (
        <g key={d}><path d={d} className="gn-line" stroke="var(--gn-wine-4)" strokeWidth="3.500" opacity=".6" /><path d={d} className="gn-line" stroke="var(--gn-wine-1)" strokeWidth="1.800" opacity=".7" transform="translate(0 -3)" /></g>
      ))}
      <path d="M112 90C120 58 148 36 184 31" className="gn-line" stroke="var(--gn-steam)" strokeWidth="3" opacity=".55" />
      <path d="M113 131C131 112 163 102 200 101 237 102 269 112 287 131" className="gn-line" stroke="var(--gn-gold-4)" strokeWidth="6.500" />
      <path d="M113 130C131 111 163 101 200 100 237 101 269 111 287 130" className="gn-line" stroke={url('gold')} strokeWidth="4.500" />
      <path d="M286 72C262 74 236 82 212 95" className="gn-line" stroke={url('gold')} strokeWidth="2.500" />
      {/* coriander and a green chilli instead of a feather */}
      <g className="gn-feather">
        <path d="M197 78C190 60 182 46 168 36M186 55C177 53 168 56 160 60" className="gn-line" stroke="var(--gn-green-3)" strokeWidth="3.500" />
        {[[165, 33, -40], [156, 62, -85], [182, 30, 0]].map(([x, y, a]) => (
          <g key={x} transform={`translate(${x} ${y}) rotate(${a}) scale(1.150)`}><path d="M0 6C-4 8-11 6-10 0-13-5-7-10-4-7-3-13 4-13 4-7 8-10 13-5 10 0 11 6 4 8 0 6Z" fill={url('leaf')} stroke="var(--gn-green-3)" strokeWidth="1" /><path d="M0 5V-6M0 0-5-3M0 0 5-3" className="gn-line" stroke="var(--gn-green-0)" strokeWidth="1.200" opacity=".8" /></g>
        ))}
        <path d="M192 73C186 52 194 33 213 23 226 16 240 16 252 6 249 23 239 31 228 38 215 46 213 58 210 73 207 81 195 81 192 73Z" fill={url('leaf')} stroke="var(--gn-green-3)" strokeWidth="1.500" />
        <path d="M199 64C197 50 204 37 220 29" className="gn-line" stroke="var(--gn-green-0)" strokeWidth="4" opacity=".85" />
      </g>
      {/* brooch */}
      <g transform="translate(200 84)">
        {Array.from({ length: 10 }, (_, i) => <circle key={i} cx={16.500 * Math.sin(i * 0.628)} cy={-18 * Math.cos(i * 0.628)} r="3.600" fill="var(--gn-gold-1)" stroke="var(--gn-gold-4)" strokeWidth=".8" />)}
        <ellipse rx="15" ry="16.500" fill={url('gold')} stroke="var(--gn-gold-4)" /><ellipse rx="9" ry="10.500" fill={url('gem')} stroke="var(--gn-gold-4)" strokeWidth="1.500" /><path d="M-5-3C-4-7-1-8 2-8" className="gn-line" stroke="#fff" strokeWidth="2.400" opacity=".9" />
      </g>
      {/* brows, above the turban so that they can rise */}
      <g className="gn-brows">
        <path className="gn-brow-l" d="M149 130C153 117 174 111 190 121 192 123 191 126 188 125 175 119 162 122 153 132 150 134 148 133 149 130Z" fill={url('hair')} />
        <path className="gn-brow-r" d="M251 130C247 117 226 111 210 121 208 123 209 126 212 125 225 119 238 122 247 132 250 134 252 133 251 130Z" fill={url('hair')} />
      </g>
    </g>
  )

  return (
    <svg ref={svg} className={`gn ${className}`} data-mood={mood} data-face={face || undefined} data-calm={(!face && size < 300) || undefined} width={size} height={size} viewBox={face ? '0 0 214 214' : '0 0 480 480'} aria-hidden="true" focusable="false">
      <defs>
        {grad('skin', [[0, 'skin-1'], [0.45, 'skin-2'], [1, 'skin-3']], { cx: 0.34, cy: 0.3, r: 0.85 }, true)}
        {grad('blush', [[0, 'red-1', 0.5], [1, 'red-1', 0]], {}, true)}
        {grad('white', [[0, 'shade'], [0.35, 'white'], [1, 'white']], down)}
        {grad('iris', [[0, 'hair-1'], [0.55, 'iris-2'], [0.86, 'iris-1'], [1, 'hair-1']], { cx: 0.5, cy: 0.42, r: 0.58 }, true)}
        {grad('hair', [[0, 'hair-3'], [0.5, 'hair-2'], [1, 'hair-1']], down)}
        {grad('cloth', [[0, 'wine-1'], [0.5, 'wine-2'], [1, 'wine-4']], { cx: 0.3, cy: 0.18, r: 0.95 }, true)}
        {grad('cloth2', [[0, 'wine-2'], [0.45, 'wine-1'], [1, 'wine-3']], { x1: 0, y1: 1, x2: 1, y2: 0 })}
        {grad('gold', [[0, 'gold-1'], [0.35, 'gold-2'], [0.7, 'gold-3'], [1, 'gold-2']], { x1: 0, y1: 0, x2: 1, y2: 1 })}
        {grad('gem', [[0, 'green-0'], [0.5, 'green-2'], [1, 'green-3']], { cx: 0.35, cy: 0.3, r: 0.8 }, true)}
        {grad('leaf', [[0, 'green-1'], [0.55, 'green-2'], [1, 'green-3']], { x1: 0, y1: 0, x2: 1, y2: 1 })}
        {!face && <>
          {grad('glow', [[0, 'skin-2', 0.5], [0.5, 'skin-3', 0.18], [1, 'skin-3', 0]], {}, true)}
          {grad('tail', [[0, 'skin-3'], [0.3, 'skin-2'], [0.75, 'skin-1'], [1, 'steam']], down)}
          {grad('curl', [[0, 'steam', 0.95], [0.5, 'skin-1', 0.9], [1, 'skin-2', 0.95]], down)}
          {grad('pot', [[0, 'gold-4'], [0.14, 'gold-3'], [0.3, 'gold-1'], [0.46, 'gold-2'], [0.78, 'gold-3'], [0.93, 'gold-4'], [1, 'gold-2']], { x1: 0, y1: 0, x2: 1, y2: 0.12 })}
          {grad('dark', [[0, 'hair-1', 0], [0.55, 'hair-1', 0], [1, 'hair-1', 0.75]], down)}
          {grad('wisp', [[0, 'steam', 0], [0.5, 'steam', 0.75], [1, 'steam', 0.2]], { gradientUnits: 'userSpaceOnUse', x1: 0, y1: 215, x2: 0, y2: 392 })}
          {grad('shadow', [[0, 'hair-1', 0.85], [1, 'hair-1', 0]], {}, true)}
          {grad('puff', [[0, 'steam', 0.9], [0.55, 'skin-1', 0.45], [1, 'skin-1', 0]], {}, true)}
        </>}
      </defs>
      {face ? <g transform="translate(-93 -12)">{head}</g> : (
        <g transform="translate(40 2)">
          <circle className="gn-glow" cx="200" cy="215" r="230" fill={url('glow')} />
          <g data-on="thinking">{spices.map((s, i) => <g key={i} className="gn-orbit gn-behind" style={{ '--at': i } as CSSProperties}><g transform="scale(1.350)">{s}</g></g>)}</g>
          <ellipse cx="200" cy="471" rx="150" ry="11" fill={url('shadow')} />
          {/* inside of the pot */}
          <ellipse cx="200" cy="371" rx="80" ry="14" fill={url('gold')} /><ellipse cx="200" cy="372" rx="71" ry="10.500" fill="var(--gn-hair-1)" /><ellipse cx="200" cy="375" rx="63" ry="7" fill="var(--gn-skin-3)" opacity=".8" />
          {['M128 390C98 356 140 334 110 298 92 274 118 250 106 218', 'M276 390C312 354 262 334 294 296 312 272 284 252 298 216', 'M150 388C130 362 150 346 134 322', 'M252 388C276 360 250 344 268 320'].map((d, i) => <path key={d} d={d} className="gn-line gn-wisp" style={{ animationDelay: `${i * -1.1}s` }} stroke={url('wisp')} strokeWidth={i < 2 ? 10 : 7} />)}

          <g className="gn-float">
            {/* the body is steam: it winds out of the pot */}
            <g className="gn-tail">
              <path d="M232 384C290 376 334 340 318 300 308 280 280 286 282 304 284 316 298 316 301 306 303 322 280 330 270 314 260 292 286 266 314 278 354 298 338 366 262 398Z" fill={url('curl')} />
              <path d="M166 390C124 388 88 366 92 340 95 326 112 326 112 338 111 345 103 345 101 341 102 358 134 364 164 358Z" fill={url('curl')} />
              <path d="M151 300C152 326 124 336 136 356 146 372 176 366 172 402H230C226 374 268 372 268 346 268 326 250 324 249 300Z" fill={url('tail')} />
              <path d="M268 346C268 372 226 374 230 402H212C208 372 246 364 248 340 249 324 236 318 234 302L249 300C250 324 268 326 268 346Z" fill="var(--gn-skin-4)" opacity=".3" />
              <path d="M138 340C166 362 226 356 258 326 244 354 214 368 184 366 162 364 144 354 138 340Z" fill="var(--gn-steam)" opacity=".75" />
              <path d="M166 380C194 390 236 380 262 358 248 380 222 394 172 398Z" fill="var(--gn-steam)" opacity=".85" />
              <path d="M148 326C166 338 206 338 236 324" className="gn-line" stroke="var(--gn-steam)" strokeWidth="3" opacity=".6" />
              <path d="M140 346C137 356 146 362 156 366" className="gn-line" stroke="var(--gn-steam)" strokeWidth="4" opacity=".8" />
            </g>
            {/* chest, open waistcoat, pearls, sash */}
            <path d="M178 206H222V240H178Z" fill="var(--gn-skin-3)" /><path d="M178 216C190 230 210 230 222 216V240H178Z" fill="var(--gn-skin-4)" opacity=".5" />
            <path d="M136 268C134 242 160 232 200 232 240 232 266 242 264 268 263 286 252 300 248 310H152C148 300 137 286 136 268Z" fill={url('skin')} />
            <Both>
              <path d="M136 268C134 245 154 235 180 232 172 258 176 288 188 312H152C148 300 137 286 136 268Z" fill={url('cloth')} /><path d="M180 232C172 258 176 288 188 312" className="gn-line" stroke="var(--gn-gold-4)" strokeWidth="6" /><path d="M180 232C172 258 176 288 188 312" className="gn-line" stroke={url('gold')} strokeWidth="4" />
              {[258, 276, 294].map((y) => <circle key={y} cx={y === 294 ? 169 : 164} cy={y} r="3" fill="var(--gn-gold-1)" stroke="var(--gn-gold-4)" />)}
            </Both>
            {Array.from({ length: 11 }, (_, i) => (i - 5) / 5).map((t) => <circle key={t} cx={200 + 26 * Math.sin(t * 1.4)} cy={230 + 28 * Math.cos(t * 1.4)} r="4.200" fill="var(--gn-white)" stroke="var(--gn-gold-3)" strokeWidth="1" />)}
            <path d="M200 260 208 270 200 283 192 270Z" fill={url('gold')} stroke="var(--gn-gold-4)" /><path d="M200 265 204 270 200 277 196 270Z" fill="var(--gn-red-1)" />
            <path d="M149 300C170 312 230 312 251 300L254 318C230 332 170 332 146 318Z" fill={url('gold')} /><path d="M148 306C170 318 230 318 252 306M147 313C170 325 230 325 253 313" className="gn-line" stroke="var(--gn-gold-4)" strokeWidth="1.600" opacity=".7" />
            <path d="M176 316C168 330 170 342 162 354L176 350 180 358C186 344 186 330 188 318Z" fill={url('cloth')} stroke="var(--gn-gold-2)" strokeWidth="1.500" /><ellipse cx="182" cy="315" rx="10" ry="8" fill={url('cloth')} stroke="var(--gn-gold-2)" strokeWidth="2" />

            {/* arms that go behind the head */}
            <g data-on="listening" className="gn-arm gn-cup"><Arm paint={url('skin')} d="M250 258C296 268 316 236 302 196" /><Hand x={300} y={188} turn={-18} grip="cup" flip paint={url('skin')} /></g>
            {head}
            {/* arms in front */}
            <g data-on="idle listening" className="gn-arm"><Arm paint={url('skin')} d="M150 258C108 262 96 296 134 304" /><Hand x={140} y={304} turn={100} grip="fist" paint={url('skin')} /></g>
            <g data-on="idle" className="gn-arm gn-wave"><Arm paint={url('skin')} d="M250 258C278 278 306 276 316 246" /><Hand x={318} y={238} turn={16} grip="open" flip paint={url('skin')} /></g>
            <g data-on="thinking" className="gn-arm"><Arm paint={url('skin')} d="M150 258C104 282 132 306 164 262" /><Hand x={168} y={254} turn={24} grip="point" paint={url('skin')} /></g>
            <g data-on="speaking" className="gn-arm gn-talk-l"><Arm paint={url('skin')} d="M150 258C120 282 90 278 80 248" /><Hand x={78} y={240} turn={-22} grip="open" paint={url('skin')} /></g>
            <g data-on="speaking" className="gn-arm gn-talk-r"><Arm paint={url('skin')} d="M250 258C280 282 310 278 320 248" /><Hand x={322} y={240} turn={22} grip="open" flip paint={url('skin')} /></g>
            <g data-on="happy" className="gn-arm gn-cheer-l"><Arm paint={url('skin')} d="M150 258C104 262 84 226 82 188" /><Hand x={81} y={180} turn={-10} grip="open" paint={url('skin')} /></g>
            <g data-on="happy" className="gn-arm gn-cheer-r"><Arm paint={url('skin')} d="M250 258C296 262 316 226 318 188" /><Hand x={319} y={180} turn={10} grip="open" flip paint={url('skin')} /></g>
          </g>

          {/* the wooden spoon goes into the pot, so it lies between body and pot */}
          <g data-on="thinking" className="gn-arm gn-stir">
            <path d="M318 262 246 384" className="gn-line" stroke="var(--gn-hair-2)" strokeWidth="12" /><path d="M318 262 246 384" className="gn-line" stroke="var(--gn-wood)" strokeWidth="9" /><path d="M315 262 250 372" className="gn-line" stroke="var(--gn-steam)" strokeWidth="2" opacity=".6" />
            <Arm paint={url('skin')} d="M250 258C282 260 306 276 300 298" /><Hand x={302} y={294} turn={196} grip="fist" paint={url('skin')} />
          </g>

          {/* handi */}
          <Both><path d="M98 410C68 400 64 440 92 440" className="gn-line" stroke="var(--gn-gold-4)" strokeWidth="11" /><path d="M98 410C70 400 66 439 92 439" className="gn-line" stroke={url('gold')} strokeWidth="7" /></Both>
          <path d="M136 383C130 392 90 396 90 430 90 460 134 476 200 476 266 476 310 460 310 430 310 396 270 392 264 383A78 14 0 0 1 136 383Z" fill={url('pot')} />
          <path d="M136 383C130 392 90 396 90 430 90 460 134 476 200 476 266 476 310 460 310 430 310 396 270 392 264 383A78 14 0 0 1 136 383Z" fill={url('dark')} />
          {['M108 403C140 420 260 420 292 403', 'M92 440C126 464 274 464 308 440'].map((d) => <g key={d}><path d={d} className="gn-line" stroke="var(--gn-gold-4)" strokeWidth="2.800" /><path d={d} className="gn-line" stroke="var(--gn-gold-1)" strokeWidth="1.300" opacity=".85" transform="translate(0 2.400)" /></g>)}
          {petals.map((a) => (
            <g key={a} transform={`translate(${200 + 107 * Math.sin(a)} ${416 + 18 * Math.cos(a)}) scale(${Math.max(0.28, Math.cos(a)) * 1.25} 1.250)`}><path d="M0 10C-8 5-8-3 0-11 8-3 8 5 0 10Z" fill="var(--gn-gold-1)" fillOpacity=".3" stroke="var(--gn-gold-4)" strokeWidth="1.700" /><path d="M0 7V-4M-3.500 4C-3 1-2-1 0-3M3.500 4C3 1 2-1 0-3" className="gn-line" stroke="var(--gn-gold-4)" strokeWidth="1.200" /></g>
          ))}
          <path d="M116 402C100 414 102 440 118 454" className="gn-line" stroke="#fff" strokeWidth="7" opacity=".5" /><path d="M296 408C306 420 306 440 294 454" className="gn-line" stroke="var(--gn-skin-2)" strokeWidth="3.500" opacity=".85" />
          <path d="M120 371A80 14 0 0 0 280 371L277 382A78 14 0 0 1 123 382Z" fill={url('pot')} stroke="var(--gn-gold-4)" strokeWidth="1" /><path d="M122 373A79 14 0 0 0 278 373" className="gn-line" stroke="var(--gn-gold-1)" strokeWidth="2.200" opacity=".9" />
          {[[136, 374, 26], [166, 382, 22], [226, 383, 26], [262, 376, 24]].map(([x, y, r], i) => <circle key={x} className="gn-puff" style={{ animationDelay: `${i * -0.9}s` }} cx={x} cy={y - 8} r={r} fill={url('puff')} />)}

          <g data-on="listening" className="gn-rings">{[44, 64, 84].map((r, i) => <path key={r} style={{ animationDelay: `${i * -0.35}s` }} d={`M${306 + r * 0.72} ${158 - r * 0.7}A${r} ${r} 0 0 1 ${306 + r * 0.72} ${158 + r * 0.7}`} className="gn-line gn-ring" strokeWidth="6" />)}</g>
          <g data-on="thinking">{spices.map((s, i) => <g key={i} className="gn-orbit gn-front" style={{ '--at': i } as CSSProperties}><g transform="scale(1.350)">{s}</g></g>)}</g>
          <g data-on="happy"><Star x={40} y={120} r={15} /><Star x={356} y={96} r={18} delay={-0.5} /><Star x={64} y={64} r={9} delay={-0.9} /><Star x={330} y={44} r={10} delay={-1.3} /><Star x={22} y={250} r={9} delay={-0.3} /><Star x={376} y={236} r={12} delay={-1.1} /><Star x={128} y={10} r={8} delay={-0.7} /></g>
        </g>
      )}
    </svg>
  )
})
