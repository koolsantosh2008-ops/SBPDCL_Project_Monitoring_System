import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, ArrowUpRight, Banknote, ChevronDown, ClipboardCheck, FolderKanban, MapPin, Search } from 'lucide-react'
import { api } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { QUALITY, SERIES } from '@/lib/theme'
import type { Dashboard as D, Project, Quality, Site, User } from '@/lib/types'
import { cr, date } from '@/lib/format'
import { Card, CardHeader, ErrorState, Loading, PageHeader, Progress, StatusBadge, inputCls } from '@/components/ui'
import { ChartTooltip, Legend, StatTile, animate, axisProps, gridProps } from '@/components/charts'

export function SchemeProgress({ rows }: { rows: { scheme: string; physical: number; planned: number; projects: number }[] }) {
  return (
    <div className="space-y-4 px-5 pb-5 pt-4">
      {rows.map((s) => (
        <div key={s.scheme}>
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold text-ink-800">{s.scheme} <span className="text-xs font-normal text-ink-400">· {s.projects} project{s.projects !== 1 && 's'}</span></span>
            <span className="tabular-nums"><b className="text-ink-900">{s.physical}%</b> <span className="text-xs text-ink-400">/ plan {s.planned}%</span></span>
          </div>
          <Progress value={s.physical} planned={s.planned} />
        </div>
      ))}
    </div>
  )
}

// One tile per role: what is waiting for *you*.
function ActionTile({ user, k }: { user: User; k: D['kpis'] }) {
  const tile = (to: string, label: string, value: number, sub: string, icon: JSX.Element) => (
    <Link to={to}><StatTile label={label} value={value} sub={sub} icon={icon} accent={SERIES[1]} /></Link>
  )
  if (user.role === 'ENGINEER') return tile('/review', 'Waiting for your review', k.pendingReviews + k.billsToVerify, `${k.pendingReviews} progress · ${k.billsToVerify} bills`, <ClipboardCheck size={20} />)
  if (user.role === 'OFFICER') return tile('/progress-approvals', 'Waiting for your approval', k.progressToApprove + k.billsToApprove, `${k.progressToApprove} progress · ${k.billsToApprove} bills`, <ClipboardCheck size={20} />)
  if (user.role === 'ADMIN') return tile('/disbursements', 'Bills to disburse', k.billsToPay, `${cr(+k.toPayCr.toFixed(2))} to release`, <Banknote size={20} />)
  return tile('/submissions', 'Your updates under review', k.pendingReviews + k.progressToApprove, `${k.billsToVerify + k.billsToApprove} bills under review`, <ClipboardCheck size={20} />)
}

export default function Dashboard() {
  const user = useUser()
  const { data: d, error, loading, reload } = useApi(api.dashboard)
  const projects = useApi(() => api.projects({ pageSize: 500, sort: 'gap' }))

  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const header = <PageHeader eyebrow={user.officeName ?? user.agencyName ?? 'All circles'} title={`${greet}, ${user.name.split(' ')[0]}`} />

  if (error) return <>{header}<ErrorState error={error} onRetry={reload} /></>
  if (loading || !d) return <>{header}<Loading /></>
  const k = d.kpis

  return (
    <div className="space-y-6">
      {header}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatTile label="Projects" value={k.projectCount} sub={`${k.siteCount} sites · ${k.completed} completed`} icon={<FolderKanban size={20} />} accent={SERIES[0]} />
        <StatTile label="Overall progress" value={`${k.physical}%`} sub={`Planned by today: ${k.planned}%`} icon={<Activity size={20} />} accent={SERIES[6]} />
        <ActionTile user={user} k={k} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <WorkDone d={d} />
        <QualityCard d={d} />
      </div>
      {projects.error ? <ErrorState error={projects.error} onRetry={projects.reload} /> : !projects.data ? <Loading /> : <ProjectProgress items={projects.data.items} />}
    </div>
  )
}

