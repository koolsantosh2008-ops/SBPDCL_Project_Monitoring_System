import { useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { AlertTriangle, ArrowRight, Building, CheckCircle2, ClipboardCheck, Inbox, Loader2, MapPin, RotateCcw, Send, ShieldCheck, ShieldQuestion, XCircle } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import type { Quality, SubmissionStatus } from '@/lib/types'
import { QUALITY } from '@/lib/theme'
import { ago, dateTime } from '@/lib/format'
import { Button, Card, Empty, ErrorState, Loading, MediaTile, PageHeader, SubmissionBadge, inputCls } from '@/components/ui'
import { UploadButtons, UploadGrid, getLocation, useUploads } from '@/components/uploader'

// review  — engineer (JEE/AEE) checks agency progress for sites in their area and forwards it
// approve — officer (EEE/ESE/HQ) gives the final approval; only then does progress count
// mine    — agency tracks its updates and corrects RETURNED ones
type Mode = 'review' | 'approve' | 'mine'

const CONFIG: Record<Mode, { title: string; subtitle: string; open: SubmissionStatus[]; closed: SubmissionStatus[] }> = {
  review: { title: 'Progress review', subtitle: 'Check the update, then forward it to the officer or return it to the agency.', open: ['SUBMITTED'], closed: ['VERIFIED', 'APPROVED', 'RETURNED', 'REJECTED'] },
  approve: { title: 'Progress approvals', subtitle: 'Updates checked by the engineer. Approve to count the progress, or return it.', open: ['VERIFIED'], closed: ['APPROVED', 'REJECTED'] },
  mine: { title: 'My submissions', subtitle: 'Returned updates need your correction.', open: ['RETURNED', 'SUBMITTED', 'VERIFIED'], closed: ['APPROVED', 'REJECTED'] },
}

const ACTION: Record<SubmissionStatus, { label: string; icon: typeof CheckCircle2; variant: 'success' | 'secondary' | 'danger' | 'primary' }> = {
  VERIFIED: { label: 'Verify & forward to officer', icon: Send, variant: 'success' },
  APPROVED: { label: 'Approve', icon: CheckCircle2, variant: 'success' },
  RETURNED: { label: 'Return for correction', icon: RotateCcw, variant: 'secondary' },
  REJECTED: { label: 'Reject', icon: XCircle, variant: 'danger' },
  SUBMITTED: { label: 'Resubmit', icon: Send, variant: 'primary' },
}

export default function WorkflowQueue({ mode }: { mode: Mode }) {
  const cfg = CONFIG[mode]
  const [tab, setTab] = useState<'open' | 'closed'>('open')
  const [selId, setSelId] = useState<string>()
  const statuses = tab === 'open' ? cfg.open : cfg.closed
  const { data: list, error, loading, reload } = useApi(() => api.submissions({ status: statuses, source: 'FIELD', limit: 200 }), [tab, mode])
  const { data: counts } = useApi(api.submissionCounts, [list])
  const openCount = counts ? cfg.open.reduce((s, k) => s + counts[k], 0) : undefined
  const sel = list?.find((s) => s.id === selId) ?? list?.[0]

  return (
    <div>
      <PageHeader title={cfg.title} subtitle={cfg.subtitle} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[420px_1fr]">
        <Card className="overflow-hidden">
          <div className="flex border-b border-ink-100 p-1.5">
            {(['open', 'closed'] as const).map((t) => (
              <button key={t} onClick={() => { setTab(t); setSelId(undefined) }} className={clsx('flex-1 rounded-xl py-2 text-sm font-semibold', tab === t ? 'bg-ink-900 text-white' : 'text-ink-500 hover:bg-ink-50')}>
                {t === 'open' ? 'Pending' : 'Done'} {t === 'open' && openCount !== undefined && <span className="ml-1 opacity-60">{openCount}</span>}
              </button>
            ))}
          </div>
          {error ? <div className="p-4"><ErrorState error={error} onRetry={reload} /></div> : loading && !list ? <Loading /> : (
            <ul className="max-h-[700px] divide-y divide-ink-50 overflow-y-auto">
              {list?.length === 0 && <Empty title="All clear" hint="Nothing waiting here right now." icon={<Inbox size={22} />} />}
              {list?.map((s) => (
                <li key={s.id}>
                  <button onClick={() => setSelId(s.id)} className={clsx('w-full p-4 text-left transition', sel?.id === s.id ? 'bg-volt-50/70 shadow-[inset_3px_0_0_#f59e0b]' : 'hover:bg-ink-50')}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="line-clamp-1 text-sm font-semibold text-ink-900">{s.siteName} · {s.milestoneName}</div>
                      <SubmissionBadge status={s.status} />
                    </div>
                    <div className="mt-1 line-clamp-1 text-xs text-ink-400">{s.projectName} · {s.section}</div>
                    <div className="mt-2 flex items-center gap-3 text-xs">
                      <span className="font-semibold text-ink-700">{s.previousProgress}% → {s.reportedProgress}%</span>
                      {s.geoMatch === false && <span className="flex items-center gap-1 font-medium text-amber-700"><AlertTriangle size={12} /> Off-site GPS</span>}
                      {s.geoMatch === null && <span className="flex items-center gap-1 font-medium text-ink-500"><ShieldQuestion size={12} /> No GPS</span>}
                      <span className="ml-auto text-ink-400">{ago(s.submittedAt)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {sel ? <Detail key={`${sel.id}-${sel.version}`} id={sel.id} onChange={reload} /> : <Card><Empty title="Select an update" icon={<ClipboardCheck size={22} />} /></Card>}
      </div>
    </div>
  )
}

function Detail({ id, onChange }: { id: string; onChange: () => void }) {
  const { data: s, error, loading, reload } = useApi(() => api.submission(id), [id])
  const [remark, setRemark] = useState('')
  const [reviewMode, setReviewMode] = useState<'SITE_VISIT' | 'DESK' | null>(null)
  const [quality, setQuality] = useState<Quality | null>(null)
  const [reported, setReported] = useState<number | null>(null)
  const [busy, setBusy] = useState<SubmissionStatus | null>(null)
  const [actionError, setActionError] = useState('')
  const uploads = useUploads(() => (s ? { projectId: s.projectId, siteId: s.siteId, milestoneId: s.milestoneId, caption: `${s.siteName} · ${s.milestoneName} (${s.status === 'RETURNED' ? 'correction' : 'review'})` } : null), getLocation)

  if (error) return <ErrorState error={error} onRetry={reload} />
  if (loading || !s) return <Card><Loading /></Card>

  const isReviewer = s.allowedActions.includes('VERIFIED') // engineer; the officer only decides
  const resubmit = s.allowedActions.includes('SUBMITTED')

  const act = async (to: SubmissionStatus) => {
    if (isReviewer && !reviewMode) return setActionError('Select whether you visited the site or reviewed at the desk.')
    if (to === 'VERIFIED' && !quality) return setActionError('Rate the quality of work before forwarding.')
    if ((to === 'RETURNED' || to === 'REJECTED') && remark.trim().length < 5) return setActionError('Please add a remark (at least 5 characters) explaining the reason.')
    setBusy(to)
    setActionError('')
    try {
      await api.transition(s.id, {
        to, version: s.version, remark: remark.trim() || undefined,
        ...(isReviewer ? { reviewMode: reviewMode!, reviewMediaIds: uploads.done, ...(to === 'VERIFIED' ? { quality: quality! } : {}) } : {}),
        ...(to === 'SUBMITTED' ? { reportedProgress: reported ?? s.reportedProgress, remarks: remark.trim().length >= 10 ? remark.trim() : undefined, mediaIds: uploads.done } : {}),
      })
      onChange()
    } catch (e) {
      setActionError((e as ApiError).message)
      if ((e as ApiError).code === 'STALE_VERSION') reload()
    } finally {
      setBusy(null)
    }
  }
  const lastRemark = [...s.trail].reverse().find((t) => t.remark)?.remark

  return (
    <Card className="animate-rise overflow-hidden">
      <div className="border-b border-ink-100 bg-gradient-to-br from-ink-50 to-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-ink-400">{s.ref} · submitted {dateTime(s.submittedAt)} by {s.submittedBy} ({s.agencyName})</div>
            <div className="mt-1 font-display text-xl font-extrabold text-ink-900">{s.siteName} · {s.milestoneName}</div>
            <Link to={`/projects/${s.projectId}`} className="mt-1 flex items-center gap-1 text-sm text-ink-500 hover:text-grid-700"><Building size={13} /> {s.projectName} ({s.projectCode}, {s.scheme})</Link>
            <div className="mt-0.5 flex items-center gap-1 text-sm text-ink-500"><MapPin size={13} /> {s.section} section · {s.subdivision} subdivision · {s.division} division</div>
          </div>
          <SubmissionBadge status={s.status} />
        </div>
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-white p-3 ring-1 ring-ink-100"><div className="text-xs text-ink-400">Claimed at this site</div><div className="mt-0.5 flex items-center gap-1.5 font-display text-lg font-extrabold text-ink-900">{s.previousProgress}% <ArrowRight size={14} className="text-ink-300" /> {s.reportedProgress}%</div></div>
          <div className={clsx('rounded-xl p-3 ring-1', s.geoMatch ? 'bg-green-50 ring-green-100' : s.geoMatch === false ? 'bg-amber-50 ring-amber-100' : 'bg-ink-50 ring-ink-100')}>
            <div className="text-xs text-ink-400">Photo location check</div>
            <div className={clsx('mt-0.5 flex items-center gap-1 text-sm font-semibold', s.geoMatch ? 'text-green-700' : s.geoMatch === false ? 'text-amber-700' : 'text-ink-600')}>
              {s.geoMatch ? <><ShieldCheck size={15} /> Taken at the site</> : s.geoMatch === false ? <><AlertTriangle size={15} /> Taken away from site</> : <><ShieldQuestion size={15} /> No GPS on photos</>}
            </div>
          </div>
          <div className="rounded-xl bg-white p-3 ring-1 ring-ink-100">
            <div className="text-xs text-ink-400">Engineer check</div>
            <div className="mt-0.5 text-sm font-semibold text-ink-800">{s.reviewedBy ? `${s.reviewedBy} · ${s.reviewMode === 'SITE_VISIT' ? 'site visit' : 'desk'}` : 'Not yet'}</div>
            {s.quality && <span className={clsx('mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', QUALITY[s.quality].chip)}>Work: {QUALITY[s.quality].label}</span>}
            {s.approvedBy && <div className="text-xs text-ink-500">Approved by {s.approvedBy}</div>}
          </div>
        </div>
      </div>

      <div className="grid gap-6 p-6 2xl:grid-cols-[1fr_280px]">
        <div className="space-y-5">
          {s.status === 'RETURNED' && lastRemark && (
            <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><RotateCcw size={16} className="mt-0.5 shrink-0" /> <div><b>Returned:</b> {lastRemark}</div></div>
          )}
          <div>
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-400">Agency remarks</div>
            <p className="rounded-xl bg-ink-50 p-4 text-sm leading-relaxed text-ink-700">{s.remarks}</p>
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Agency evidence ({s.media.length})</div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {s.media.map((x) => (
                <a key={x.id} href={x.url} target="_blank" rel="noreferrer">
                  <MediaTile m={x} compact />
                  <div className="mt-1 text-[11px] text-ink-400">{x.lat != null ? `${x.lat.toFixed(4)}, ${x.lng!.toFixed(4)}` : 'No GPS'}</div>
                </a>
              ))}
            </div>
          </div>
          {s.reviewMedia.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Engineer's site photos ({s.reviewMedia.length})</div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{s.reviewMedia.map((x) => <a key={x.id} href={x.url} target="_blank" rel="noreferrer"><MediaTile m={x} compact /></a>)}</div>
            </div>
          )}

          {s.allowedActions.length > 0 && (
            <div className="space-y-4 rounded-2xl border border-ink-100 p-4">
              {isReviewer && (
                <div>
                  <div className="mb-2 text-sm font-medium text-ink-700">How did you check it?</div>
                  <div className="grid grid-cols-2 gap-2">
                    {([['SITE_VISIT', 'Visited the site', 'Add your own photos below (optional)'], ['DESK', 'Desk review', 'Checked photos, GPS and records']] as const).map(([v, t, d]) => (
                      <button key={v} onClick={() => setReviewMode(v)} className={clsx('rounded-xl border p-3 text-left', reviewMode === v ? 'border-ink-900 bg-ink-50 ring-1 ring-ink-900' : 'border-ink-200 hover:border-ink-300')}>
                        <div className="text-sm font-semibold text-ink-900">{t}</div><div className="text-xs text-ink-500">{d}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {isReviewer && (
                <div>
                  <div className="mb-2 text-sm font-medium text-ink-700">Quality of work</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(QUALITY) as Quality[]).map((q) => (
                      <button key={q} onClick={() => setQuality(q)} className={clsx('rounded-xl border p-2.5 text-sm font-semibold', quality === q ? clsx('ring-1', QUALITY[q].chip) : 'border-ink-200 text-ink-700 hover:border-ink-300')}>{QUALITY[q].label}</button>
                    ))}
                  </div>
                </div>
              )}
              {(reviewMode === 'SITE_VISIT' || resubmit) && (
                <div className="space-y-3">
                  <UploadButtons onFiles={(f) => uploads.add(f, 6)} accept="image/jpeg,image/png,image/webp,image/heic,video/mp4" />
                  <UploadGrid files={uploads.files} onRemove={uploads.remove} />
                </div>
              )}
              {resubmit && (
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-ink-700">Corrected cumulative progress: <b>{reported ?? s.reportedProgress}%</b></label>
                  <input type="range" min={s.previousProgress + 1} max={100} value={reported ?? s.reportedProgress} onChange={(e) => setReported(+e.target.value)} className="w-full accent-volt-500" />
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink-700">{resubmit ? 'What did you correct?' : 'Remark (needed to return or reject)'}</label>
                <textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} className={inputCls} placeholder={resubmit ? 'e.g. Added wide-angle photo of DT plinth.' : 'e.g. Visited 30 Oct. 36 of 38 poles found erected.'} />
              </div>
              {actionError && <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{actionError}</div>}
              <div className="flex flex-wrap gap-2">
                {s.allowedActions.map((to) => {
                  const a = ACTION[to]
                  return <Button key={to} variant={a.variant} onClick={() => act(to)} disabled={!!busy || uploads.busy}>{busy === to ? <Loader2 size={16} className="animate-spin" /> : <a.icon size={16} />} {a.label}</Button>
                })}
              </div>
            </div>
          )}
        </div>

        <div>
          <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-400">Audit trail</div>
          <ol className="relative space-y-4 border-l-2 border-ink-100 pl-5">
            {s.trail.map((t, i) => (
              <li key={i} className="relative">
                <span className={clsx('absolute -left-[27px] top-0.5 h-3 w-3 rounded-full ring-4 ring-white', i === s.trail.length - 1 ? 'bg-volt-500' : 'bg-ink-300')} />
                <SubmissionBadge status={t.to as SubmissionStatus} />
                <div className="mt-1 text-xs text-ink-600"><span className="font-mono">{t.loginId}</span> · {t.by}</div>
                <div className="text-xs text-ink-400">{dateTime(t.at)}</div>
                {t.remark && <div className="mt-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">“{t.remark}”</div>}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </Card>
  )
}
