const paths = {
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3',
  send: 'M5 12h14M13 6l6 6-6 6',
  stop: 'M7 7h10v10H7z',
  sound: 'M4 10v4h4l5 4V6l-5 4H4ZM16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11',
  mute: 'M4 10v4h4l5 4V6l-5 4H4ZM17 10l4 4M21 10l-4 4',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 6l6 6-6 6',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  shield: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3ZM12 8v5M12 16v.01',
  chat: 'M4 5h16v11H9l-5 4V5Z',
  bag: 'M5 8h14l-1 12H6L5 8ZM9 8V7a3 3 0 0 1 6 0v1',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 4-6 8-6s8 2 8 6',
  edit: 'M4 20h4L19 9l-4-4L4 16v4Z',
  exit: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  people: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM2.500 20c0-3.600 3-5.500 6.500-5.500s6.500 1.900 6.500 5.500M16 4.500a3.500 3.500 0 0 1 0 6.300M18.500 15c1.900.9 3 2.600 3 5',
  share: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7',
  pin: 'M12 21s7-6 7-11a7 7 0 1 0-14 0c0 5 7 11 7 11ZM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  star: 'M12 4l2.400 5 5.600.7-4.100 3.800 1.100 5.500-5-2.800-5 2.800 1.100-5.500L4 9.700 9.600 9 12 4Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  chilli: 'M15 6c0-2 1-3 3-3M12 7c3-2 6-1 6 2 0 6-6 11-14 11 4-2 6-5 6-9 0-2 .5-3 2-4Z',
  lamp: 'M4 13h12c3 0 4-2 5-4-3 0-4 1-5 2H9c0-2 1-3 3-3M4 13c0 4 3 6 7 6s6-3 6-6M8 19l-1 2h8l-1-2',
  talk: 'M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16 16l4 4',
  repeat: 'M4 12a7 7 0 0 1 12-5l3 3M19 5v5h-5M20 12a7 7 0 0 1-12 5l-3-3M5 19v-5h5',
  heart: 'M12 20S4 15 4 9a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11Z',
  down: 'M6 9l6 6 6-6',
} as const
export type IconName = keyof typeof paths

export function Icon({ name, size = 20, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function Logo({ size = 32 }: { size?: number }) {
  return <img src="/twig.svg" alt="" width={size} height={size} />
}

/** The square-and-dot mark printed on food packaging in India. */
export function DietMark({ diet }: { diet: string }) {
  const color = diet === 'nonveg' ? '#a5401f' : diet === 'eggetarian' ? '#c98a00' : '#1c8a4c'
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className="shrink-0">
      <rect x="1" y="1" width="14" height="14" rx="2" fill="#fff" stroke={color} strokeWidth="2" />
      {diet === 'nonveg' ? <path d="M8 4l4 7H4z" fill={color} /> : <circle cx="8" cy="8" r="3.500" fill={color} />}
    </svg>
  )
}
