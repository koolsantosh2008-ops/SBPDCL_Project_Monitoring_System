import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Loader2, LocateFixed, Lock, MapPin } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { Button, Card, ErrorState, Field, Loading, PageHeader, Progress, inputCls } from '@/components/ui'
import { UploadButtons, UploadGrid, getLocation, useUploads } from '@/components/uploader'

const STEPS = ['Site & milestone', 'Progress', 'Evidence', 'Review']

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, toR = Math.PI / 180
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export default function SubmitProgress() {
  const [params] = useSearchParams()
  const { data: list, error, reload } = useApi(() => api.projects({ pageSize: 500, sort: 'gap' }))
  const projects = useMemo(() => list?.items.filter((p) => p.status !== 'COMPLETED') ?? [], [list])

  const [step, setStep] = useState(0)
  const [projectId, setProjectId] = useState(params.get('project') ?? '')
  const [nonce, setNonce] = useState(0)
  const { data: project, loading: projLoading } = useApi(() => (projectId ? api.project(projectId) : Promise.resolve(undefined)), [projectId, nonce])
  const { data: openSubs } = useApi(() => (projectId ? api.submissions({ projectId, open: true, limit: 500 }) : Promise.resolve([])), [projectId, nonce])

  const [siteId, setSiteId] = useState('')
  const [milestoneId, setMilestoneId] = useState('')
  const site = project?.sites.find((s) => s.id === siteId)
  const milestone = project?.milestones.find((m) => m.id === milestoneId)
  const current = site && milestone ? site.progress[milestone.id] ?? 0 : 0
  const [progress, setProgress] = useState(0)
  const [remarks, setRemarks] = useState('')
  const [geo, setGeo] = useState<{ lat: number; lng: number; acc: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [certified, setCertified] = useState(false)
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [done, setDone] = useState<string | null>(null)

  const locate = async () => {
    setLocating(true)
    const g = await getLocation()
    if (g) setGeo(g)
    setLocating(false)
    return g
  }
  const uploads = useUploads(() => (project && site ? { projectId: project.id, siteId: site.id, milestoneId: milestone?.id, caption: `${site.name} · ${milestone?.name ?? ''}` } : null), async () => geo ?? (await locate()))

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0].id)
  }, [projects, projectId])

  const blocked = (sid: string, mid: string) => openSubs?.find((s) => s.siteId === sid && s.milestoneId === mid)
  const available = (sid: string) => project?.milestones.filter((m) => (project.sites.find((s) => s.id === sid)?.progress[m.id] ?? 0) < 100 && !blocked(sid, m.id)) ?? []

  // Default to the first site with something to report
  useEffect(() => {
    if (!project || !openSubs) return
    const s = project.sites.find((x) => available(x.id).length) ?? project.sites[0]
    pickSite(s?.id ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, openSubs])

  function pickSite(sid: string) {
    setSiteId(sid)
    const m = available(sid)[0]
    setMilestoneId(m?.id ?? '')
    setProgress(m ? Math.min(100, (project!.sites.find((s) => s.id === sid)!.progress[m.id] ?? 0) + 10) : 0)
    uploads.reset()
  }
  const pickMilestone = (mid: string) => {
    setMilestoneId(mid)
    setProgress(Math.min(100, (site?.progress[mid] ?? 0) + 10))
  }

  const dist = geo && site && site.lat != null && site.lng != null ? distanceM(geo, { lat: site.lat, lng: site.lng }) : null
  const geoOk = dist !== null && site ? dist <= site.geofenceM : false
  const canNext = [!!milestone, !!milestone && progress > current && remarks.trim().length >= 10, uploads.done.length > 0 && !uploads.busy, certified][step]

  const submit = async () => {
    if (!project || !site || !milestone) return
    setBusy(true)
    setSubmitError('')
    try {
      const r = await api.createSubmission({ projectId: project.id, siteId: site.id, milestoneId: milestone.id, reportedProgress: progress, remarks: remarks.trim(), mediaIds: uploads.done })
      setDone(r.ref)
    } catch (e) {
      setSubmitError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  if (error) return <ErrorState error={error} onRetry={reload} />
  if (!list) return <Loading />
  if (done) {
    return (
      <Card className="mx-auto max-w-lg animate-rise p-8 text-center">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-green-50 text-green-600"><CheckCircle2 size={34} /></div>
        <h2 className="mt-5 font-display text-2xl font-extrabold text-ink-900">Progress submitted</h2>
        <p className="mt-2 text-sm text-ink-500">Reference <b className="text-ink-800">{done}</b> for <b>{site?.name}</b> has gone to the engineer of <b>{site?.section}</b> section for review.</p>
        <div className="mt-6 flex justify-center gap-2">
          <Link to="/submissions"><Button variant="secondary">My submissions</Button></Link>
          <Button onClick={() => { setDone(null); setStep(0); uploads.reset(); setRemarks(''); setCertified(false); setNonce((n) => n + 1) }}>Submit another</Button>
        </div>
      </Card>
    )
  }
  if (projects.length === 0) return <Card className="mx-auto max-w-lg p-8 text-center text-sm text-ink-500">No active projects are assigned to you.</Card>

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader eyebrow="Field update" title="Submit progress" subtitle="Report work done at one site, with geo-tagged photos. The section's engineer reviews it." />

      <div className="mb-6 flex items-center gap-2">
        {STEPS.map((s, i) => (
          <div key={s} className="flex flex-1 items-center gap-2">
            <div className={clsx('grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold transition', i < step ? 'bg-green-500 text-white' : i === step ? 'bg-ink-900 text-white ring-4 ring-ink-900/10' : 'bg-ink-100 text-ink-400')}>
              {i < step ? <Check size={16} /> : i + 1}
            </div>
            <span className={clsx('hidden text-sm font-medium md:block', i === step ? 'text-ink-900' : 'text-ink-400')}>{s}</span>
            {i < STEPS.length - 1 && <div className={clsx('h-0.5 flex-1 rounded', i < step ? 'bg-green-500' : 'bg-ink-100')} />}
          </div>
        ))}
      </div>

      <Card className="animate-rise p-5 sm:p-7" key={step}>
        {step === 0 && (
          <div className="space-y-5">
            <Field label="Project">
              <select value={projectId} onChange={(e) => { setProjectId(e.target.value); setSiteId('') }} className={inputCls}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.scheme} ({p.code})</option>)}
              </select>
            </Field>
            {projLoading || !project ? <Loading /> : (
              <>
                <div>
                  <div className="mb-2 text-sm font-medium text-ink-700">Site / village</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {project.sites.map((s) => {
                      const n = available(s.id).length
                      return (
                        <button key={s.id} onClick={() => pickSite(s.id)} className={clsx('rounded-xl border p-3 text-left transition', siteId === s.id ? 'border-ink-900 bg-ink-50 ring-1 ring-ink-900' : 'border-ink-200 hover:border-ink-300', !n && 'opacity-60')}>
                          <div className="flex items-center justify-between gap-2"><span className="font-semibold text-ink-900">{s.name}</span><span className="text-sm font-bold tabular-nums text-ink-700">{s.physical}%</span></div>
                          <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-400"><MapPin size={11} /> {s.section} · {n ? `${n} milestone${n > 1 ? 's' : ''} open to report` : 'nothing to report'}</div>
                          <div className="mt-2"><Progress value={s.physical} size="sm" /></div>
                        </button>
                      )
                    })}
                  </div>
                </div>
                {site && (
                  <div>
                    <div className="mb-2 text-sm font-medium text-ink-700">Milestone at {site.name}</div>
                    <div className="grid gap-2">
                      {project.milestones.map((m) => {
                        const v = site.progress[m.id] ?? 0
                        const open = blocked(site.id, m.id)
                        return (
                          <button key={m.id} disabled={v >= 100 || !!open} onClick={() => pickMilestone(m.id)}
                            className={clsx('flex items-center justify-between gap-4 rounded-xl border p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-55', milestoneId === m.id ? 'border-ink-900 bg-ink-50 ring-1 ring-ink-900' : 'border-ink-200 hover:border-ink-300')}>
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-ink-900">{m.name}</div>
                              {open && <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-500"><Lock size={11} /> {open.ref} is {open.status === 'RETURNED' ? 'returned — correct it in My submissions' : 'awaiting review'}</div>}
                              <div className="mt-1.5"><Progress value={v} size="sm" /></div>
                            </div>
                            <span className="text-sm font-bold tabular-nums text-ink-700">{v >= 100 ? <CheckCircle2 size={18} className="text-green-600" /> : `${v}%`}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {step === 1 && milestone && site && (
          <div className="space-y-6">
            <div>
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-sm font-medium text-ink-700"><b>{milestone.name}</b> at <b>{site.name}</b> — cumulative %</div>
                  <div className="text-xs text-ink-400">Last approved: {current}%</div>
                </div>
                <div className="font-display text-4xl font-extrabold tabular-nums text-ink-900">{progress}%</div>
              </div>
              <input type="range" min={current} max={100} value={progress} onChange={(e) => setProgress(+e.target.value)} className="mt-4 w-full accent-volt-500" />
              <div className="mt-2 flex flex-wrap gap-2">
                {[5, 10, 25].map((d) => <button key={d} onClick={() => setProgress((v) => Math.min(100, v + d))} className="rounded-lg border border-ink-200 px-3 py-1 text-xs font-semibold text-ink-600 hover:bg-ink-50">+{d}%</button>)}
                <button onClick={() => setProgress(100)} className="rounded-lg border border-ink-200 px-3 py-1 text-xs font-semibold text-ink-600 hover:bg-ink-50">Mark complete</button>
              </div>
            </div>
            <Field label="Work done since last update" hint={`${remarks.trim().length}/10 characters minimum. Mention quantities (km, poles, connections) where possible.`}>
              <textarea rows={4} value={remarks} onChange={(e) => setRemarks(e.target.value)} className={inputCls} placeholder="e.g. 38 poles erected, stringing started on 2.1 km…" />
            </Field>
          </div>
        )}

        {step === 2 && site && (
          <div className="space-y-5">
            <div className={clsx('flex items-start gap-3 rounded-2xl border p-4', geo ? (geoOk ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50') : 'border-ink-100 bg-ink-50')}>
              <MapPin size={18} className={geo ? (geoOk ? 'text-green-600' : 'text-amber-600') : 'text-ink-400'} />
              <div className="flex-1 text-sm">
                {geo ? (
                  <>
                    <div className="font-semibold text-ink-900">{dist === null ? 'Location captured' : geoOk ? `You are at ${site.name}` : `You appear to be away from ${site.name}`}</div>
                    <div className="text-xs text-ink-500">±{Math.round(geo.acc)} m · {dist === null ? 'this site has no map location, so distance is not checked' : <>{dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`} from the site (allowed {site.geofenceM} m)</>}</div>
                  </>
                ) : <><div className="font-semibold text-ink-900">Capture your location</div><div className="text-xs text-ink-500">Photos are stamped with GPS. Photos taken away from the site are flagged for the engineer.</div></>}
              </div>
              <Button variant="secondary" onClick={locate} disabled={locating} className="py-1.5 text-xs">{locating ? <Loader2 size={14} className="animate-spin" /> : <LocateFixed size={14} />} {geo ? 'Refresh' : 'Locate'}</Button>
            </div>
            <UploadButtons onFiles={(f) => uploads.add(f)} accept="image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime" />
            <p className="text-xs text-ink-400">Up to 10 files · JPG, PNG, HEIC, MP4 · max 25 MB each. The same photo cannot be reused.</p>
            <UploadGrid files={uploads.files} onRemove={uploads.remove} />
          </div>
        )}

        {step === 3 && project && site && milestone && (
          <div className="space-y-4">
            <h3 className="font-display text-lg font-bold text-ink-900">Review before submitting</h3>
            <dl className="divide-y divide-ink-50 rounded-2xl border border-ink-100 text-sm">
              {[
                ['Project', `${project.name} (${project.code})`],
                ['Site', `${site.name} · ${site.section} section`],
                ['Milestone', milestone.name],
                ['Progress', `${current}% → ${progress}% (+${progress - current})`],
                ['Evidence', `${uploads.done.length} file(s)`],
                ['Location', geo ? (dist === null ? '✔ Captured' : geoOk ? '✔ At the site' : '⚠ Away from site — will be flagged') : '⚠ Not captured — will be flagged'],
              ].map(([k, v]) => <div key={k} className="flex justify-between gap-6 px-4 py-3"><dt className="text-ink-400">{k}</dt><dd className="text-right font-medium text-ink-800">{v}</dd></div>)}
              <div className="px-4 py-3"><dt className="text-ink-400">Remarks</dt><dd className="mt-1 text-ink-800">{remarks}</dd></div>
            </dl>
            <label className="flex items-start gap-2 text-sm text-ink-600">
              <input type="checkbox" checked={certified} onChange={(e) => setCertified(e.target.checked)} className="mt-0.5 h-4 w-4 accent-ink-900" />
              I certify that the information and evidence are true and were captured at this site.
            </label>
            {submitError && <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{submitError}</div>}
          </div>
        )}

        <div className="mt-8 flex items-center justify-between border-t border-ink-50 pt-5">
          <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={step === 0}><ChevronLeft size={16} /> Back</Button>
          {step < 3 ? (
            <Button onClick={() => setStep((s) => s + 1)} disabled={!canNext}>Continue <ChevronRight size={16} /></Button>
          ) : (
            <Button onClick={submit} disabled={busy || !certified} className="bg-volt-500 text-ink-950 hover:bg-volt-400">{busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Submit for review</Button>
          )}
        </div>
      </Card>
    </div>
  )
}
