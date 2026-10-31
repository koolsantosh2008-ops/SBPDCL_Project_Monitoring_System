import { Link } from 'react-router-dom'
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, AlertTriangle, ArrowUpRight, Banknote, ClipboardCheck, FolderKanban, IndianRupee, MapPin, Receipt } from 'lucide-react'
import { api } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { PROJECT_STATUS, SERIES } from '@/lib/theme'
import type { Dashboard as D, ProjectStatus, User } from '@/lib/types'
import { ago, cr } from '@/lib/format'
import { Button, Card, CardHeader, ErrorState, Loading, PageHeader, Progress, StatusBadge, SubmissionBadge } from '@/components/ui'
import { ChartTooltip, Legend, StatTile, animate, axisProps, gridProps } from '@/components/charts'

const STATUS_ORDER: ProjectStatus[] = ['ON_TRACK', 'AT_RISK', 'DELAYED', 'COMPLETED', 'NOT_STARTED']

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

// One number per role: what is waiting for *you*.
function ActionTile({ user, k }: { user: User; k: D['kpis'] }) {
  if (user.role === 'ENGINEER') return <Link to="/review"><StatTile label="Progress awaiting your review" value={k.pendingReviews} sub={`${k.oldestReviewDays != null ? `Oldest: ${k.oldestReviewDays} days · ` : ''}${k.billsToVerify} bill(s) to verify`} icon={<ClipboardCheck size={20} />} accent={SERIES[1]} /></Link>
  if (user.role === 'OFFICER') return <Link to="/bill-approvals"><StatTile label="Verified bills awaiting your approval" value={k.billsToApprove} sub={`${k.billsToVerify} more with engineers · ${cr(+k.pendingBillsCr.toFixed(2))} in pipeline`} icon={<Receipt size={20} />} accent={SERIES[1]} /></Link>
  if (user.role === 'ADMIN') return <Link to="/disbursements"><StatTile label="Approved bills to disburse" value={k.billsToPay} sub={`${cr(+k.toPayCr.toFixed(2))} to release`} icon={<Banknote size={20} />} accent={SERIES[1]} /></Link>
  return <Link to="/submissions"><StatTile label="Your updates awaiting review" value={k.pendingReviews} sub={`${k.billsToVerify + k.billsToApprove} bill(s) under review`} icon={<ClipboardCheck size={20} />} accent={SERIES[1]} /></Link>
}

