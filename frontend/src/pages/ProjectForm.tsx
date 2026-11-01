import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { CircleMarker, MapContainer, TileLayer, Tooltip as MapTip, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { ArrowLeft, Loader2, MapPin, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { TILES } from '@/lib/map'
import { planMilestones, pointsTotal } from '@/lib/milestones'
import { MilestonePlanEditor } from '@/components/milestones'
import type { MilestoneDraft } from '@/lib/types'
import { Button, Card, ErrorState, Field, Loading, PageHeader, inputCls } from '@/components/ui'
import { OfficePicker, type OfficeValue } from '@/components/office'

function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-5 flex items-start gap-3">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-900 text-sm font-bold text-white">{n}</div>
        <div>
          <h2 className="font-display text-lg font-bold text-ink-900">{title}</h2>
          {hint && <p className="text-sm text-ink-400">{hint}</p>}
        </div>
      </div>
      {children}
    </Card>
  )
}

function ClickToPlace({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)) })
  return null
}

const fyPrefix = (start: string) => {
  const d = new Date(start || Date.now())
  return String((d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1) % 100).padStart(2, '0')
}

interface SiteRow { key: string; name: string; office: OfficeValue; districtId: string; lat: string; lng: string; weight: string }
const newSite = (office: OfficeValue): SiteRow => ({ key: crypto.randomUUID(), name: '', office: { circleId: office.circleId, divisionId: office.divisionId }, districtId: '', lat: '', lng: '', weight: '1' })

