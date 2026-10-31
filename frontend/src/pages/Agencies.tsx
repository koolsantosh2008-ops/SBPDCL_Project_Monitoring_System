import { useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Building2, Mail, Pencil, Phone, Plus, Users } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import type { Agency } from '@/lib/types'
import { cr } from '@/lib/format'
import { Button, Card, ErrorState, Field, Loading, Modal, PageHeader, Progress, inputCls } from '@/components/ui'

export default function Agencies() {
  const user = useUser()
  const { data, error, loading, reload } = useApi(api.agencies)
  const [editing, setEditing] = useState<Agency | 'new' | null>(null)
  if (error) return <ErrorState error={error} onRetry={reload} />
  if (loading || !data) return <Loading />
  const isAdmin = user.role === 'ADMIN'

  return (
    <div>
      <PageHeader
        eyebrow="Contractors"
        title="Executing agencies"
        subtitle={isAdmin ? 'Register agencies here, then add their users under Users & Audit.' : 'Empanelled agencies, their work in your area and submission quality.'}
        actions={isAdmin && <Button onClick={() => setEditing('new')}><Plus size={16} /> Register agency</Button>}
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.map((a) => {
          const returnRate = a.submissionCount ? Math.round((a.returnedCount / a.submissionCount) * 100) : 0
          return (
            <Card key={a.id} className={clsx('p-5', !a.isActive && 'opacity-60')}>
              <div className="flex items-start gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-ink-800 to-ink-950 text-volt-400"><Building2 size={20} /></div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-ink-900">{a.name} {!a.isActive && <span className="ml-1 rounded bg-ink-100 px-1.5 text-[11px] text-ink-500">Inactive</span>}</div>
                  <div className="text-xs text-ink-400">{a.gstin ? `GSTIN ${a.gstin}` : 'GSTIN not recorded'}</div>
                </div>
                {isAdmin && <button onClick={() => setEditing(a)} className="rounded-lg p-2 text-ink-400 hover:bg-ink-100 hover:text-ink-700" aria-label="Edit"><Pencil size={15} /></button>}
              </div>
              <div className="mt-5 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-ink-50 p-2.5"><div className="font-display text-lg font-extrabold text-ink-900">{a.projectCount}</div><div className="text-[11px] text-ink-400">Projects</div></div>
                <div className="rounded-xl bg-ink-50 p-2.5"><div className="font-display text-lg font-extrabold text-ink-900">{cr(Math.round(a.awardedCr))}</div><div className="text-[11px] text-ink-400">Awarded · {a.awardedCr ? Math.round((a.paidCr / a.awardedCr) * 100) : 0}% paid</div></div>
                <div className="rounded-xl bg-ink-50 p-2.5" title="Progress updates returned or rejected by engineers"><div className="font-display text-lg font-extrabold text-ink-900">{returnRate}%</div><div className="text-[11px] text-ink-400">Returned</div></div>
              </div>
              <div className="mt-4">
                <div className="mb-1 flex justify-between text-xs"><span className="text-ink-400">Avg. physical progress</span><span className="font-semibold text-ink-800">{a.avgPhysical}% <span className="font-normal text-ink-400">· {a.avgSlippage > 0 ? `${a.avgSlippage} pts behind` : 'on/ahead of plan'}</span></span></div>
                <Progress value={a.avgPhysical} size="sm" />
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink-50 pt-3 text-xs text-ink-500">
                {a.contactPerson && <span>{a.contactPerson}</span>}
                {a.email && <span className="flex items-center gap-1"><Mail size={12} /> {a.email}</span>}
                {a.phone && <span className="flex items-center gap-1"><Phone size={12} /> {a.phone}</span>}
                <span className="flex items-center gap-1"><Users size={12} /> {a.userCount} user{a.userCount !== 1 && 's'}</span>
                {a.projectCount > 0 && <Link to={`/projects?q=${encodeURIComponent(a.name)}`} className="ml-auto font-semibold text-grid-600 hover:underline">Projects →</Link>}
              </div>
            </Card>
          )
        })}
      </div>
      {editing && <AgencyForm agency={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />}
    </div>
  )
}

function AgencyForm({ agency, onClose, onSaved }: { agency: Agency | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: agency?.name ?? '', gstin: agency?.gstin ?? '', contactPerson: agency?.contactPerson ?? '', email: agency?.email ?? '',
    phone: agency?.phone ?? '', address: agency?.address ?? '', isActive: agency?.isActive ?? true,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    setBusy(true)
    setError('')
    const body = { ...f, gstin: f.gstin.trim() || null, email: f.email.trim() || null }
    try {
      agency ? await api.updateAgency(agency.id, body) : await api.createAgency(body)
      onSaved()
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={agency ? `Edit ${agency.name}` : 'Register agency'} onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || f.name.trim().length < 3}>{agency ? 'Save' : 'Register'}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Agency name"><input value={f.name} onChange={up('name')} className={inputCls} /></Field></div>
        <Field label="GSTIN"><input value={f.gstin} onChange={up('gstin')} className={inputCls} placeholder="10ABCDE1234F1Z5" /></Field>
        <Field label="Contact person"><input value={f.contactPerson} onChange={up('contactPerson')} className={inputCls} /></Field>
        <Field label="Email"><input value={f.email} onChange={up('email')} className={inputCls} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={up('phone')} className={inputCls} /></Field>
        <div className="sm:col-span-2"><Field label="Address"><input value={f.address} onChange={up('address')} className={inputCls} /></Field></div>
        {agency && (
          <label className="flex items-center gap-2 text-sm text-ink-700 sm:col-span-2">
            <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} className="h-4 w-4 accent-ink-900" />
            Active (unticking signs out all of this agency's users and hides it from new projects)
          </label>
        )}
      </div>
      {error && <div className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
    </Modal>
  )
}
