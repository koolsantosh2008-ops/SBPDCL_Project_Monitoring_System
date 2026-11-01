import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import clsx from 'clsx'
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip as MapTip, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { ArrowLeft, Building2, Loader2, Trash2, CalendarClock, CheckCircle2, Circle, ClipboardList, Clock, ExternalLink, FileText, Image as ImageIcon, Landmark, MapPin, Pencil, Plus, Receipt, Upload, X } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { TILES } from '@/lib/map'
import { QUALITY, SERIES } from '@/lib/theme'
import type { MediaItem, OfficeCircle, PlanRevision, ProjectDetail as Detail, Quality } from '@/lib/types'
import { cr, date, dateTime, inr, today as todayLocal } from '@/lib/format'
import { BillBadge, Button, Card, CardHeader, Empty, ErrorState, Field, Loading, MediaTile, Modal, Progress, StatusBadge, SubmissionBadge, inputCls } from '@/components/ui'
import { ChartTooltip, Gauge, Legend, animate, axisProps, gridProps } from '@/components/charts'
import { OfficePicker, type OfficeValue } from '@/components/office'
import { MilestonePlanEditor, PlanTimeline, type PlanRow } from '@/components/milestones'
import { pointsTotal } from '@/lib/milestones'
import { UploadButtons, UploadGrid, getLocation, useUploads } from '@/components/uploader'

const TABS = ['Overview', 'Sites', 'Milestones', 'Evidence', 'Updates', 'Bills', 'Inspections'] as const

