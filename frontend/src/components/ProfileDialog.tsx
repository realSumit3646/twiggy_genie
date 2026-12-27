import { useState, type FormEvent } from 'react'
import { api, type Meta, type User } from '../api'
import { Dialog, Note } from './Dialog'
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
    <Dialog
      title="Your profile" onClose={onClose}
      footer={
        <div className="space-y-3">
          {error && <Note tone="error">{error}</Note>}
          <div className="flex justify-end gap-3">
            <button type="button" className="btn-quiet" onClick={onClose}>Cancel</button>
            <button form="profile-form" className="btn-main max-sm:flex-1" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
          </div>
        </div>
      }
    >
      <form id="profile-form" onSubmit={save}>
        <ProfileFields value={draft} meta={meta} onChange={setDraft} />
      </form>
    </Dialog>
  )
}
