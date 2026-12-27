import { Fragment, type ReactNode } from 'react'

// A deliberately small renderer. Model text only ever becomes React text nodes, so any HTML in it stays inert.
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g).map((t, i) => {
    if (t.length > 4 && t.startsWith('**') && t.endsWith('**')) return <strong key={i}>{t.slice(2, -2)}</strong>
    if (t.length > 2 && t.startsWith('`') && t.endsWith('`')) return <code key={i}>{t.slice(1, -1)}</code>
    if (t.length > 2 && t.startsWith('*') && t.endsWith('*')) return <em key={i}>{t.slice(1, -1)}</em>
    return <Fragment key={i}>{t}</Fragment>
  })
}

const BULLET = /^\s*[-*•]\s+/
const NUMBER = /^\s*\d+[.)]\s+/

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]
    const marker = BULLET.test(line) ? BULLET : NUMBER.test(line) ? NUMBER : null
    if (marker) {
      const start = i
      const items: string[] = []
      while (i < lines.length && marker.test(lines[i])) items.push(lines[i++].replace(marker, ''))
      const List = marker === NUMBER ? 'ol' : 'ul'
      out.push(
        <List key={start} className={`space-y-1.5 pl-5 marker:text-brass ${marker === NUMBER ? 'list-decimal marker:font-bold' : 'list-disc'}`}>
          {items.map((item, n) => <li key={n}>{inline(item)}</li>)}
        </List>,
      )
    } else if (line.trim()) {
      const heading = /^#{1,6}\s+/.exec(line)
      out.push(<p key={i}>{heading ? <strong>{line.slice(heading[0].length)}</strong> : inline(line)}</p>)
      i++
    } else i++
  }
  return <div className="space-y-2.5 text-[17px] leading-relaxed break-words">{out}</div>
}