export default function ProjectDetail() {
  const { id } = useParams() as { id: string }
  const user = useUser()
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview')
  const [lightbox, setLightbox] = useState<MediaItem | null>(null)
  const [editing, setEditing] = useState(false)
  const [addingSite, setAddingSite] = useState(false)
  const [revising, setRevising] = useState(false)
  const [inspecting, setInspecting] = useState(false)
  const [removing, setRemoving] = useState<Detail['milestones'][number] | null>(null)

  const { data: p, error, loading, reload } = useApi(() => api.project(id), [id])
  const { data: curve } = useApi(() => api.projectCurve(id), [id])
  const { data: media } = useApi(() => api.projectMedia(id), [id])
  const { data: insp, reload: reloadInsp } = useApi(() => api.projectInspections(id), [id])
  const { data: subs } = useApi(() => api.submissions({ projectId: id, limit: 300 }), [id])
  const { data: bills } = useApi(() => api.bills({ projectId: id }), [id])
  const { data: revisions, reload: reloadRevisions } = useApi(() => api.planRevisions(id), [id])

  if (error) return <ErrorState error={error} onRetry={reload} />
  if (loading || !p) return <Loading />

  const canRevise = user.role === 'OFFICER' || user.role === 'ADMIN'
  const daysLeft = Math.round((new Date(p.targetDate).getTime() - Date.now()) / 86400000)
  const msName = (mid: string | null) => p.milestones.find((m) => m.id === mid)?.name ?? '—'
  const siteName = (sid: string | null) => p.sites.find((s) => s.id === sid)?.name
  const located = p.sites.filter((s): s is typeof s & { lat: number; lng: number } => s.lat != null && s.lng != null)
  const workDoneCr = (p.awardedCr * p.physical) / 100

  return (
    <div>
      <Link to="/projects" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-500 hover:text-ink-900"><ArrowLeft size={16} /> All projects</Link>

      <div className="relative mb-6 overflow-hidden rounded-3xl bg-ink-950 p-6 text-white sm:p-8">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(56,189,248,.22),transparent_60%),radial-gradient(ellipse_at_bottom_left,rgba(245,158,11,.16),transparent_55%)]" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-white/10 px-2.5 py-1 font-medium text-ink-200">{p.code}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-volt-500/15 px-2.5 py-1 font-semibold text-volt-300" title={p.schemeName}><Landmark size={12} /> {p.scheme}</span>
              <StatusBadge status={p.status} />
              {p.lifecycle !== 'ACTIVE' && <span className="rounded-full bg-white/10 px-2.5 py-1 font-medium text-ink-200">{p.lifecycle.replace('_', ' ').toLowerCase()}</span>}
            </div>
            <h1 className="mt-3 max-w-2xl font-display text-2xl font-extrabold tracking-tight sm:text-[32px]">{p.name}</h1>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-300">
              <span className="flex items-center gap-1.5"><MapPin size={14} /> {p.sites.length} site{p.sites.length !== 1 && 's'} · {p.division} division, {p.circle} circle</span>
              <span className="flex items-center gap-1.5"><Building2 size={14} /> {p.agencyName}</span>
              <span className="flex items-center gap-1.5"><CalendarClock size={14} /> {date(p.startDate)} → {date(p.targetDate)}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {user.role === 'AGENCY' && (
              <>
                <Link to={`/submit?project=${p.id}`}><Button className="bg-volt-500 text-ink-950 hover:bg-volt-400"><Upload size={16} /> Submit progress</Button></Link>
                <Link to={`/bills?project=${p.id}&new=1`}><Button variant="secondary" className="border-white/15 bg-white/5 text-white hover:bg-white/10"><Receipt size={16} /> Raise bill</Button></Link>
              </>
            )}
            {user.role === 'ADMIN' && (
              <>
                <Button variant="secondary" onClick={() => setAddingSite(true)} className="border-white/15 bg-white/5 text-white hover:bg-white/10"><Plus size={16} /> Add site</Button>
                <Button variant="secondary" onClick={() => setEditing(true)} className="border-white/15 bg-white/5 text-white hover:bg-white/10"><Pencil size={16} /> Edit project</Button>
              </>
            )}
          </div>
        </div>
        <div className="relative mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            { l: 'Physical progress', v: `${p.physical}%`, s: `Plan ${p.planned}% · across ${p.sites.length} site${p.sites.length !== 1 ? 's' : ''}` },
            { l: 'Sites complete', v: `${p.sites.filter((s) => s.physical >= 100).length} / ${p.sites.length}`, s: 'all milestones done' },
            { l: 'Quality of work', v: p.latestQuality ? QUALITY[p.latestQuality].label : 'Not rated', s: `Latest rating · ${p.inspectionCount} inspection${p.inspectionCount !== 1 ? 's' : ''}` },
            { l: daysLeft >= 0 ? 'Days remaining' : 'Days overdue', v: Math.abs(daysLeft), s: `Target ${date(p.targetDate)}` },
          ].map((k) => (
            <div key={k.l} className="rounded-2xl border border-white/10 bg-white/[.04] p-4 backdrop-blur">
              <div className="text-xs text-ink-400">{k.l}</div>
              <div className="mt-1 font-display text-2xl font-extrabold tabular-nums">{k.v}</div>
              <div className="text-xs text-ink-400">{k.s}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-ink-100">
        {TABS.map((t) => {
          const n = t === 'Sites' ? p.sites.length : t === 'Evidence' ? p.mediaCount : t === 'Updates' ? subs?.length : t === 'Bills' ? bills?.length : undefined
          return (
            <button key={t} onClick={() => setTab(t)} className={clsx('relative shrink-0 px-4 py-3 text-sm font-semibold transition', tab === t ? 'text-ink-900' : 'text-ink-400 hover:text-ink-700')}>
              {t === 'Updates' ? 'Progress updates' : t}
              {n !== undefined && <span className="ml-1.5 rounded-full bg-ink-100 px-1.5 text-xs text-ink-500">{n}</span>}
              {tab === t && <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-volt-500" />}
            </button>
          )
        })}
      </div>

      {tab === 'Overview' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Project S-curve" subtitle="Cumulative physical % — planned from milestone dates, actual from engineer approvals across sites" action={<Legend items={[{ label: 'Planned', color: '#7587a8', dashed: true }, { label: 'Approved actual', color: SERIES[0] }]} />} />
            <div className="h-[300px] px-2 pb-4 pt-4">
              {curve ? (
                <ResponsiveContainer>
                  <ComposedChart data={curve} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
                    <defs><linearGradient id="pa" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.28} /><stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} /></linearGradient></defs>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="label" {...axisProps} minTickGap={16} />
                    <YAxis {...axisProps} domain={[0, 100]} unit="%" width={48} />
                    <Tooltip content={<ChartTooltip fmt={(v) => `${v}%`} />} />
                    <Line isAnimationActive={animate} type="monotone" dataKey="planned" name="Planned" stroke="#7587a8" strokeDasharray="5 4" strokeWidth={2} dot={false} />
                    <Area isAnimationActive={animate} type="monotone" dataKey="actual" name="Approved actual" stroke={SERIES[0]} strokeWidth={2.5} fill="url(#pa)" dot={false} connectNulls={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : <Loading />}
            </div>
          </Card>
          <Card className="p-5">
            <h3 className="font-display text-[15px] font-bold text-ink-900">Physical progress</h3>
            <div className="mt-5 flex justify-around">
              <Gauge value={p.physical} label="Done" color={SERIES[0]} size={108} />
              <Gauge value={p.planned} label="Planned by today" color="#7587a8" size={108} />
            </div>
            <div className="mt-4 space-y-2 border-t border-ink-50 pt-4 text-sm">
              {[
                ['Category', p.category],
                ['LOA', p.loaNumber ? `${p.loaNumber}${p.loaDate ? ` · ${date(p.loaDate)}` : ''}` : '—'],
                ['LOA copy', p.loaUrl ? <a href={p.loaUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-grid-600 hover:underline"><FileText size={13} /> View</a> : 'Not attached'],
                ['Executing officer', p.eeeLogins ?? '—'],
              ].map(([k, v]) => <div key={k as string} className="flex justify-between gap-4"><span className="shrink-0 text-ink-400">{k}</span><span className="text-right font-medium text-ink-800">{v}</span></div>)}
            </div>
          </Card>
          <Card className="xl:col-span-3">
            <CardHeader title="Latest evidence" subtitle="Geo-tagged photos from site" action={<button onClick={() => setTab('Evidence')} className="text-xs font-semibold text-grid-600 hover:underline">View all</button>} />
            <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-3 lg:grid-cols-6">
              {media?.slice(0, 6).map((m) => <MediaTile key={m.id} m={m} compact onClick={() => setLightbox(m)} />)}
              {media?.length === 0 && <div className="col-span-full text-sm text-ink-400">No evidence uploaded yet.</div>}
            </div>
          </Card>
        </div>
      )}

      {tab === 'Sites' && (
        <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-ink-50/70"><tr className="text-left text-xs uppercase tracking-wide text-ink-400"><th className="px-4 py-3">Site / village</th><th className="px-4 py-3">Section</th><th className="px-4 py-3">Milestones</th><th className="w-44 px-4 py-3">Physical</th></tr></thead>
                <tbody>
                  {p.sites.map((s) => (
                    <tr key={s.id} className="border-t border-ink-50 align-top">
                      <td className="px-4 py-3"><div className="font-semibold text-ink-900">{s.name}</div><div className="text-xs text-ink-400">{s.district} · share {s.weight}</div></td>
                      <td className="px-4 py-3 text-ink-600">{s.section}<div className="text-xs text-ink-400">{s.subdivision} subdivision</div></td>
                      <td className="px-4 py-3">
                        <div className="flex gap-1">
                          {p.milestones.map((m) => {
                            const v = s.progress[m.id] ?? 0
                            return <div key={m.id} title={`${m.name}: ${v}%`} className="h-6 w-6 overflow-hidden rounded bg-ink-100"><div className="w-full bg-grid-500" style={{ height: `${v}%`, marginTop: `${100 - v}%` }} /></div>
                          })}
                        </div>
                      </td>
                      <td className="px-4 py-3"><div className="mb-1 text-xs font-semibold text-ink-800">{s.physical}%</div><Progress value={s.physical} size="sm" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card className="overflow-hidden">
            <div className="h-[420px]">
              <MapContainer bounds={located.length ? located.map((s) => [s.lat, s.lng] as [number, number]) : [[24.5, 83.5], [25.8, 87.2]]} boundsOptions={{ padding: [40, 40], maxZoom: 12 }} className="h-full w-full">
                <TileLayer {...TILES} />
                {located.map((s) => (
                  <CircleMarker key={s.id} center={[s.lat, s.lng]} radius={9} pathOptions={{ color: '#fff', weight: 2, fillColor: s.physical >= 100 ? '#52648a' : SERIES[0], fillOpacity: 0.9 }}>
                    <MapTip direction="top" offset={[0, -8]}>{s.name} · {s.physical}%</MapTip>
                  </CircleMarker>
                ))}
              </MapContainer>
            </div>
          </Card>
        </div>
      )}

      {tab === 'Milestones' && (
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-[15px] font-bold text-ink-900">How physical progress is calculated</h3>
                <p className="mt-1 max-w-2xl text-sm text-ink-500">The work is split into milestones sharing <b>100 points</b>. Each milestone earns its points × its approved % (averaged across {p.sites.length} site{p.sites.length !== 1 && 's'} by site share). Their sum is the project's physical progress.</p>
              </div>
              {canRevise && <Button variant="secondary" onClick={() => setRevising(true)}><Pencil size={15} /> Revise plan</Button>}
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="text-left text-xs uppercase text-ink-400"><th className="py-2">Milestone</th><th className="py-2 text-right">Points</th><th className="py-2 text-right">Approved %</th><th className="py-2 text-right">Earned</th>{canRevise && <th className="w-12" />}</tr></thead>
                <tbody>
                  {p.milestones.map((m) => (
                    <tr key={m.id} className="border-t border-ink-50">
                      <td className="py-2.5"><div className="font-medium text-ink-800">{m.name}</div>{m.criteria && <div className="text-xs text-ink-400">Done when: {m.criteria}</div>}</td>
                      <td className="py-2.5 text-right tabular-nums">{m.weight}</td>
                      <td className="py-2.5 text-right tabular-nums">{m.progress}%</td>
                      <td className="py-2.5 text-right font-semibold tabular-nums text-ink-900">{(m.weight * m.progress / 100).toFixed(1)}</td>
                      {canRevise && (
                        <td className="py-2.5 text-right">
                          <button onClick={() => setRemoving(m)} disabled={m.hasHistory || p.milestones.length < 2} aria-label={`Delete ${m.name}`}
                            title={m.hasHistory ? 'Has progress updates, so it cannot be deleted' : 'Delete this milestone'}
                            className="rounded-lg p-1.5 text-ink-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-400"><Trash2 size={15} /></button>
                        </td>
                      )}
                    </tr>
                  ))}
                  <tr className="border-t-2 border-ink-100 font-bold"><td className="py-2.5">Project physical progress</td><td className="py-2.5 text-right">100</td><td /><td className="py-2.5 text-right text-grid-700">{p.physical}%</td>{canRevise && <td />}</tr>
                </tbody>
              </table>
            </div>
            <PlanTimeline rows={p.milestones} start={p.startDate} target={p.targetDate} progress={p.milestones.map((m) => m.progress)} />
          </Card>

          <Card className="p-2 sm:p-6">
            <ol className="relative">
              {p.milestones.map((m, i) => {
                const done = m.progress >= 100
                const active = !done && m.progress > 0
                const late = !done && new Date(m.plannedEnd) < new Date()
                return (
                  <li key={m.id} className="relative flex gap-4 pb-8 last:pb-0">
                    {i < p.milestones.length - 1 && <span className={clsx('absolute left-[15px] top-8 h-[calc(100%-24px)] w-0.5', done ? 'bg-green-500' : 'bg-ink-100')} />}
                    <div className={clsx('relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full ring-4 ring-white', done ? 'bg-green-500 text-white' : active ? 'bg-volt-500 text-ink-950' : 'bg-ink-100 text-ink-400')}>
                      {done ? <CheckCircle2 size={16} /> : active ? <Clock size={16} /> : <Circle size={14} />}
                    </div>
                    <div className="flex-1 rounded-2xl border border-ink-100 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-ink-900">{m.name} <span className="ml-1 rounded bg-ink-100 px-1.5 py-0.5 text-[11px] font-semibold text-ink-600">{m.weight} pts</span> {late && <span className="ml-1 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">Past planned end</span>}</div>
                          <div className="text-xs text-ink-400">Planned {date(m.plannedStart)} – {date(m.plannedEnd)}{m.actualEnd && ` · Completed ${date(m.actualEnd)}`}</div>
                          {m.criteria && <div className="mt-1 text-xs text-ink-500">Done when: {m.criteria}</div>}
                        </div>
                        <span className="font-display text-lg font-extrabold tabular-nums text-ink-900">{m.progress}%</span>
                      </div>
                      <div className="mt-3"><Progress value={m.progress} size="sm" /></div>
                      {p.sites.length > 1 && (
                        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
                          {p.sites.map((s) => <span key={s.id}>{s.name}: <b className={clsx((s.progress[m.id] ?? 0) >= 100 ? 'text-green-700' : 'text-ink-700')}>{s.progress[m.id] ?? 0}%</b></span>)}
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          </Card>

          <Card>
            <CardHeader title="Plan revisions" subtitle="Every change to milestones, points or target date, with the reason" />
            {!revisions ? <Loading /> : revisions.length === 0 ? <div className="px-5 pb-5 pt-3 text-sm text-ink-400">The plan has not been revised since the project was created.</div> : (
              <ul className="divide-y divide-ink-50 px-5 pb-3">
                {revisions.map((r) => (
                  <li key={r.id} className="py-3">
                    <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="font-semibold text-ink-900">{r.reason}</span><span className="text-xs text-ink-400">{dateTime(r.at)}</span></div>
                    <div className="mt-0.5 text-xs text-ink-500"><span className="font-mono">{r.loginId}</span> · {r.by}</div>
                    <ul className="mt-1.5 space-y-0.5 text-xs text-ink-600">{diffPlan(r).map((d, k) => <li key={k}>• {d}</li>)}</ul>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {tab === 'Evidence' && (
        !media ? <Loading /> : media.length === 0 ? <Card><Empty title="No evidence yet" hint="Agencies attach geo-tagged photos when submitting progress." icon={<ImageIcon size={22} />} /></Card> : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {media.map((m) => <MediaTile key={m.id} m={m} onClick={() => setLightbox(m)} />)}
          </div>
        )
      )}

      {tab === 'Updates' && (
        <Card>
          {!subs ? <Loading /> : subs.length === 0 ? <Empty title="No progress updates yet" icon={<Upload size={22} />} /> : (
            <ul className="divide-y divide-ink-50">
              {subs.map((s) => (
                <li key={s.id} className="p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-ink-900">{s.ref} · {s.siteName} · {s.milestoneName}</div>
                    <SubmissionBadge status={s.status} />
                  </div>
                  <div className="mt-1 text-sm text-ink-600">{s.remarks}</div>
                  <div className="mt-2 text-xs text-ink-400">
                    {s.previousProgress}% → {s.reportedProgress}% · {s.submittedBy} · {dateTime(s.submittedAt)}
                    {s.reviewedBy && ` · reviewed by ${s.reviewerLogin} (${s.reviewedBy})${s.reviewMode === 'SITE_VISIT' ? ' after site visit' : s.reviewMode === 'DESK' ? ' at desk' : ''}`}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === 'Bills' && (
        <Card>
          <div className="grid grid-cols-2 gap-4 border-b border-ink-100 p-5 text-sm sm:grid-cols-4">
            {[
              ['Value of approved work', cr(+workDoneCr.toFixed(2))],
              ['Bills approved', cr(+p.approvedBillsCr.toFixed(2))],
              ['Disbursed', cr(+p.spentCr.toFixed(2))],
              ['Bills awaiting approval', cr(+p.pendingBillsCr.toFixed(2))],
            ].map(([k, v]) => <div key={k}><div className="text-xs text-ink-400">{k}</div><div className="mt-0.5 font-semibold tabular-nums text-ink-800">{v}</div></div>)}
          </div>
          {!bills ? <Loading /> : bills.length === 0 ? <Empty title="No bills yet" icon={<Receipt size={22} />} /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-ink-50/70"><tr className="text-left text-xs uppercase tracking-wide text-ink-400"><th className="px-4 py-3">Bill</th><th className="px-4 py-3 text-right">Claimed</th><th className="px-4 py-3 text-right">Approved</th><th className="px-4 py-3 text-right">Disbursed</th><th className="px-4 py-3">Status</th></tr></thead>
                <tbody>
                  {bills.map((b) => (
                    <tr key={b.id} className="border-t border-ink-50">
                      <td className="px-4 py-3"><div className="font-semibold text-ink-900">{b.agencyBillNo}</div><div className="text-xs text-ink-400">{b.ref} · {date(b.billDate)}</div></td>
                      <td className="px-4 py-3 text-right tabular-nums">{inr(b.amountClaimed)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{b.amountApproved ? inr(b.amountApproved) : '—'}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{b.amountPaid ? <>{inr(b.amountPaid)}<div className="text-xs text-ink-400">{b.paymentRef} · {date(b.paidOn!)}</div></> : '—'}</td>
                      <td className="px-4 py-3"><BillBadge status={b.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'Inspections' && (
        <Card>
          <CardHeader title="Inspections" subtitle="Quality of work checked at site by SBPDCL engineers and officers" action={(user.role === 'ENGINEER' || user.role === 'OFFICER') && <Button onClick={() => setInspecting(true)}><Plus size={16} /> Record inspection</Button>} />
          {!insp ? <Loading /> : insp.length === 0 ? <Empty title="No inspections yet" icon={<ClipboardList size={22} />} /> : (
            <ul className="divide-y divide-ink-50">
              {insp.map((i) => (
                <li key={i.id} className="flex flex-col gap-2 p-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="font-semibold text-ink-900">{i.inspector} <span className="font-normal text-ink-400">· {i.designation}{i.site && ` · ${i.site}`}</span></div>
                    <div className="mt-1 text-sm text-ink-600">{i.notes}</div>
                    {i.photos.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{i.photos.map((m) => <button key={m.id} onClick={() => setLightbox(m)} className="w-24"><MediaTile m={m} compact /></button>)}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className={clsx('rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', QUALITY[i.outcome].chip)}>{QUALITY[i.outcome].label}</span>
                    <span className="text-sm text-ink-400">{date(i.date)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {editing && <EditProject p={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload() }} />}
      {revising && <RevisePlan p={p} onClose={() => setRevising(false)} onSaved={() => { setRevising(false); reload(); reloadRevisions() }} />}
      {removing && <RemoveMilestone p={p} m={removing} onClose={() => setRemoving(null)} onSaved={() => { setRemoving(null); reload(); reloadRevisions() }} />}
      {inspecting && <RecordInspection p={p} onClose={() => setInspecting(false)} onSaved={() => { setInspecting(false); reloadInsp(); reload() }} />}
      {addingSite && <AddSite p={p} onClose={() => setAddingSite(false)} onSaved={() => { setAddingSite(false); reload() }} />}

      {lightbox && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink-950/85 p-4 backdrop-blur" onClick={() => setLightbox(null)}>
          <div className="w-full max-w-4xl animate-rise" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex justify-end gap-2">
              <a href={lightbox.url} target="_blank" rel="noreferrer" className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20" aria-label="Open original"><ExternalLink size={18} /></a>
              <button onClick={() => setLightbox(null)} className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20" aria-label="Close"><X size={18} /></button>
            </div>
            {lightbox.kind === 'VIDEO' ? <video src={lightbox.url} controls className="max-h-[70vh] w-full rounded-xl bg-black" /> : lightbox.kind === 'PHOTO' ? <img src={lightbox.url} alt={lightbox.caption ?? ''} className="max-h-[70vh] w-full rounded-xl object-contain" /> : <div className="grid h-60 place-items-center rounded-xl bg-white"><FileText size={40} /></div>}
            <div className="mt-3 grid grid-cols-2 gap-3 rounded-2xl bg-white p-4 text-sm sm:grid-cols-4">
              <div><div className="text-xs text-ink-400">Site · milestone</div><div className="font-medium">{siteName(lightbox.siteId) ?? '—'} · {msName(lightbox.milestoneId)}</div></div>
              <div><div className="text-xs text-ink-400">Captured</div><div className="font-medium">{lightbox.takenAt ? dateTime(lightbox.takenAt) : '—'}</div></div>
              <div><div className="text-xs text-ink-400">GPS</div><div className="font-medium">{lightbox.lat != null ? `${lightbox.lat.toFixed(5)}, ${lightbox.lng!.toFixed(5)}` : 'Not recorded'}</div></div>
              <div><div className="text-xs text-ink-400">Caption</div><div className="font-medium">{lightbox.caption ?? '—'}</div></div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const LIFECYCLE = [['ACTIVE', 'Active'], ['ON_HOLD', 'On hold'], ['CLOSED', 'Closed (work complete)'], ['CANCELLED', 'Cancelled']]

function EditProject({ p, onClose, onSaved }: { p: Detail; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: p.name, targetDate: p.targetDate, lifecycle: p.lifecycle, sanctionedCr: String(p.sanctionedCr), awardedCr: String(p.awardedCr), loaNumber: p.loaNumber ?? '', loaDate: p.loaDate ?? '' })
  const [loaFile, setLoaFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api.updateProject(p.id, {
        name: f.name.trim(), targetDate: f.targetDate, lifecycle: f.lifecycle, sanctionedCr: +f.sanctionedCr, awardedCr: +f.awardedCr,
        ...(f.loaNumber.trim() ? { loaNumber: f.loaNumber.trim() } : {}), ...(f.loaDate ? { loaDate: f.loaDate } : {}),
      })
      if (loaFile) await api.uploadMedia(loaFile, { projectId: p.id, purpose: 'LOA', caption: `LOA ${f.loaNumber.trim()}` })
      onSaved()
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Edit ${p.code}`} onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>Save changes</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Project name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={inputCls} /></Field></div>
        <Field label="Target date" hint={`Start ${date(p.startDate)}`}><input type="date" value={f.targetDate} onChange={(e) => setF({ ...f, targetDate: e.target.value })} className={inputCls} /></Field>
        <Field label="Status">
          <select value={f.lifecycle} onChange={(e) => setF({ ...f, lifecycle: e.target.value })} className={inputCls}>
            {LIFECYCLE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Sanctioned cost (₹ crore)"><input value={f.sanctionedCr} onChange={(e) => setF({ ...f, sanctionedCr: e.target.value })} inputMode="decimal" className={inputCls} /></Field>
        <Field label="Awarded value (₹ crore)" hint="LOA contract value; bills can't exceed it"><input value={f.awardedCr} onChange={(e) => setF({ ...f, awardedCr: e.target.value })} inputMode="decimal" className={inputCls} /></Field>
        <Field label="LOA number"><input value={f.loaNumber} onChange={(e) => setF({ ...f, loaNumber: e.target.value })} className={inputCls} /></Field>
        <Field label="LOA date"><input type="date" value={f.loaDate} onChange={(e) => setF({ ...f, loaDate: e.target.value })} className={inputCls} /></Field>
        <div className="sm:col-span-2">
          <Field label={p.loaUrl ? 'Replace LOA copy' : 'Attach LOA copy'} hint="PDF or image">
            <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setLoaFile(e.target.files?.[0] ?? null)} className="block w-full text-sm text-ink-600 file:mr-3 file:rounded-lg file:border-0 file:bg-ink-900 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white" />
          </Field>
        </div>
      </div>
      <p className="mt-4 text-xs text-ink-400">Progress changes only through engineer review, and money only through bills. Every edit here is recorded in the audit log.</p>
      {error && <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
    </Modal>
  )
}

function ClickToPlace({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)) })
  return null
}

function AddSite({ p, onClose, onSaved }: { p: Detail; onClose: () => void; onSaved: () => void }) {
  const offices = useApi(api.offices)
  const districts = useApi(api.districts)
  const [office, setOffice] = useState<OfficeValue>({ circleId: p.circleId, divisionId: p.divisionId })
  const [f, setF] = useState({ name: '', districtId: '', lat: '', lng: '', weight: '1' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const located = p.sites.filter((s): s is typeof s & { lat: number; lng: number } => s.lat != null && s.lng != null)
  const center: [number, number] = located[0] ? [located[0].lat, located[0].lng] : [25.1, 85.3]
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api.addSite(p.id, { name: f.name.trim(), sectionId: office.sectionId!, districtId: +f.districtId, lat: f.lat.trim() ? +f.lat : null, lng: f.lng.trim() ? +f.lng : null, weight: +f.weight || 1 })
      onSaved()
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }
  return (
    <Modal title="Add a site" onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !f.name || !office.sectionId || !f.districtId || !!f.lat.trim() !== !!f.lng.trim()}>Add site</Button></>}>
      {!offices.data || !districts.data ? <Loading /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Village / location"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={inputCls} /></Field>
            <Field label="District">
              <select value={f.districtId} onChange={(e) => setF({ ...f, districtId: e.target.value })} className={inputCls}>
                <option value="">Select…</option>
                {districts.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            <OfficePicker offices={offices.data as OfficeCircle[]} depth="SECTION" value={office} onChange={setOffice} lockCircle={p.circleId} />
          </div>
          <div className="mt-4 h-56 overflow-hidden rounded-xl ring-1 ring-ink-100">
            <MapContainer center={center} zoom={10} className="h-full w-full">
              <TileLayer {...TILES} />
              <ClickToPlace onPick={(lat, lng) => setF((x) => ({ ...x, lat: String(lat), lng: String(lng) }))} />
              {located.map((s) => <CircleMarker key={s.id} center={[s.lat, s.lng]} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#a9b6cf', fillOpacity: 1 }}><Popup>{s.name}</Popup></CircleMarker>)}
              {f.lat && f.lng && <CircleMarker center={[+f.lat, +f.lng]} radius={9} pathOptions={{ color: '#fff', weight: 3, fillColor: '#f59e0b', fillOpacity: 1 }} />}
            </MapContainer>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <Field label="Latitude" hint="Optional"><input value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} className={inputCls} /></Field>
            <Field label="Longitude"><input value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} className={inputCls} /></Field>
            <Field label="Site share" hint="Relative size"><input value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} className={inputCls} /></Field>
          </div>
          {error && <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        </>
      )}
    </Modal>
  )
}

/** Human-readable summary of what a plan revision changed. */
function diffPlan(r: PlanRevision): string[] {
  const out: string[] = []
  if (r.targetBefore !== r.targetAfter && r.targetAfter) out.push(`Target date ${date(r.targetBefore!)} → ${date(r.targetAfter)}`)
  const before = new Map(r.before.map((m) => [m.id, m]))
  for (const a of r.after) {
    const b = a.id ? before.get(a.id) : undefined
    if (!b) { out.push(`Added “${a.name}” (${a.weight} pts)`); continue }
    if (b.name !== a.name) out.push(`Renamed “${b.name}” → “${a.name}”`)
    if (b.weight !== a.weight) out.push(`“${a.name}” points ${b.weight} → ${a.weight}`)
    if (b.plannedStart !== a.plannedStart || b.plannedEnd !== a.plannedEnd) out.push(`“${a.name}” dates ${date(b.plannedStart)}–${date(b.plannedEnd)} → ${date(a.plannedStart)}–${date(a.plannedEnd)}`)
  }
  const kept = new Set(r.after.map((m) => m.id))
  for (const b of r.before) if (!kept.has(b.id)) out.push(`Removed “${b.name}” (${b.weight} pts)`)
  return out.length ? out : ['Order or criteria changed']
}

function RevisePlan({ p, onClose, onSaved }: { p: Detail; onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<PlanRow[]>(p.milestones.map((m) => ({ id: m.id, name: m.name, weight: m.weight, plannedStart: m.plannedStart, plannedEnd: m.plannedEnd, criteria: m.criteria, locked: m.hasHistory })))
  const [target, setTarget] = useState(p.targetDate)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const total = pointsTotal(rows)
  const ready = Math.abs(total - 100) < 0.01 && reason.trim().length >= 10 && rows.every((r) => r.name.trim() && Number(r.weight) > 0)
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api.reviseMilestones(p.id, {
        reason: reason.trim(), targetDate: target !== p.targetDate ? target : undefined,
        milestones: rows.map(({ locked: _l, ...r }) => ({ ...r, weight: Number(r.weight), criteria: r.criteria || null })),
      })
      onSaved()
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={`Revise milestone plan · ${p.code}`} onClose={onClose} xl footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !ready}>Save revision</Button></>}>
      <div className="mb-4 rounded-xl bg-volt-50 px-3 py-2.5 text-xs text-volt-800">
        Changing points changes the project's physical % immediately. Milestones with progress updates (<span className="inline-flex align-middle"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>) cannot be removed. New milestones start at 0% at every site. The revision and reason are recorded.
      </div>
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <Field label="Target date" hint={`Start ${date(p.startDate)} · extend here for an EOT`}><input type="date" value={target} min={p.startDate} onChange={(e) => setTarget(e.target.value)} className={inputCls} /></Field>
      </div>
      <MilestonePlanEditor rows={rows} onChange={setRows} start={p.startDate} target={target} />
      <div className="mt-4"><Field label="Reason for revision *" hint="e.g. EOT approved vide letter no. …, scope reduced at Kesari, points re-balanced as per HQ"><textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} /></Field></div>
      {error && <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
    </Modal>
  )
}

function RecordInspection({ p, onClose, onSaved }: { p: Detail; onClose: () => void; onSaved: () => void }) {
  const today = todayLocal()
  const [siteId, setSiteId] = useState(p.sites[0]?.id ?? '')
  const [on, setOn] = useState(today)
  const [quality, setQuality] = useState<Quality | null>(null)
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const site = p.sites.find((s) => s.id === siteId)
  const uploads = useUploads(() => ({ projectId: p.id, siteId: siteId || undefined, caption: `Inspection · ${site?.name ?? p.name}` }), getLocation)

  const save = async () => {
    if (!quality) return setErr('Choose the quality of work.')
    if (notes.trim().length < 10) return setErr('Write what you found (at least 10 characters).')
    setBusy(true)
    setErr('')
    try {
      await api.createInspection({ projectId: p.id, siteId: siteId || undefined, inspectedOn: on, outcome: quality, notes: notes.trim(), mediaIds: uploads.done })
      onSaved()
    } catch (e) {
      setErr((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Record inspection" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Site / village">
            <select id="insp-site" value={siteId} onChange={(e) => setSiteId(e.target.value)} className={inputCls}>
              {p.sites.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.section}</option>)}
            </select>
          </Field>
          <Field label="Date of visit"><input id="insp-date" type="date" max={today} value={on} onChange={(e) => setOn(e.target.value)} className={inputCls} /></Field>
        </div>
        <div>
          <div className="mb-2 text-sm font-medium text-ink-700">Quality of work</div>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(QUALITY) as Quality[]).map((q) => (
              <button key={q} type="button" onClick={() => setQuality(q)} className={clsx('rounded-xl border p-2.5 text-sm font-semibold', quality === q ? clsx('ring-1', QUALITY[q].chip) : 'border-ink-200 text-ink-700 hover:border-ink-300')}>{QUALITY[q].label}</button>
            ))}
          </div>
        </div>
        <Field label="What did you find?">
          <textarea id="insp-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} placeholder="e.g. Pole foundations and earthing proper; danger boards missing on 3 poles." />
        </Field>
        <UploadButtons onFiles={(f) => uploads.add(f, 6)} accept="image/jpeg,image/png,image/webp,image/heic,video/mp4" />
        <UploadGrid files={uploads.files} onRemove={uploads.remove} />
        {err && <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || uploads.busy}>{busy && <Loader2 size={16} className="animate-spin" />} Save inspection</Button>
        </div>
      </div>
    </Modal>
  )
}

// Deletes one milestone (only one with no progress updates); its points are shared out so the plan still totals 100.
function RemoveMilestone({ p, m, onClose, onSaved }: { p: Detail; m: Detail['milestones'][number]; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const rest = p.milestones.filter((x) => x.id !== m.id)
  const restTotal = rest.reduce((t, x) => t + x.weight, 0)
  const scaled = rest.map((x) => ({ ...x, weight: Math.round((x.weight * 100 / restTotal) * 10) / 10 }))
  const drift = Math.round((100 - scaled.reduce((t, x) => t + x.weight, 0)) * 10) / 10
  if (drift) { const big = scaled.reduce((a, b) => (b.weight > a.weight ? b : a)); big.weight = Math.round((big.weight + drift) * 10) / 10 }

  const save = async () => {
    if (reason.trim().length < 10) return setErr('Give a reason of at least 10 characters.')
    setBusy(true)
    setErr('')
    try {
      await api.reviseMilestones(p.id, {
        reason: `Removed milestone "${m.name}": ${reason.trim()}`,
        milestones: scaled.map((x) => ({ id: x.id, name: x.name, weight: x.weight, plannedStart: x.plannedStart, plannedEnd: x.plannedEnd, criteria: x.criteria })),
      })
      onSaved()
    } catch (e) {
      setErr((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Delete "${m.name}"?`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-ink-600">Its <b>{m.weight} points</b> will be shared among the other milestones, so the plan still adds up to 100:</p>
        <table className="w-full">
          <tbody>
            {scaled.map((x) => {
              const before = rest.find((r) => r.id === x.id)!.weight
              return <tr key={x.id} className="border-t border-ink-50"><td className="py-1.5 text-ink-700">{x.name}</td><td className="py-1.5 text-right tabular-nums text-ink-400">{before}</td><td className="py-1.5 text-right font-semibold tabular-nums text-ink-900">→ {x.weight}</td></tr>
            })}
          </tbody>
        </table>
        <Field label="Why is it not needed?">
          <textarea id="rm-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. No road crossing on this route, so guarding is not required." />
        </Field>
        {err && <div className="rounded-xl bg-red-50 px-3 py-2 text-red-700">{err}</div>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={save} disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />} Delete milestone</Button>
        </div>
      </div>
    </Modal>
  )
}
