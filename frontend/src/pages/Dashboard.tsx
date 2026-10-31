import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Activity, ArrowUpRight, Banknote, ChevronDown, ClipboardCheck, FolderKanban, MapPin, Search } from 'lucide-react'
import { api } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { SERIES } from '@/lib/theme'
import type { Dashboard as D, Project, Site, User } from '@/lib/types'
import { cr } from '@/lib/format'
import { Card, CardHeader, ErrorState, Loading, PageHeader, Progress, StatusBadge, inputCls } from '@/components/ui'
import { StatTile } from '@/components/charts'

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
      {projects.error ? <ErrorState error={projects.error} onRetry={projects.reload} /> : !projects.data ? <Loading /> : <ProjectProgress items={projects.data.items} />}
    </div>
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
