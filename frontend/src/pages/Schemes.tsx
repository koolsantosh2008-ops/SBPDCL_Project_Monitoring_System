import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, CheckCircle2, Landmark, Plus } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { SERIES } from '@/lib/theme'
import type { Scheme } from '@/lib/types'
import { cr } from '@/lib/format'
import { Button, Card, CardHeader, ErrorState, Field, Loading, Modal, PageHeader, Progress, inputCls } from '@/components/ui'
import { ChartTooltip, Legend, animate, axisProps, gridProps } from '@/components/charts'

const FUNDING: Record<Scheme['funding'], string> = { CENTRAL: 'Central (GoI)', STATE: 'State (GoB)', INTERNAL: 'SBPDCL internal', OTHER: 'Other' }

export default function Schemes() {
  const user = useUser()
  const { data, error, loading, reload } = useApi(api.schemes)
  const [adding, setAdding] = useState(false)

  if (error) return <ErrorState error={error} onRetry={reload} />
  if (loading || !data) return <Loading />
  const used = data.filter((s) => s.projectCount > 0)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Funding"
        title="Schemes"
        subtitle="Every project is funded under one scheme. Progress is weighted by sanctioned outlay."
        actions={user.role === 'ADMIN' && <Button onClick={() => setAdding(true)}><Plus size={16} /> New scheme</Button>}
      />

      <Card>
        <CardHeader title="Outlay by scheme" subtitle="Sanctioned, awarded and disbursed (₹ Cr)" action={<Legend items={[{ label: 'Sanctioned', color: SERIES[0] }, { label: 'Awarded', color: SERIES[6] }, { label: 'Disbursed', color: SERIES[2] }]} />} />
        <div className="h-[280px] px-2 pb-4 pt-4">
          <ResponsiveContainer>
            <BarChart data={used} margin={{ top: 4, right: 12, left: -8, bottom: 0 }} barGap={2}>
              <CartesianGrid {...gridProps} />
              <XAxis dataKey="shortName" {...axisProps} interval={0} />
              <YAxis {...axisProps} width={44} />
              <Tooltip content={<ChartTooltip fmt={(v) => cr(v)} />} cursor={{ fill: '#f5f7fb' }} />
              <Bar isAnimationActive={animate} dataKey="sanctionedCr" name="Sanctioned" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Bar isAnimationActive={animate} dataKey="awardedCr" name="Awarded" fill={SERIES[6]} radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Bar isAnimationActive={animate} dataKey="spentCr" name="Disbursed" fill={SERIES[2]} radius={[4, 4, 0, 0]} maxBarSize={22} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.map((s) => (
          <Card key={s.id} className="flex flex-col p-5">
            <div className="flex items-start gap-3">
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-volt-50 text-volt-600"><Landmark size={20} /></div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-display text-lg font-extrabold text-ink-900">{s.shortName}</span>
                  {!s.isActive && <span className="rounded bg-ink-100 px-1.5 text-[11px] font-semibold text-ink-500">Closed</span>}
                </div>
                <div className="text-sm text-ink-600">{s.name}</div>
                <div className="mt-0.5 text-xs text-ink-400">{FUNDING[s.funding]}{s.nodalAgency && ` · Nodal: ${s.nodalAgency}`}{s.startYear && ` · ${s.startYear}–${s.endYear ?? 'ongoing'}`}</div>
              </div>
            </div>
            {s.description && <p className="mt-3 text-sm leading-relaxed text-ink-500">{s.description}</p>}
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-ink-50 p-2.5"><div className="font-display text-lg font-extrabold text-ink-900">{s.projectCount}</div><div className="text-[11px] text-ink-400">Projects</div></div>
              <div className="rounded-xl bg-ink-50 p-2.5"><div className="font-display text-lg font-extrabold text-ink-900">{cr(Math.round(s.sanctionedCr))}</div><div className="text-[11px] text-ink-400">Sanctioned</div></div>
              <div className="rounded-xl bg-ink-50 p-2.5"><div className="font-display text-lg font-extrabold text-ink-900">{s.awardedCr ? Math.round((s.spentCr / s.awardedCr) * 100) : 0}%</div><div className="text-[11px] text-ink-400">Paid of awarded</div></div>
            </div>
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs"><span className="text-ink-400">Physical progress</span><span><b className="text-ink-800">{s.physical}%</b> <span className="text-ink-400">/ plan {s.planned}%</span></span></div>
              <Progress value={s.physical} planned={s.planned} size="sm" />
            </div>
            <div className="mt-auto flex items-center justify-between pt-4 text-xs">
              <span className="flex gap-3">
                {s.delayed > 0 && <span className="flex items-center gap-1 font-medium text-red-700"><AlertTriangle size={12} /> {s.delayed} delayed</span>}
                {s.completed > 0 && <span className="flex items-center gap-1 font-medium text-green-700"><CheckCircle2 size={12} /> {s.completed} done</span>}
              </span>
              {s.projectCount > 0 && <Link to={`/projects?schemeId=${s.id}`} className="font-semibold text-grid-600 hover:underline">View projects →</Link>}
            </div>
          </Card>
        ))}
      </div>

      {adding && <NewScheme onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
    </div>
  )
}

function NewScheme({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ code: '', shortName: '', projectPrefix: '', name: '', funding: 'STATE', nodalAgency: '', description: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api.createScheme({ ...f, nodalAgency: f.nodalAgency || null, description: f.description || null })
      onSaved()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="New scheme" onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Create scheme</Button></>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Code" hint="e.g. PMKUSUM"><input value={f.code} onChange={up('code')} className={inputCls} /></Field>
        <Field label="Short name" hint="Shown in tables"><input value={f.shortName} onChange={up('shortName')} className={inputCls} /></Field>
        <Field label="Project code prefix" hint="→ PREFIX-26-001"><input value={f.projectPrefix} onChange={up('projectPrefix')} className={inputCls} /></Field>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Full name"><input value={f.name} onChange={up('name')} className={inputCls} /></Field>
        <Field label="Funding">
          <select value={f.funding} onChange={up('funding')} className={inputCls}>
            {Object.entries(FUNDING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Nodal agency"><input value={f.nodalAgency} onChange={up('nodalAgency')} className={inputCls} placeholder="REC, PFC, Energy Dept…" /></Field>
      </div>
      <div className="mt-4"><Field label="Description"><textarea rows={3} value={f.description} onChange={up('description')} className={inputCls} /></Field></div>
      {error && <div className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
    </Modal>
  )
}
