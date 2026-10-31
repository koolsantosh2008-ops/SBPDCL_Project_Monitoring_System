import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { X } from 'lucide-react'
import { api, type ReportFilter } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { SERIES } from '@/lib/theme'
import type { Project } from '@/lib/types'
import { cr } from '@/lib/format'
import { Card, CardHeader, ErrorState, Loading, PageHeader, Progress, StatusBadge, inputCls } from '@/components/ui'
import { ChartTooltip, Legend, animate, axisProps, gridProps } from '@/components/charts'

export default function Reports() {
  const [f, setF] = useState<ReportFilter>({})
  const all = useApi(() => api.projects({ pageSize: 500 }))
  const offices = useApi(api.offices)
  const schemes = useApi(api.schemes)
  const dash = useApi(() => api.dashboard(f), [f.projectId, f.schemeId, f.divisionId, f.sectionId])
  const shown = useApi(() => api.projects({ ...f, pageSize: 500, sort: 'gap' }), [f.projectId, f.schemeId, f.divisionId, f.sectionId])

  const err = all.error ?? offices.error ?? schemes.error
  if (err) return <ErrorState error={err} onRetry={() => { all.reload(); offices.reload(); schemes.reload() }} />
  if (!all.data || !offices.data || !schemes.data) return <Loading />

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" subtitle="From officer-approved progress and disbursed bills." />
      <Filters f={f} setF={setF} projects={all.data.items} offices={offices.data} schemes={schemes.data} />
      {dash.error || shown.error ? <ErrorState error={(dash.error ?? shown.error)!} onRetry={() => { dash.reload(); shown.reload() }} />
        : !dash.data || !shown.data ? <Loading /> : (
          <>
            <ProjectWise items={shown.data.items} />
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
              <MoneyOverTime d={dash.data} />
              <FundsFlow k={dash.data.kpis} />
            </div>
            <ProjectMoney items={shown.data.items} />
          </>
        )}
    </div>
  )
}

