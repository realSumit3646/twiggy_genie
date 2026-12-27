import { useEffect, useState, type FormEvent } from 'react'
import { api, type McpToken, type Meta } from '../api'
import { day } from '../format'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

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
    <div>
      <div className="mb-1 flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">{label}</span>
        <button type="button" className="min-h-8 rounded px-2 text-sm font-semibold text-leaf hover:bg-sunk" onClick={copy} aria-label={`Copy ${label}`}>
          <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy by hand' : 'Copy'}</span>
        </button>
      </div>
      <pre tabIndex={0} className="overflow-x-auto rounded-lg bg-sunk p-3 font-mono text-[13px] leading-relaxed">{text}</pre>
    </div>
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
      <p className="mb-4 text-mute">Order from Claude Desktop, Cursor or any assistant that supports MCP. Your diet and allergy rules apply there too.</p>
      {!created && (
        <form onSubmit={create} className="mb-5 flex items-end gap-2">
          <div className="flex-1">
            <label className="label" htmlFor="token-label">Name this connection</label>
            <input id="token-label" className="field" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <button className="btn-main min-h-11" disabled={busy}>Create token</button>
        </form>
      )}
      {created?.token && (
        <div className="mb-5 space-y-4">
          <p className="rounded-lg bg-haldi-soft px-3 py-2 text-haldi-ink">Copy this now. The token is shown only once, and anyone who has it can order as you.</p>
          <Copyable label="Token" text={created.token} />
          <Copyable label="Server address" text={meta.mcp_url} />
          <div role="group" aria-label="Assistant" className="flex gap-1 rounded-lg bg-sunk p-1">
            {(['claude', 'cursor'] as const).map((c) => (
              <button key={c} type="button" aria-pressed={client === c} onClick={() => setClient(c)} className={`min-h-9 flex-1 rounded-md font-semibold ${client === c ? 'bg-panel' : 'text-mute'}`}>
                {c === 'claude' ? 'Claude Desktop' : 'Cursor'}
              </button>
            ))}
          </div>
          <Copyable label={client === 'claude' ? 'claude_desktop_config.json' : '.cursor/mcp.json'} text={JSON.stringify(config, null, 2)} />
          <p className="text-sm text-mute">
            {client === 'claude' ? 'In Claude Desktop, open Settings, Developer, Edit Config, paste this and restart. It needs Node.js on your computer.' : 'Save this in your project or home folder, then turn on "twiggy" in Cursor’s MCP settings.'}
          </p>
        </div>
      )}
      {error && <p role="alert" className="mb-4 rounded-lg bg-chilli-soft px-3 py-2 text-chilli">{error}</p>}
      <h3 className="mb-1 font-bold">Active connections</h3>
      {tokens === null ? <p className="text-mute">{error ? 'Could not load your connections.' : 'Loading…'}</p> : tokens.length === 0 ? <p className="text-mute">None yet.</p> : (
        <ul className="divide-y divide-line">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">{t.label || 'Unnamed'}</span>
              <span className="text-sm text-mute">until {day(t.expires_at)}</span>
              <button type="button" className="btn-icon" disabled={busy} onClick={() => revoke(t.id)} aria-label={`Disconnect ${t.label}`}><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
