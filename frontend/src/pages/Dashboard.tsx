import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowUpRight, Banknote, ChevronDown, ClipboardCheck, FolderKanban, MapPin, Search } from 'lucide-react'
import { api } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { QUALITY, SERIES } from '@/lib/theme'
import type { Dashboard as D, Project, Site, User } from '@/lib/types'
import { cr } from '@/lib/format'
import { Card, CardHeader, ErrorState, Loading, PageHeader, Progress, StatusBadge, inputCls } from '@/components/ui'
import { ChartTooltip, Legend, StatTile, animate, axisProps, gridProps } from '@/components/charts'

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
  const { data: d, error, loading, reload } = useApi(() => api.dashboard())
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
      <WorkDone d={d} />
      {projects.error ? <ErrorState error={projects.error} onRetry={projects.reload} /> : !projects.data ? <Loading /> : <ProjectProgress items={projects.data.items} />}
    </div>
  )
}

// Planned vs approved work, as % of the total work in your area, month by month.
function WorkDone({ d }: { d: D }) {
  const total = d.kpis.awardedCr || 1
  const rows = d.monthly.map((m) => ({ month: m.month, planned: +((m.planned / total) * 100).toFixed(1), actual: +((m.actual / total) * 100).toFixed(1) }))
  return (
    <Card>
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
            <button onClick={() => setOpen(open === p.id ? undefined : p.id)} aria-expanded={open === p.id} className="grid w-full grid-cols-1 items-center gap-x-6 gap-y-2 rounded-xl px-3 py-3.5 text-left hover:bg-ink-50 md:grid-cols-[minmax(0,1fr)_260px_200px_20px]">
              <div className="min-w-0">
                <div className="line-clamp-1 font-semibold text-ink-900">{p.name}</div>
                <div className="line-clamp-1 text-xs text-ink-400">{p.scheme} · {p.agencyName} · {p.siteCount} site{p.siteCount !== 1 && 's'}</div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs tabular-nums"><b className="text-ink-900">{p.physical}% done</b><span className="text-ink-400">plan {p.planned}%</span></div>
                <Progress value={p.physical} planned={p.planned} size="sm" />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={p.status} />
                {p.latestQuality && <span className={clsx('rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', QUALITY[p.latestQuality].chip)} title="Latest quality rating (engineer check or inspection)">{QUALITY[p.latestQuality].label}</span>}
              </div>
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