function Filters({ f, setF, projects, offices, schemes }: {
  f: ReportFilter; setF: (f: ReportFilter) => void; projects: Project[]
  offices: Awaited<ReturnType<typeof api.offices>>; schemes: Awaited<ReturnType<typeof api.schemes>>
}) {
  // Only offer offices and schemes that have projects this user can see.
  const divIds = new Set(projects.map((p) => p.divisionId))
  const divisions = offices.flatMap((c) => c.divisions).filter((d) => divIds.has(d.id))
  const sections = divisions.filter((d) => !f.divisionId || d.id === f.divisionId).flatMap((d) => d.subdivisions.flatMap((s) => s.sections.map((x) => ({ ...x, sub: s.name }))))
  const usedSchemes = schemes.filter((s) => projects.some((p) => p.schemeId === s.id))
  const projOptions = projects.filter((p) => (!f.divisionId || p.divisionId === f.divisionId) && (!f.schemeId || p.schemeId === f.schemeId))
  const num = (v: string) => (v ? Number(v) : undefined)
  const active = Object.values(f).some((v) => v !== undefined)

  const select = (id: string, label: string, value: string | number | undefined, onChange: (v: string) => void, options: { v: string | number; l: string }[]) => (
    <label className="min-w-0 flex-1 basis-44">
      <span className="mb-1 block text-xs font-medium text-ink-500">{label}</span>
      <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={clsx(inputCls, 'py-2 text-sm')}>
        <option value="">All</option>
        {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </label>
  )

  return (
    <Card className="flex flex-wrap items-end gap-3 p-4">
      {select('f-scheme', 'Scheme', f.schemeId, (v) => setF({ ...f, schemeId: num(v), projectId: undefined }), usedSchemes.map((s) => ({ v: s.id, l: s.shortName })))}
      {select('f-division', 'Division', f.divisionId, (v) => setF({ ...f, divisionId: num(v), sectionId: undefined, projectId: undefined }), divisions.map((d) => ({ v: d.id, l: d.name })))}
      {select('f-section', 'Section', f.sectionId, (v) => setF({ ...f, sectionId: num(v), projectId: undefined }), sections.map((s) => ({ v: s.id, l: `${s.name} (${s.sub})` })))}
      {select('f-project', 'Project', f.projectId, (v) => setF({ ...f, projectId: v || undefined }), projOptions.map((p) => ({ v: p.id, l: p.name })))}
      {active && <button onClick={() => setF({})} className="flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold text-ink-500 hover:bg-ink-50"><X size={14} /> Clear</button>}
    </Card>
  )
}

function ProjectWise({ items }: { items: Project[] }) {
  return (
    <Card>
      <CardHeader title="Project-wise physical progress" subtitle="Approved progress; the marker shows where it should be by today" />
      <div className="divide-y divide-ink-50 px-5 pb-3">
        {items.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`} className="grid grid-cols-1 items-center gap-x-6 gap-y-1.5 py-3 hover:bg-ink-50/60 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_110px]">
            <div className="min-w-0"><div className="line-clamp-1 text-sm font-semibold text-ink-900">{p.name}</div><div className="line-clamp-1 text-xs text-ink-400">{p.scheme} · {p.division} · {p.agencyName}</div></div>
            <div>
              <div className="mb-1 flex justify-between text-xs tabular-nums"><b className="text-ink-900">{p.physical}%</b><span className="text-ink-400">plan {p.planned}%</span></div>
              <Progress value={p.physical} planned={p.planned} size="sm" />
            </div>
            <div><StatusBadge status={p.status} /></div>
          </Link>
        ))}
        {items.length === 0 && <div className="py-6 text-sm text-ink-400">No projects match these filters.</div>}
      </div>
    </Card>
  )
}

function MoneyOverTime({ d }: { d: Awaited<ReturnType<typeof api.dashboard>> }) {
  return (
    <Card className="xl:col-span-2">
      <CardHeader title="Work done vs money paid" subtitle="Cumulative ₹ Cr: planned and approved work at awarded rates, and disbursements" action={<Legend items={[{ label: 'Planned work', color: '#7587a8', dashed: true }, { label: 'Approved work', color: SERIES[0] }, { label: 'Disbursed', color: SERIES[2] }]} />} />
      <div className="h-[300px] px-2 pb-4 pt-4">
        <ResponsiveContainer>
          <ComposedChart data={d.monthly} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
            <defs><linearGradient id="ract" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.25} /><stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="month" {...axisProps} />
            <YAxis {...axisProps} width={44} />
            <Tooltip content={<ChartTooltip fmt={(v) => cr(v)} />} cursor={{ stroke: '#a9b6cf', strokeDasharray: '3 3' }} />
            <Line isAnimationActive={animate} type="monotone" dataKey="planned" name="Planned work" stroke="#7587a8" strokeWidth={2} strokeDasharray="5 4" dot={false} />
            <Area isAnimationActive={animate} type="monotone" dataKey="actual" name="Approved work" stroke={SERIES[0]} strokeWidth={2.5} fill="url(#ract)" dot={false} />
            <Line isAnimationActive={animate} type="stepAfter" dataKey="paid" name="Disbursed" stroke={SERIES[2]} strokeWidth={2} dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

function FundsFlow({ k }: { k: Awaited<ReturnType<typeof api.dashboard>>['kpis'] }) {
  const funds = [
    { stage: 'Sanctioned', value: +k.sanctionedCr.toFixed(2) },
    { stage: 'Awarded (LOA)', value: +k.awardedCr.toFixed(2) },
    { stage: 'Work done (approved)', value: +k.workDoneCr.toFixed(2) },
    { stage: 'Bills approved', value: +k.approvedBillsCr.toFixed(2) },
    { stage: 'Disbursed', value: +k.spentCr.toFixed(2) },
  ]
  return (
    <Card>
      <CardHeader title="Funds flow" subtitle="₹ Cr" />
      <div className="h-[300px] px-2 pb-4 pt-2">
        <ResponsiveContainer>
          <BarChart data={funds} layout="vertical" margin={{ top: 8, right: 40, left: 8, bottom: 0 }}>
            <CartesianGrid {...gridProps} horizontal={false} vertical />
            <XAxis type="number" {...axisProps} />
            <YAxis type="category" dataKey="stage" {...axisProps} width={128} interval={0} tick={{ fill: '#3b4b6e', fontSize: 12 }} />
            <Tooltip content={<ChartTooltip fmt={(v) => cr(v)} />} cursor={{ fill: '#f5f7fb' }} />
            <Bar isAnimationActive={animate} dataKey="value" name="₹ Cr" radius={[0, 4, 4, 0]} maxBarSize={22} label={{ position: 'right', fill: '#3b4b6e', fontSize: 11, formatter: (v: number) => v.toFixed(1) }}>
              {funds.map((_, i) => <Cell key={i} fill={[SERIES[0], SERIES[0], SERIES[6], SERIES[1], SERIES[2]][i]} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

function ProjectMoney({ items }: { items: Project[] }) {
  const totals = useMemo(() => items.reduce((t, p) => ({
    awarded: t.awarded + p.awardedCr, work: t.work + (p.awardedCr * p.physical) / 100,
    approved: t.approved + p.approvedBillsCr, paid: t.paid + p.spentCr,
  }), { awarded: 0, work: 0, approved: 0, paid: 0 }), [items])
  const c = (n: number) => cr(+n.toFixed(2))
  return (
    <Card>
      <CardHeader title="Project-wise money" subtitle="Value of approved work against bills approved and paid" />
      <div className="overflow-x-auto p-2">
        <table className="w-full min-w-[820px] text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-ink-400">
            <th className="px-3 py-2">Project</th><th className="px-3 py-2 text-right">Awarded</th><th className="px-3 py-2 text-right">Work done</th><th className="px-3 py-2 text-right">Bills approved</th><th className="px-3 py-2 text-right">Disbursed</th><th className="px-3 py-2 text-right">Paid %</th>
          </tr></thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id} className="border-t border-ink-50">
                <td className="px-3 py-2.5"><Link to={`/projects/${p.id}`} className="font-medium text-ink-800 hover:text-grid-600">{p.name}</Link><div className="text-xs text-ink-400">{p.code}</div></td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c(p.awardedCr)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c((p.awardedCr * p.physical) / 100)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c(p.approvedBillsCr)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c(p.spentCr)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{p.awardedCr ? Math.round((p.spentCr / p.awardedCr) * 100) : 0}%</td>
              </tr>
            ))}
            {items.length > 1 && (
              <tr className="border-t-2 border-ink-100 font-semibold">
                <td className="px-3 py-2.5">Total</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c(totals.awarded)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c(totals.work)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c(totals.approved)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c(totals.paid)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{totals.awarded ? Math.round((totals.paid / totals.awarded) * 100) : 0}%</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