export default function Dashboard() {
  const user = useUser()
  const { data: d, error, loading, reload } = useApi(api.dashboard)

  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

  const header = (
    <PageHeader
      eyebrow={user.officeName ?? user.agencyName ?? 'All circles'}
      title={`${greet}, ${user.name.split(' ')[0]}`}
      subtitle={`How capital works in your area are tracking as of ${today}.`}
      actions={<Link to="/projects"><Button variant="secondary"><FolderKanban size={16} /> All projects</Button></Link>}
    />
  )
  if (error) return <>{header}<ErrorState error={error} onRetry={reload} /></>
  if (loading || !d) return <>{header}<Loading /></>

  const k = d.kpis
  const byStatus = STATUS_ORDER.map((s) => ({ status: s, name: PROJECT_STATUS[s].label, value: d.byStatus.find((x) => x.status === s)?.count ?? 0, color: PROJECT_STATUS[s].color }))
  const healthy = k.projectCount ? Math.round(((byStatus[0].value + byStatus[3].value) / k.projectCount) * 100) : 0
  const funds = [
    { stage: 'Sanctioned', value: +k.sanctionedCr.toFixed(2) },
    { stage: 'Awarded (LOA)', value: +k.awardedCr.toFixed(2) },
    { stage: 'Work done (approved)', value: +k.workDoneCr.toFixed(2) },
    { stage: 'Bills approved', value: +k.approvedBillsCr.toFixed(2) },
    { stage: 'Disbursed', value: +k.spentCr.toFixed(2) },
  ]

  return (
    <div className="space-y-6">
      {header}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Projects" value={k.projectCount} sub={`${k.siteCount} sites · ${k.completed} completed`} icon={<FolderKanban size={20} />} accent={SERIES[0]} />
        <StatTile label="Awarded value" value={cr(Math.round(k.awardedCr))} sub={`${cr(+k.spentCr.toFixed(1))} disbursed · ${k.awardedCr ? Math.round((k.spentCr / k.awardedCr) * 100) : 0}%`} icon={<IndianRupee size={20} />} spark={d.monthly.map((m) => m.paid)} accent={SERIES[2]} />
        <StatTile label="Physical progress (weighted)" value={`${k.physical}%`} sub={`Planned ${k.planned}% · gap ${(k.planned - k.physical).toFixed(1)} pts`} icon={<Activity size={20} />} spark={d.monthly.map((m) => m.actual)} accent={SERIES[6]} />
        <ActionTile user={user} k={k} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Work done vs money paid" subtitle="Cumulative ₹ Cr — planned and approved work valued at awarded rates, and disbursements" action={<Legend items={[{ label: 'Planned work', color: '#7587a8', dashed: true }, { label: 'Approved work', color: SERIES[0] }, { label: 'Disbursed', color: SERIES[2] }]} />} />
          <div className="h-[300px] px-2 pb-4 pt-4">
            <ResponsiveContainer>
              <ComposedChart data={d.monthly} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="act" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="month" {...axisProps} />
                <YAxis {...axisProps} width={44} />
                <Tooltip content={<ChartTooltip fmt={(v) => cr(v)} />} cursor={{ stroke: '#a9b6cf', strokeDasharray: '3 3' }} />
                <Line isAnimationActive={animate} type="monotone" dataKey="planned" name="Planned work" stroke="#7587a8" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                <Area isAnimationActive={animate} type="monotone" dataKey="actual" name="Approved work" stroke={SERIES[0]} strokeWidth={2.5} fill="url(#act)" dot={false} />
                <Line isAnimationActive={animate} type="stepAfter" dataKey="paid" name="Disbursed" stroke={SERIES[2]} strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title="Funds flow" subtitle="Where the money is, ₹ Cr" />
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
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Portfolio health" subtitle="Projects by schedule status" />
          <div className="relative mx-auto h-[190px] w-[190px]">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={byStatus} dataKey="value" isAnimationActive={false} innerRadius={62} outerRadius={88} paddingAngle={2} stroke="#fff" strokeWidth={2} cornerRadius={4}>
                  {byStatus.map((s) => <Cell key={s.status} fill={s.color} />)}
                </Pie>
                <Tooltip content={<ChartTooltip fmt={(v) => `${v} projects`} />} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
              <div><div className="font-display text-3xl font-extrabold text-ink-900">{healthy}%</div><div className="text-[11px] text-ink-400">on track or done</div></div>
            </div>
          </div>
          <div className="space-y-2 px-5 pb-5 pt-3">
            {byStatus.map((s) => (
              <Link key={s.status} to={`/projects?status=${s.status}`} className="flex items-center justify-between rounded-lg px-1 text-sm hover:bg-ink-50">
                <span className="flex items-center gap-2 text-ink-600"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />{s.name}</span>
                <span className="font-semibold tabular-nums text-ink-900">{s.value}</span>
              </Link>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Scheme-wise physical progress" subtitle="Weighted by outlay · marker shows planned" action={<Link to="/schemes" className="text-xs font-semibold text-grid-600 hover:underline">Schemes</Link>} />
          <SchemeProgress rows={d.byScheme.map((s) => ({ scheme: s.scheme, physical: s.physical, planned: s.planned, projects: s.projects }))} />
        </Card>

        <Card>
          <CardHeader title="Needs attention" subtitle="Largest gap between planned and actual" action={<AlertTriangle size={18} className="text-red-500" />} />
          <ul className="space-y-1 p-3">
            {d.delayed.map((p) => (
              <li key={p.id}>
                <Link to={`/projects/${p.id}`} className="group block rounded-xl p-2.5 hover:bg-ink-50">
                  <div className="flex items-center justify-between gap-2">
                    <div className="line-clamp-1 text-sm font-semibold text-ink-800">{p.name}</div>
                    <ArrowUpRight size={14} className="shrink-0 text-ink-300 group-hover:text-ink-700" />
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-400"><MapPin size={11} /> {p.division} · {p.scheme} · <span className="font-semibold text-red-600">−{(p.planned - p.physical).toFixed(0)} pts</span></div>
                  <div className="mt-2"><Progress value={p.physical} planned={p.planned} size="sm" /></div>
                </Link>
              </li>
            ))}
            {d.delayed.length === 0 && <li className="p-4 text-sm text-ink-400">No delayed projects.</li>}
          </ul>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {d.byCircle.length > 1 && (
          <Card className="xl:col-span-2">
            <CardHeader title="Circle-wise status" subtitle="Projects by schedule status, grouped by executing circle" action={<Legend items={STATUS_ORDER.map((s) => ({ label: PROJECT_STATUS[s].label, color: PROJECT_STATUS[s].color }))} />} />
            <div className="px-2 pb-4 pt-2" style={{ height: Math.max(220, d.byCircle.length * 30 + 40) }}>
              <ResponsiveContainer>
                <BarChart data={d.byCircle} layout="vertical" margin={{ top: 8, right: 20, left: 8, bottom: 0 }} barCategoryGap={6}>
                  <CartesianGrid {...gridProps} horizontal={false} vertical />
                  <XAxis type="number" {...axisProps} allowDecimals={false} />
                  <YAxis type="category" dataKey="circle" {...axisProps} interval={0} width={96} tick={{ fill: '#3b4b6e', fontSize: 12 }} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: '#f5f7fb' }} />
                  {STATUS_ORDER.map((s, i) => (
                    <Bar isAnimationActive={animate} key={s} dataKey={s} name={PROJECT_STATUS[s].label} stackId="a" fill={PROJECT_STATUS[s].color} stroke="#fff" strokeWidth={2} radius={i === STATUS_ORDER.length - 1 ? [0, 4, 4, 0] : 0} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}

        <Card className={d.byCircle.length > 1 ? 'flex flex-col' : 'flex flex-col xl:col-span-3'}>
          <CardHeader title="Live activity" subtitle="Latest progress updates from site" />
          <ul className="mt-3 flex-1 divide-y divide-ink-50 overflow-y-auto px-5 pb-3" style={{ maxHeight: 360 }}>
            {d.recent.map((s) => (
              <li key={s.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <Link to={`/projects/${s.projectId}`} className="line-clamp-1 text-sm font-semibold text-ink-800 hover:text-grid-600">{s.projectName}</Link>
                  <SubmissionBadge status={s.status} />
                </div>
                <div className="mt-1 text-xs text-ink-400">{s.siteName} · {s.agencyName} · +{s.delta}% · {ago(s.submittedAt)}</div>
              </li>
            ))}
            {d.recent.length === 0 && <li className="py-6 text-sm text-ink-400">No updates yet.</li>}
          </ul>
        </Card>
      </div>

      <Card>
        <CardHeader title="Recently updated projects" subtitle="Approved progress against plan, and money paid" action={<Link to="/projects?sort=updated"><Button variant="ghost" className="text-xs">All projects <ArrowUpRight size={14} /></Button></Link>} />
        <div className="overflow-x-auto p-2">
          <table className="w-full min-w-[860px] text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-ink-400"><th className="px-3 py-2 font-semibold">Project</th><th className="px-3 py-2 font-semibold">Scheme</th><th className="px-3 py-2 font-semibold">Agency</th><th className="px-3 py-2 font-semibold">Progress</th><th className="px-3 py-2 font-semibold">Paid / awarded</th><th className="px-3 py-2 font-semibold">Status</th></tr></thead>
            <tbody>
              {d.recentProjects.map((p) => (
                <tr key={p.id} className="border-t border-ink-50 hover:bg-ink-50/60">
                  <td className="px-3 py-3"><Link to={`/projects/${p.id}`} className="font-semibold text-ink-800 hover:text-grid-600">{p.name}</Link><div className="text-xs text-ink-400">{p.code} · {p.siteCount} site{p.siteCount !== 1 && 's'} · {p.division}</div></td>
                  <td className="px-3 py-3 text-ink-600">{p.scheme}</td>
                  <td className="px-3 py-3 text-ink-600">{p.agencyName}</td>
                  <td className="w-52 px-3 py-3"><div className="mb-1 flex justify-between text-xs"><span className="font-semibold text-ink-800">{p.physical}%</span><span className="text-ink-400">plan {p.planned}%</span></div><Progress value={p.physical} planned={p.planned} size="sm" /></td>
                  <td className="px-3 py-3 tabular-nums text-ink-600">{cr(+p.spentCr.toFixed(2))} <span className="text-ink-400">/ {cr(+p.awardedCr.toFixed(2))}</span></td>
                  <td className="px-3 py-3"><StatusBadge status={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