// Planned vs approved work, as % of the total work in your area, month by month.
function WorkDone({ d }: { d: D }) {
  const total = d.kpis.awardedCr || 1
  const rows = d.monthly.map((m) => ({ month: m.month, planned: +((m.planned / total) * 100).toFixed(1), actual: +((m.actual / total) * 100).toFixed(1) }))
  return (
    <Card className="xl:col-span-2">
      <CardHeader title="Work done" subtitle="% of total work — planned vs approved, last 12 months" action={<Legend items={[{ label: 'Planned', color: '#7587a8', dashed: true }, { label: 'Done (approved)', color: SERIES[0] }]} />} />
      <div className="h-[260px] px-2 pb-4 pt-4">
        <ResponsiveContainer>
          <ComposedChart data={rows} margin={{ top: 10, right: 16, left: -8, bottom: 0 }}>
            <defs><linearGradient id="wd" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.25} /><stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="month" {...axisProps} />
            <YAxis {...axisProps} unit="%" width={48} domain={[0, (max: number) => Math.min(100, Math.ceil(max / 10) * 10 || 10)]} />
            <Tooltip content={<ChartTooltip fmt={(v) => `${v}%`} />} cursor={{ stroke: '#a9b6cf', strokeDasharray: '3 3' }} />
            <Line isAnimationActive={animate} type="monotone" dataKey="planned" name="Planned" stroke="#7587a8" strokeWidth={2} strokeDasharray="5 4" dot={false} />
            <Area isAnimationActive={animate} type="monotone" dataKey="actual" name="Done (approved)" stroke={SERIES[0]} strokeWidth={2.5} fill="url(#wd)" dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

// Ratings from engineers' progress checks and inspections.
function QualityCard({ d }: { d: D }) {
  const order: Quality[] = ['GOOD', 'SATISFACTORY', 'UNSATISFACTORY']
  const count = (q: Quality) => d.quality.find((x) => x.quality === q)?.count ?? 0
  const total = order.reduce((t, q) => t + count(q), 0)
  return (
    <Card>
      <CardHeader title="Quality of work" subtitle={`${total} rating${total !== 1 ? 's' : ''} from progress checks and inspections`} />
      <div className="space-y-3 px-5 pt-4">
        {order.map((q) => (
          <div key={q}>
            <div className="mb-1 flex justify-between text-sm"><span className="font-medium text-ink-700">{QUALITY[q].label}</span><b className="tabular-nums text-ink-900">{count(q)}</b></div>
            <div className="h-2 rounded-full bg-ink-100"><div className="h-full rounded-full" style={{ width: `${total ? (count(q) / total) * 100 : 0}%`, background: QUALITY[q].color }} /></div>
          </div>
        ))}
      </div>
      <div className="px-5 pb-5 pt-5">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Unsatisfactory — needs action</div>
        {d.issues.length === 0 ? <div className="text-sm text-ink-400">None.</div> : (
          <ul className="space-y-2">
            {d.issues.map((i, n) => (
              <li key={n}>
                <Link to={`/projects/${i.projectId}`} className="block rounded-lg p-2 hover:bg-ink-50">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-ink-800"><AlertTriangle size={13} className="shrink-0 text-red-600" /> <span className="line-clamp-1">{i.projectName}</span></div>
                  <div className="line-clamp-1 text-xs text-ink-400">{i.site ? `${i.site} · ` : ''}{i.source} · {date(i.at)}</div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}

function ProjectProgress({ items }: { items: Project[] }) {
  const [open, setOpen] = useState<string>()
  const [term, setTerm] = useState('')
  const shown = useMemo(() => {
    const t = term.trim().toLowerCase()
    return t ? items.filter((p) => `${p.name} ${p.code} ${p.scheme} ${p.agencyName} ${p.division}`.toLowerCase().includes(t)) : items
  }, [items, term])

  return (
    <Card>
      <CardHeader
        title="Project progress"
        subtitle="Most behind schedule first. Click a project to see its progress section by section."
        action={items.length > 8 && (
          <div className="relative w-56">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
            <input id="dash-search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Find a project" className={clsx(inputCls, 'py-1.5 pl-8 text-sm')} />
          </div>
        )}
      />
      <ul className="divide-y divide-ink-50 px-2 pb-2">
        {shown.map((p) => (
          <li key={p.id}>
            <button onClick={() => setOpen(open === p.id ? undefined : p.id)} aria-expanded={open === p.id} className="grid w-full grid-cols-1 items-center gap-x-6 gap-y-2 rounded-xl px-3 py-3.5 text-left hover:bg-ink-50 md:grid-cols-[minmax(0,1fr)_260px_110px_20px]">
              <div className="min-w-0">
                <div className="line-clamp-1 font-semibold text-ink-900">{p.name}</div>
                <div className="line-clamp-1 text-xs text-ink-400">{p.scheme} · {p.agencyName} · {p.siteCount} site{p.siteCount !== 1 && 's'}</div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs tabular-nums"><b className="text-ink-900">{p.physical}% done</b><span className="text-ink-400">plan {p.planned}%</span></div>
                <Progress value={p.physical} planned={p.planned} size="sm" />
              </div>
              <div><StatusBadge status={p.status} /></div>
              <ChevronDown size={18} className={clsx('hidden text-ink-400 transition md:block', open === p.id && 'rotate-180')} />
            </button>
            {open === p.id && <SectionBreakdown projectId={p.id} />}
          </li>
        ))}
        {shown.length === 0 && <li className="p-6 text-sm text-ink-400">No projects found.</li>}
      </ul>
    </Card>
  )
}

// Progress of one project, grouped by the section each site falls in.
function SectionBreakdown({ projectId }: { projectId: string }) {
  const { data: p, error, reload } = useApi(() => api.project(projectId), [projectId])
  if (error) return <div className="px-3 pb-4"><ErrorState error={error} onRetry={reload} /></div>
  if (!p) return <div className="px-3 pb-4"><Loading /></div>

  const sections = new Map<string, Site[]>()
  for (const s of p.sites) sections.set(s.section, [...(sections.get(s.section) ?? []), s])
  const avg = (sites: Site[]) => {
    const w = sites.reduce((t, s) => t + s.weight, 0)
    return w ? Math.round(sites.reduce((t, s) => t + s.physical * s.weight, 0) / w) : 0
  }

  return (
    <div className="mx-3 mb-4 space-y-4 rounded-2xl bg-ink-50/70 p-4">
      {[...sections].map(([section, sites]) => (
        <div key={section}>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-ink-800"><MapPin size={14} className="text-ink-400" /> {section} section <span className="font-normal text-ink-400">· {sites[0].subdivision}</span></div>
            <b className="text-sm tabular-nums text-ink-900">{avg(sites)}%</b>
          </div>
          <div className="space-y-2 pl-5">
            {sites.map((s) => (
              <div key={s.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_48px] items-center gap-3 text-sm">
                <span className="line-clamp-1 text-ink-600">{s.name}</span>
                <Progress value={s.physical} size="sm" />
                <span className="text-right tabular-nums text-ink-700">{s.physical}%</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      <Link to={`/projects/${p.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-grid-600 hover:underline">Open project <ArrowUpRight size={14} /></Link>
    </div>
  )
}
