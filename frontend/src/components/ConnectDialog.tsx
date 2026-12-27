import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api, type McpToken, type Meta } from '../api'
import { day } from '../format'
import { Dialog, Note } from './Dialog'
import { Icon } from './Icon'

/** Code on a dark slate, like the specials board of a restaurant, with a button to copy it. */
function Copyable({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
    setTimeout(() => setState('idle'), 2500)
  }
  return (
    <div className="cut bg-[#26130f] text-[#fff2da] [--cut:10px]">
      <div className="flex items-center justify-between gap-3 border-b border-white/15 pr-1.5 pl-4">
        <span className="min-w-0 truncate text-sm font-semibold text-[#ffd894]">{label}</span>
        <button type="button" className="inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3 text-sm font-bold text-[#fff2da] hover:text-haldi focus-visible:outline-haldi!" onClick={copy} aria-label={`Copy ${label}`}>
          {state === 'copied' && <Icon name="check" size={16} className="text-[#9fdaa8]" />}
          <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy by hand' : 'Copy'}</span>
        </button>
      </div>
      <pre tabIndex={0} className="overflow-x-auto px-4 py-3 font-mono text-sm leading-relaxed focus-visible:outline-haldi! focus-visible:-outline-offset-4">{text}</pre>
    </div>
  )
}

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children?: ReactNode }) {
  return (
    <li className="relative flex gap-4 pb-6 last:pb-0 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:top-10 [&:not(:last-child)]:before:bottom-1 [&:not(:last-child)]:before:left-[1.125rem] [&:not(:last-child)]:before:border-l-2 [&:not(:last-child)]:before:border-dotted [&:not(:last-child)]:before:border-brass/50">
      <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-full font-display text-lg leading-none ${done ? 'bg-leaf text-on-leaf' : 'bg-wine text-on-wine'}`}>{done ? <Icon name="check" size={18} /> : n}</span>
      <div className="min-w-0 flex-1 pt-1">
        <h3 className="text-lg leading-snug font-bold">{title}</h3>
        {children && <div className="mt-2 space-y-3">{children}</div>}
      </div>
    </li>
  )
}

export function ConnectDialog({ meta, onClose }: { meta: Meta; onClose: () => void }) {
  const [tokens, setTokens] = useState<McpToken[] | null>(null)
  const [created, setCreated] = useState<McpToken | null>(null)
  const [label, setLabel] = useState('My assistant')
  const [client, setClient] = useState<'claude' | 'cursor'>('claude')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const attempt = async (work: () => Promise<void>) => {
    setError('')
    setBusy(true)
    try { await work() } catch (err) { setError((err as Error).message) }
    setBusy(false)
  }
  const refresh = async () => setTokens(await api<McpToken[]>('/api/me/tokens'))
  useEffect(() => { void attempt(refresh) }, [])

  const create = (e: FormEvent) => {
    e.preventDefault()
    void attempt(async () => {
      setCreated(await api<McpToken>('/api/me/tokens', 'POST', { label: label.trim() || 'My assistant' }))
      await refresh()
    })
  }
  const revoke = (id: string) => attempt(async () => {
    await api(`/api/me/tokens/${id}`, 'DELETE')
    if (created?.id === id) setCreated(null)
    await refresh()
  })

  const auth = `Bearer ${created?.token}`
  const config = client === 'cursor'
    ? { mcpServers: { twiggy: { url: meta.mcp_url, headers: { Authorization: auth } } } }
    : { mcpServers: { twiggy: { command: 'npx', args: ['-y', 'mcp-remote', meta.mcp_url, '--header', 'Authorization:${TWIGGY_AUTH}'], env: { TWIGGY_AUTH: auth } } } }

  return (
    <Dialog title="Connect your assistant" onClose={onClose}>
      <p className="mb-6 text-mute">Order from Claude Desktop, Cursor or any assistant that supports MCP. Your diet and allergy rules apply there too.</p>
      {error && <Note tone="error" className="mb-5">{error}</Note>}
      <ol>
        <Step n={1} title={created?.token ? 'Your token is ready' : 'Create a token'} done={Boolean(created?.token)}>
          {created?.token ? (
            <>
              <Note tone="info" icon="shield" live={false}>Copy this now. The token is shown only once, and anyone who has it can order as you.</Note>
              <Copyable label="Token" text={created.token} />
            </>
          ) : (
            <form onSubmit={create} className="flex flex-wrap items-end gap-3">
              <div className="min-w-48 flex-1">
                <label className="label" htmlFor="token-label">Name this connection</label>
                <input id="token-label" className="field" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
              </div>
              <button className="btn-main min-h-12 max-sm:w-full" disabled={busy}>Create token</button>
            </form>
          )}
        </Step>
        <Step n={2} title="Add Twiggy to your assistant">
          {created?.token && (
            <>
              <div role="group" aria-label="Assistant" className="flex gap-2.5">
                {(['claude', 'cursor'] as const).map((c) => (
                  <button key={c} type="button" aria-pressed={client === c} onClick={() => setClient(c)} className="chip flex-1 justify-center px-2 font-semibold whitespace-nowrap aria-pressed:bg-haldi-soft! aria-pressed:text-haldi-ink">
                    {client === c && <Icon name="check" size={16} className="max-sm:hidden" />}{c === 'claude' ? 'Claude Desktop' : 'Cursor'}
                  </button>
                ))}
              </div>
              <p className="text-[15px] text-mute">
                {client === 'claude' ? 'In Claude Desktop, open Settings, Developer, Edit Config, paste this and restart. It needs Node.js on your computer.' : 'Save this in your project or home folder, then turn on "twiggy" in Cursor’s MCP settings.'}
              </p>
              <Copyable label={client === 'claude' ? 'claude_desktop_config.json' : '.cursor/mcp.json'} text={JSON.stringify(config, null, 2)} />
              <Copyable label="Server address" text={meta.mcp_url} />
            </>
          )}
        </Step>
        <Step n={3} title="Ask it for food">
          <p className="text-mute">Try “Order me a masala dosa from Twiggy”. It shows you the total and waits for your yes.</p>
        </Step>
      </ol>

      <h3 className="mt-7 mb-2 border-t border-line pt-5 text-lg font-bold">Active connections</h3>
      {tokens === null ? <p className={`text-mute ${error ? '' : 'pulse'}`}>{error ? 'Could not load your connections.' : 'Loading…'}</p> : tokens.length === 0 ? <p className="text-mute">None yet.</p> : (
        <ul className="divide-y divide-line">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sunk text-brass"><Icon name="plug" size={18} /></span>
              <span className="min-w-0 flex-1 leading-snug">
                <span className="block truncate font-semibold">{t.label || 'Unnamed'}</span>
                <span className="text-sm text-mute">works until {day(t.expires_at)}</span>
              </span>
              <button type="button" className="btn-icon text-chilli hover:bg-chilli-soft hover:text-chilli" disabled={busy} onClick={() => revoke(t.id)} aria-label={`Disconnect ${t.label}`} title="Disconnect"><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