export default function ProjectForm() {
  const user = useUser()
  const nav = useNavigate()
  const schemes = useApi(api.schemes)
  const categories = useApi(api.categories)
  const offices = useApi(api.offices)
  const districts = useApi(api.districts)
  const agencies = useApi(api.agencies)

  // An EEE is locked to their division, an ESE to their circle; HQ chooses freely.
  const lockCircle = user.circleId ?? offices.data?.find((c) => c.divisions.some((d) => d.id === user.divisionId))?.id ?? null
  const [exec, setExec] = useState<OfficeValue>({})
  useEffect(() => {
    if (lockCircle && !exec.circleId) setExec({ circleId: lockCircle, divisionId: user.divisionId ?? undefined })
  }, [lockCircle, exec.circleId, user.divisionId])

  const [f, setF] = useState({ name: '', description: '', schemeId: '', category: '', agencyId: '', loaNumber: '', loaDate: '', sanctionedCr: '', awardedCr: '', startDate: '', targetDate: '' })
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value })) })

  const [sites, setSites] = useState<SiteRow[]>([])
  const [activeSite, setActiveSite] = useState(0)
  useEffect(() => {
    if (exec.divisionId && sites.length === 0) setSites([newSite(exec)])
  }, [exec, sites.length])
  const editSite = (i: number, patch: Partial<SiteRow>) => setSites((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  const [milestones, setMilestones] = useState<MilestoneDraft[]>([])
  const [edited, setEdited] = useState(false)
  const [loaFile, setLoaFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const template = categories.data?.find((c) => c.name === f.category)?.milestones
  const scheme = schemes.data?.find((s) => String(s.id) === f.schemeId)

  useEffect(() => {
    if (!edited && template && f.startDate && f.targetDate && f.targetDate >= f.startDate) setMilestones(planMilestones(template, f.startDate, f.targetDate))
  }, [template, f.startDate, f.targetDate, edited])

  const total = pointsTotal(milestones)

  const problems = useMemo(() => {
    const p: string[] = []
    if (!f.name.trim()) p.push('Project name')
    if (!f.schemeId) p.push('Scheme')
    if (!f.category) p.push('Category')
    if (!exec.divisionId) p.push('Executing division')
    if (!f.agencyId) p.push('Agency')
    if (f.loaNumber.trim().length < 3 || !f.loaDate) p.push('LOA number & date')
    if (!(+f.sanctionedCr > 0)) p.push('Sanctioned cost')
    if (!(+f.awardedCr > 0)) p.push('Awarded value')
    if (!f.startDate || !f.targetDate) p.push('Start & target dates')
    else if (f.targetDate < f.startDate) p.push('Target date must be after start date')
    sites.forEach((s, i) => {
      if (!s.name.trim() || !s.office.sectionId || !s.districtId) p.push(`Site ${i + 1} details`)
      else if (!!s.lat.trim() !== !!s.lng.trim()) p.push(`Site ${i + 1}: enter both latitude and longitude, or neither`)
      else if (s.lat.trim() && (isNaN(+s.lat) || isNaN(+s.lng))) p.push(`Site ${i + 1}: latitude / longitude must be numbers`)
    })
    if (!sites.length) p.push('At least one site')
    if (milestones.length === 0) p.push('Milestones')
    else if (Math.abs(total - 100) > 0.01) p.push(`Milestone points total ${total}, must be 100`)
    else if (milestones.some((m) => !m.name.trim() || !(Number(m.weight) > 0))) p.push('Every milestone needs a name and points')
    return p
  }, [f, exec, sites, milestones, total])

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await api.createProject({
        name: f.name.trim(), description: f.description.trim() || null, category: f.category, schemeId: +f.schemeId, divisionId: exec.divisionId!,
        agencyId: f.agencyId, loaNumber: f.loaNumber.trim(), loaDate: f.loaDate, sanctionedCr: +f.sanctionedCr, awardedCr: +f.awardedCr,
        startDate: f.startDate, targetDate: f.targetDate,
        sites: sites.map((s) => ({ name: s.name.trim(), sectionId: s.office.sectionId!, districtId: +s.districtId, lat: s.lat.trim() ? +s.lat : null, lng: s.lng.trim() ? +s.lng : null, weight: +s.weight || 1 })),
        milestones: milestones.map((m) => ({ ...m, weight: Number(m.weight) })),
      })
      // Attach the LOA copy to the new project (non-blocking: it can be re-uploaded from Edit).
      if (loaFile) await api.uploadMedia(loaFile, { projectId: r.id, purpose: 'LOA', caption: `LOA ${f.loaNumber.trim()}` }).catch(() => {})
      nav(`/projects/${r.id}`, { replace: true })
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }

  const err = schemes.error ?? categories.error ?? offices.error ?? agencies.error ?? districts.error
  if (err) return <ErrorState error={err} />
  if (!schemes.data || !categories.data || !offices.data || !agencies.data || !districts.data) return <Loading />
  const placed = sites.filter((s) => s.lat && s.lng)
  const mapCenter: [number, number] = placed.length ? [+placed[0].lat, +placed[0].lng] : [25.1, 85.3]

  return (
    <div className="mx-auto max-w-5xl pb-28">
      <Link to="/projects" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-500 hover:text-ink-900"><ArrowLeft size={16} /> Projects</Link>
      <PageHeader eyebrow="IT Cell · project registration" title="Register a project from its LOA" subtitle="One project = one Letter of Award to one agency, with one budget. It can cover several villages / sites." />

      <div className="space-y-5">
        <Section n={1} title="What is being built" hint="Scheme decides the project code; category decides the standard milestones.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Scheme *" hint={scheme ? `Code will be ${scheme.projectPrefix}-${fyPrefix(f.startDate)}-###` : undefined}>
              <select {...bind('schemeId')} className={inputCls}>
                <option value="">Select scheme…</option>
                {schemes.data.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.shortName} — {s.name}</option>)}
              </select>
            </Field>
            <Field label="Category *">
              <select value={f.category} onChange={(e) => { setF({ ...f, category: e.target.value }); setEdited(false) }} className={inputCls}>
                <option value="">Select category…</option>
                {categories.data.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </Field>
            <div className="sm:col-span-2"><Field label="Project name *"><input {...bind('name')} className={inputCls} placeholder="e.g. Agricultural connections – Sherghati block" /></Field></div>
            <div className="sm:col-span-2"><Field label="Description"><textarea {...bind('description')} rows={2} className={inputCls} placeholder="Scope in one or two lines (optional)" /></Field></div>
          </div>
        </Section>

        <Section n={2} title="Letter of Award & budget" hint="Register the project exactly as per the LOA received from the agency award.">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid grid-cols-2 gap-4 sm:col-span-2">
              <OfficePicker offices={offices.data} depth="DIVISION" value={exec} onChange={(v) => { setExec(v); setSites([]) }} lockCircle={lockCircle} lockDivision={user.divisionId} />
            </div>
            <Field label="Executing agency *" hint="Not listed? Register it first on the Agencies page.">
              <select {...bind('agencyId')} className={inputCls}>
                <option value="">Select agency…</option>
                {agencies.data.filter((a) => a.isActive).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="LOA number *"><input {...bind('loaNumber')} className={inputCls} placeholder="SBPDCL/LOA/…" /></Field>
              <Field label="LOA date *"><input type="date" {...bind('loaDate')} className={inputCls} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Sanctioned cost (₹ Cr) *"><input {...bind('sanctionedCr')} inputMode="decimal" className={inputCls} placeholder="4.25" /></Field>
              <Field label="Awarded value (₹ Cr) *" hint="LOA contract value"><input {...bind('awardedCr')} inputMode="decimal" className={inputCls} placeholder="3.98" /></Field>
            </div>
            <Field label="LOA copy (PDF / image)" hint={loaFile ? `${loaFile.name} · ${(loaFile.size / 1048576).toFixed(1)} MB` : 'Recommended — stored with the project for audit'}>
              <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setLoaFile(e.target.files?.[0] ?? null)} className="block w-full text-sm text-ink-600 file:mr-3 file:rounded-lg file:border-0 file:bg-ink-900 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white" />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Start date *"><input type="date" {...bind('startDate')} className={inputCls} /></Field>
              <Field label="Target date *"><input type="date" {...bind('targetDate')} className={inputCls} /></Field>
            </div>
          </div>
        </Section>

        <Section n={3} title="Sites / villages" hint="Where the agency will work. Select a row, then click the map to place it (location is optional). Each site is reviewed by the JEE/AEE of its section.">
          {!exec.divisionId ? <div className="rounded-xl bg-ink-50 px-4 py-6 text-center text-sm text-ink-500">Choose the executing division first.</div> : (
            <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
              <div className="space-y-3">
                {sites.map((s, i) => (
                  <div key={s.key} onClick={() => setActiveSite(i)} className={clsx('rounded-2xl border p-3 transition', activeSite === i ? 'border-volt-400 bg-volt-50/40 ring-1 ring-volt-400' : 'border-ink-100')}>
                    <div className="mb-2 flex items-center gap-2">
                      <span className="grid h-6 w-6 place-items-center rounded-full bg-ink-900 text-xs font-bold text-white">{i + 1}</span>
                      <input value={s.name} onChange={(e) => editSite(i, { name: e.target.value })} placeholder="Village / location" className={clsx(inputCls, '!py-2 flex-1')} />
                      <input value={s.weight} onChange={(e) => editSite(i, { weight: e.target.value })} title="Site share (relative size)" className={clsx(inputCls, '!w-16 !py-2 text-center')} />
                      {sites.length > 1 && <button onClick={(e) => { e.stopPropagation(); setSites((x) => x.filter((_, j) => j !== i)); setActiveSite(0) }} className="rounded-lg p-2 text-ink-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove site"><Trash2 size={15} /></button>}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <OfficePicker compact offices={offices.data!} depth="SECTION" value={s.office} onChange={(v) => editSite(i, { office: v })} lockCircle={exec.circleId} />
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      <select value={s.districtId} onChange={(e) => editSite(i, { districtId: e.target.value })} className={clsx(inputCls, '!py-2')}>
                        <option value="">District…</option>
                        {districts.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                      <input value={s.lat} onChange={(e) => editSite(i, { lat: e.target.value })} placeholder="Latitude (optional)" className={clsx(inputCls, '!py-2')} />
                      <input value={s.lng} onChange={(e) => editSite(i, { lng: e.target.value })} placeholder="Longitude (optional)" className={clsx(inputCls, '!py-2')} />
                    </div>
                  </div>
                ))}
                <Button variant="secondary" className="!py-2 text-xs" onClick={() => { setSites((x) => [...x, newSite(exec)]); setActiveSite(sites.length) }}><Plus size={14} /> Add another site</Button>
              </div>
              <div className="h-[380px] overflow-hidden rounded-2xl ring-1 ring-ink-100 lg:sticky lg:top-20">
                <MapContainer center={mapCenter} zoom={placed.length ? 10 : 7} className="h-full w-full">
                  <TileLayer {...TILES} />
                  <ClickToPlace onPick={(lat, lng) => sites[activeSite] && editSite(activeSite, { lat: String(lat), lng: String(lng) })} />
                  {sites.map((s, i) => s.lat && s.lng ? (
                    <CircleMarker key={s.key} center={[+s.lat, +s.lng]} radius={activeSite === i ? 10 : 7} pathOptions={{ color: '#fff', weight: 3, fillColor: activeSite === i ? '#f59e0b' : '#2a78d6', fillOpacity: 1 }}>
                      <MapTip permanent direction="top" offset={[0, -8]}>{s.name || `Site ${i + 1}`}</MapTip>
                    </CircleMarker>
                  ) : null)}
                </MapContainer>
              </div>
            </div>
          )}
        </Section>

        <Section n={4} title="Milestones & points" hint="The work is split into milestones sharing 100 points. Physical progress = Σ points × approved %. Pre-filled from the category template and placed on your dates; the same plan applies at every site.">
          {milestones.length === 0 ? (
            <div className="rounded-xl bg-ink-50 px-4 py-6 text-center text-sm text-ink-500">Choose a category and start/target dates to generate milestones.</div>
          ) : (
            <>
              <MilestonePlanEditor rows={milestones} onChange={(r) => { setEdited(true); setMilestones(r) }} start={f.startDate} target={f.targetDate} />
              {edited && <Button variant="ghost" className="mt-2 !py-2 text-xs" onClick={() => setEdited(false)}><RotateCcw size={14} /> Reset to template</Button>}
            </>
          )}
        </Section>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-ink-100 bg-white/90 backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1 text-sm">
            {error ? <span className="font-medium text-red-700">{error}</span> : problems.length ? <span className="text-ink-500">Still needed: {problems.join(' · ')}</span> : <span className="flex items-center gap-1.5 font-medium text-green-700"><MapPin size={14} /> Ready to save</span>}
          </div>
          <Link to="/projects"><Button variant="secondary">Cancel</Button></Link>
          <Button onClick={save} disabled={busy || problems.length > 0}>{busy && <Loader2 size={16} className="animate-spin" />} Create project</Button>
        </div>
      </div>
    </div>
  )
}
