import { useState, type FormEvent } from 'react'
import { api, type Meta, type User } from '../api'
import { Dialog } from './Dialog'
import { ProfileFields, type ProfileDraft } from './ProfileFields'

export function ProfileDialog({ user, meta, onSaved, onClose }: { user: User; meta: Meta; onSaved: (u: User) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<ProfileDraft>({
    name: user.name, city: user.city, address: user.address, diet: user.diet, allergens: user.allergens, budget: user.budget,
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      onSaved(await api<User>('/api/me', 'PATCH', draft))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title="Your profile" onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <ProfileFields value={draft} meta={meta} onChange={setDraft} />
        {error && <p role="alert" className="rounded-lg bg-chilli-soft px-3 py-2 text-chilli">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-quiet" onClick={onClose}>Cancel</button>
          <button className="btn-main" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
        </div>
      </form>
    </Dialog>
  )
}
