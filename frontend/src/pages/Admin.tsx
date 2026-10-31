import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowRightLeft, Copy, FolderKanban, KeyRound, Lock, Plus, Search, ShieldCheck, ShieldOff, UserCheck, UserX } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import type { AdminUser, OfficeCircle, OfficeLevel, Role } from '@/lib/types'
import { dateTime } from '@/lib/format'
import { Button, Card, CardHeader, ErrorState, Field, Loading, Modal, PageHeader, inputCls } from '@/components/ui'
import { OfficePicker, type OfficeValue } from '@/components/office'
import { ROLE_LABEL } from '@/layouts/AppShell'

const ROLE_CHIP: Record<Role, string> = { ADMIN: 'bg-ink-900 text-white', OFFICER: 'bg-grid-500/10 text-grid-700', ENGINEER: 'bg-teal-50 text-teal-700', AGENCY: 'bg-volt-50 text-volt-700' }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export default function Admin() {
  const me = useUser()
  const users = useApi(api.users)
  const audit = useApi(() => api.audit(60))
  const [adding, setAdding] = useState(false)
  const [secret, setSecret] = useState<{ login: string; password: string } | null>(null)
  const [mapping, setMapping] = useState<AdminUser | null>(null)
  const [handover, setHandover] = useState<AdminUser | null>(null)
  const [role, setRole] = useState<Role | ''>('')
  const [q, setQ] = useState('')

  const toggleActive = async (u: AdminUser) => {
    if (!confirm(`${u.isActive ? 'Deactivate' : 'Reactivate'} ${u.loginId}? ${u.isActive ? 'They will be signed out immediately.' : ''}`)) return
    await api.updateUser(u.id, { isActive: !u.isActive })
    users.reload()
    audit.reload()
  }
  const reset = async (u: AdminUser) => {
    if (!confirm(`Reset password for ${u.loginId}? Current sessions will end.`)) return
    const r = await api.resetPassword(u.id)
    setSecret({ login: u.loginId, password: r.temporaryPassword })
    users.reload()
    audit.reload()
  }

  const list = useMemo(() => users.data?.filter((u) => (!role || u.role === role) && (!q || `${u.loginId} ${u.name} ${u.officeName ?? ''} ${u.agencyName ?? ''}`.toLowerCase().includes(q.toLowerCase()))), [users.data, role, q])

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Administration" title="Users & audit" subtitle="Post-based logins for SBPDCL offices (e.g. eee@bhabhua) and named logins for agency staff." actions={<Button onClick={() => setAdding(true)}><Plus size={16} /> Add user</Button>} />

      <Card>
        <CardHeader title="Users" subtitle={users.data ? `${users.data.length} accounts · ${users.data.filter((u) => u.isActive).length} active` : ''} action={
          <div className="flex gap-2">
            <div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Login, name, office" className={clsx(inputCls, '!w-48 !py-1.5 !pl-8')} /></div>
            <select value={role} onChange={(e) => setRole(e.target.value as Role | '')} className={clsx(inputCls, '!w-40 !py-1.5')}>
              <option value="">All roles</option>
              {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </div>
        } />
        {users.error ? <div className="p-5"><ErrorState error={users.error} onRetry={users.reload} /></div> : !list ? <Loading /> : (
          <div className="max-h-[640px] overflow-auto p-2">
            <table className="w-full min-w-[1040px] text-sm">
              <thead className="sticky top-0 bg-white"><tr className="text-left text-xs uppercase text-ink-400"><th className="px-3 py-2">Login ID</th><th className="px-3 py-2">Held by</th><th className="px-3 py-2">Role · office</th><th className="px-3 py-2">Projects visible</th><th className="px-3 py-2">Security</th><th className="px-3 py-2">Last login</th><th className="px-3 py-2" /></tr></thead>
              <tbody>
                {list.map((u) => (
                  <tr key={u.id} className={clsx('border-t border-ink-50', !u.isActive && 'opacity-50')}>
                    <td className="px-3 py-3 font-mono text-[13px] font-semibold text-ink-900">{u.loginId}{u.email && <div className="font-sans text-xs font-normal text-ink-400">{u.email}</div>}</td>
                    <td className="px-3 py-3"><div className="font-medium text-ink-800">{u.name}</div><div className="text-xs text-ink-400">{u.designation}</div></td>
                    <td className="px-3 py-3"><span className={clsx('rounded-full px-2.5 py-0.5 text-xs font-semibold', ROLE_CHIP[u.role])}>{u.role}</span><div className="mt-1 text-xs text-ink-400">{u.agencyName ?? u.officeName ?? 'HQ · all circles'}</div></td>
                    <td className="px-3 py-3 text-xs">
                      {u.role === 'AGENCY' || u.role === 'ENGINEER' ? (
                        <button onClick={() => setMapping(u)} className="group text-left">
                          <span className={clsx('font-medium', u.mappedProjects ? 'text-volt-700' : 'text-ink-600')}>{u.mappedProjects ? `${u.mappedProjects} mapped only` : `All ${u.role === 'AGENCY' ? 'agency' : 'area'} projects`}</span>
                          <span className="block font-semibold text-grid-600 group-hover:underline">Change</span>
                        </button>
                      ) : <span className="text-ink-400">By office</span>}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {u.mfaEnabled ? <span className="flex items-center gap-1 font-medium text-green-700"><ShieldCheck size={14} /> OTP on</span> : <span className="flex items-center gap-1 text-ink-400"><ShieldOff size={14} /> OTP off</span>}
                      {u.isLocked && <span className="mt-1 flex items-center gap-1 font-medium text-red-700"><Lock size={12} /> Locked</span>}
                    </td>
                    <td className="px-3 py-3 text-xs text-ink-500">{u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Never'}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      {u.role !== 'AGENCY' && u.role !== 'ADMIN' && <Button variant="ghost" className="!px-2.5 text-xs" onClick={() => setHandover(u)}><ArrowRightLeft size={14} /> Hand over</Button>}
                      <Button variant="ghost" className="!px-2.5 text-xs" onClick={() => reset(u)}><KeyRound size={14} /> Reset</Button>
                      {u.id !== me.id && <Button variant="ghost" className="!px-2.5 text-xs" onClick={() => toggleActive(u)}>{u.isActive ? <><UserX size={14} /> Deactivate</> : <><UserCheck size={14} /> Activate</>}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Audit log" subtitle="Append-only (enforced by a database trigger). Shows the post login and who held it at the time." />
        {!audit.data ? <Loading /> : (
          <ul className="divide-y divide-ink-50 p-2 font-mono text-xs">
            {audit.data.map((a) => (
              <li key={a.id} className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-2.5">
                <span className="w-36 text-ink-400">{dateTime(a.at)}</span>
                <span className="w-40 font-semibold text-ink-800">{a.action}</span>
                <span className="w-36 text-grid-700">{a.actorLogin ?? 'system'}</span>
                <span className="text-ink-700">{a.actorName ?? ''}</span>
                <span className="text-ink-400">{a.entity}:{a.entityId.slice(0, 8)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {adding && <NewUser onClose={() => setAdding(false)} onCreated={(login, password) => { setAdding(false); setSecret({ login, password }); users.reload(); audit.reload() }} />}
      {mapping && <MapProjects user={mapping} onClose={() => setMapping(null)} onSaved={() => { setMapping(null); users.reload(); audit.reload() }} />}
      {handover && <Handover user={handover} onClose={() => setHandover(null)} onSaved={async (resetPw) => {
        const u = handover
        setHandover(null)
        if (resetPw) { const r = await api.resetPassword(u.id); setSecret({ login: u.loginId, password: r.temporaryPassword }) }
        users.reload(); audit.reload()
      }} />}
      {secret && (
        <Modal title="Temporary password" onClose={() => setSecret(null)} footer={<Button onClick={() => setSecret(null)}>Done</Button>}>
          <p className="text-sm text-ink-600">Give this to the holder of <b className="font-mono">{secret.login}</b> through a secure channel. It is shown only once.</p>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-ink-50 px-4 py-3 font-mono text-lg font-bold text-ink-900">
            {secret.password}
            <button onClick={() => navigator.clipboard?.writeText(secret.password)} className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100" aria-label="Copy"><Copy size={16} /></button>
          </div>
        </Modal>
      )}
    </div>
  )
}

const LEVELS_FOR: Record<Role, OfficeLevel[]> = { ENGINEER: ['SECTION', 'SUBDIVISION'], OFFICER: ['DIVISION', 'CIRCLE', 'HQ'], AGENCY: [], ADMIN: [] }
const LEVEL_LABEL: Record<OfficeLevel, string> = { SECTION: 'Section (JEE)', SUBDIVISION: 'Subdivision (AEE)', DIVISION: 'Division (EEE)', CIRCLE: 'Circle (ESE)', HQ: 'Headquarters' }
const POST_PREFIX: Record<OfficeLevel, string> = { SECTION: 'jee', SUBDIVISION: 'aee', DIVISION: 'eee', CIRCLE: 'ese', HQ: 'hq' }
const DESIGNATION: Record<OfficeLevel, string> = { SECTION: 'Junior Electrical Engineer (JEE)', SUBDIVISION: 'Assistant Electrical Engineer (AEE)', DIVISION: 'Executive Electrical Engineer (EEE)', CIRCLE: 'Electrical Superintending Engineer (ESE)', HQ: '' }

function officeName(offices: OfficeCircle[], level: OfficeLevel, v: OfficeValue) {
  const c = offices.find((x) => x.id === v.circleId)
  const d = c?.divisions.find((x) => x.id === v.divisionId)
  const s = d?.subdivisions.find((x) => x.id === v.subdivisionId)
  const sec = s?.sections.find((x) => x.id === v.sectionId)
  return { CIRCLE: c?.name, DIVISION: d?.name, SUBDIVISION: s?.name, SECTION: sec?.name, HQ: undefined }[level]
}

function NewUser({ onClose, onCreated }: { onClose: () => void; onCreated: (login: string, password: string) => void }) {
  const offices = useApi(api.offices)
  const agencies = useApi(api.agencies)
  const [role, setRole] = useState<Role>('ENGINEER')
  const [level, setLevel] = useState<OfficeLevel>('SECTION')
  const [office, setOffice] = useState<OfficeValue>({})
  const [f, setF] = useState({ loginId: '', name: '', mobile: '', email: '', designation: '', employeeId: '', agencyId: '' })
  const [touchedLogin, setTouchedLogin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })

  // Suggest a post-based login (jee@dobhi-1) from the chosen office.
  const place = offices.data ? officeName(offices.data, level, office) : undefined
  const suggested = role === 'AGENCY' || role === 'ADMIN' ? '' : place ? `${POST_PREFIX[level]}@${slug(place)}` : ''
  const loginId = touchedLogin ? f.loginId : suggested || f.loginId
  const officeId = { SECTION: office.sectionId, SUBDIVISION: office.subdivisionId, DIVISION: office.divisionId, CIRCLE: office.circleId, HQ: null }[level]

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await api.createUser({
        loginId: loginId.trim().toLowerCase(), name: f.name.trim(), role, designation: f.designation || DESIGNATION[level] || undefined,
        mobile: f.mobile || undefined, email: f.email || undefined, employeeId: f.employeeId || undefined,
        agencyId: role === 'AGENCY' ? f.agencyId || null : null,
        office: role === 'ENGINEER' || role === 'OFFICER' ? { level, id: officeId ?? null } : undefined,
      })
      onCreated(loginId, r.temporaryPassword)
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }

  const depth = level === 'HQ' ? null : level
  return (
    <Modal title="Add user" onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !loginId || !f.name}>Create & get password</Button></>}>
      {!offices.data || !agencies.data ? <Loading /> : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role">
              <select value={role} onChange={(e) => { const r = e.target.value as Role; setRole(r); setLevel(LEVELS_FOR[r][0] ?? 'HQ'); setOffice({}) }} className={inputCls}>
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </Field>
            {(role === 'ENGINEER' || role === 'OFFICER') && (
              <Field label="Post level">
                <select value={level} onChange={(e) => { setLevel(e.target.value as OfficeLevel); setOffice({}) }} className={inputCls}>
                  {LEVELS_FOR[role].map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                </select>
              </Field>
            )}
            {role === 'AGENCY' && (
              <Field label="Agency" hint="Not listed? Register it on the Agencies page first.">
                <select value={f.agencyId} onChange={up('agencyId')} className={inputCls}>
                  <option value="">Select agency…</option>
                  {agencies.data.filter((a) => a.isActive).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
            )}
          </div>
          {depth && <div className="grid gap-4 sm:grid-cols-4"><OfficePicker offices={offices.data} depth={depth} value={office} onChange={setOffice} /></div>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Login ID" hint={suggested ? 'Post-based login; stays with the post when officers are transferred' : 'e.g. ravi@maaelectrical'}>
              <input value={loginId} onChange={(e) => { setTouchedLogin(true); setF({ ...f, loginId: e.target.value }) }} className={clsx(inputCls, 'font-mono')} />
            </Field>
            <Field label="Name of current holder"><input value={f.name} onChange={up('name')} className={inputCls} /></Field>
            <Field label="Mobile" hint="Receives the login OTP"><input value={f.mobile} onChange={up('mobile')} className={inputCls} placeholder="10-digit mobile" /></Field>
            <Field label="Email (optional)"><input value={f.email} onChange={up('email')} className={inputCls} /></Field>
            <Field label="Designation"><input value={f.designation} onChange={up('designation')} placeholder={DESIGNATION[level] || 'Site Engineer'} className={inputCls} /></Field>
            {role !== 'AGENCY' && <Field label="Employee ID (optional)"><input value={f.employeeId} onChange={up('employeeId')} className={inputCls} /></Field>}
          </div>
          {error && <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        </div>
      )}
    </Modal>
  )
}

// Transfer: the post login stays; the holder changes. History keeps the old holder's name.
function Handover({ user, onClose, onSaved }: { user: AdminUser; onClose: () => void; onSaved: (resetPassword: boolean) => void }) {
  const [f, setF] = useState({ name: '', mobile: '', employeeId: '' })
  const [resetPw, setResetPw] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api.updateUser(user.id, { name: f.name.trim(), mobile: f.mobile.trim() })
      onSaved(resetPw)
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Hand over ${user.loginId}`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || f.name.trim().length < 2 || !/^[6-9]\d{9}$/.test(f.mobile)}>Hand over</Button></>}>
      <p className="text-sm text-ink-600">Currently held by <b>{user.name}</b>. Past approvals keep showing their name; new actions will show the new holder. Their sessions end now.</p>
      <div className="mt-4 space-y-4">
        <Field label="New holder's name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={inputCls} /></Field>
        <Field label="New holder's mobile" hint="Login OTP goes here"><input value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} className={inputCls} placeholder="10-digit mobile" /></Field>
        <label className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" checked={resetPw} onChange={(e) => setResetPw(e.target.checked)} className="h-4 w-4 accent-ink-900" /> Issue a new temporary password</label>
      </div>
      {error && <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
    </Modal>
  )
}

function MapProjects({ user, onClose, onSaved }: { user: AdminUser; onClose: () => void; onSaved: () => void }) {
  const { data, error } = useApi(() => api.userProjects(user.id), [user.id])
  const [mode, setMode] = useState<'all' | 'selected' | null>(null)
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState('')

  const scopeName = user.role === 'AGENCY' ? user.agencyName : user.officeName
  const effMode = mode ?? (data?.restricted ? 'selected' : 'all')
  const sel = picked ?? new Set(data?.candidates.filter((c) => c.mapped).map((c) => c.id) ?? [])
  const toggle = (id: string) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setPicked(n) }
  const shown = data?.candidates.filter((c) => !q || `${c.code} ${c.name} ${c.scheme}`.toLowerCase().includes(q.toLowerCase()))

  const save = async () => {
    if (effMode === 'selected' && sel.size === 0) return setSaveError('Pick at least one project, or choose “All projects”.')
    setBusy(true)
    setSaveError('')
    try {
      await api.setUserProjects(user.id, effMode === 'all' ? [] : [...sel])
      onSaved()
    } catch (e) {
      setSaveError((e as ApiError).message)
      setBusy(false)
    }
  }

  return (
    <Modal title={`Projects visible to ${user.loginId}`} onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !data}>Save</Button></>}>
      {error ? <ErrorState error={error} /> : !data ? <Loading /> : (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {([['all', `All projects of ${scopeName}`, `${data.candidates.length} today, plus any added later`], ['selected', 'Only selected projects', 'For staff handling specific works']] as const).map(([m, t, d]) => (
              <button key={m} onClick={() => setMode(m)} className={clsx('rounded-xl border p-3 text-left', effMode === m ? 'border-ink-900 bg-ink-50 ring-1 ring-ink-900' : 'border-ink-200 hover:border-ink-300')}>
                <div className="text-sm font-semibold text-ink-900">{t}</div>
                <div className="text-xs text-ink-500">{d}</div>
              </button>
            ))}
          </div>
          {effMode === 'selected' && (
            <div className="mt-4">
              <div className="mb-2 flex items-center gap-2">
                <div className="relative flex-1">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by code or name" className={clsx(inputCls, '!py-2 !pl-9')} />
                </div>
                <span className="text-xs font-semibold text-ink-500">{sel.size} selected</span>
              </div>
              <ul className="max-h-72 divide-y divide-ink-50 overflow-y-auto rounded-xl border border-ink-100">
                {shown?.map((c) => (
                  <li key={c.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-ink-50">
                      <input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 accent-ink-900" />
                      <FolderKanban size={14} className="shrink-0 text-ink-300" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink-900">{c.name}</span>
                        <span className="text-xs text-ink-400">{c.code} · {c.scheme} · {c.siteCount} site{c.siteCount !== 1 && 's'}</span>
                      </span>
                    </label>
                  </li>
                ))}
                {shown?.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-400">No projects match.</li>}
              </ul>
            </div>
          )}
          {saveError && <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{saveError}</div>}
        </>
      )}
    </Modal>
  )
}
