import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ArrowDown, ArrowUp, Info, ListChecks, Loader2, Plus, Save, Trash2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useUser } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { planMilestones, pointsTotal } from '@/lib/milestones'
import type { Category, TemplateMilestone } from '@/lib/types'
import { date } from '@/lib/format'
import { Button, Card, ErrorState, Field, Loading, PageHeader, inputCls } from '@/components/ui'
import { PlanTimeline } from '@/components/milestones'

type Draft = { id?: number; name: string; description: string; isActive: boolean; milestones: TemplateMilestone[] }
const blank = (): Draft => ({ name: '', description: '', isActive: true, milestones: [{ name: '', weight: 100, startPct: 0, endPct: 100, criteria: '' }] })
const toDraft = (c: Category): Draft => ({ id: c.id, name: c.name, description: c.description ?? '', isActive: c.isActive, milestones: c.milestones.map((m) => ({ ...m, criteria: m.criteria ?? '' })) })

// Sample project used for the preview: today → one year
const SAMPLE_START = new Date().toISOString().slice(0, 10)
const SAMPLE_END = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10)

export default function Templates() {
  const user = useUser()
  const canEdit = user.role === 'ADMIN' || (user.role === 'OFFICER' && !user.circleId && !user.divisionId)
  const { data, error, loading, reload } = useApi(() => api.categories(true))
  const [selId, setSelId] = useState<number | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const selected = data?.find((c) => c.id === selId)
  useEffect(() => {
    if (!data) return
    if (selId === null && data[0]) setSelId(data[0].id)
  }, [data, selId])
  useEffect(() => {
    setMsg(null)
    if (selId === 'new') setDraft(blank())
    else if (selected) setDraft(toDraft(selected))
  }, [selId, selected])

  const total = draft ? pointsTotal(draft.milestones) : 0
  const problem = useMemo(() => {
    if (!draft) return null
    if (draft.name.trim().length < 3) return 'Give the template a name'
    for (const m of draft.milestones) {
      if (!m.name.trim()) return 'Every milestone needs a name'
      if (!(Number(m.weight) > 0)) return `“${m.name}” needs points`
      if (!(Number(m.endPct) > Number(m.startPct)) || Number(m.startPct) < 0 || Number(m.endPct) > 100) return `“${m.name}”: timeline must be 0–100% and end after it starts`
    }
    if (Math.abs(total - 100) > 0.01) return `Points total ${total} — must be exactly 100`
    return null
  }, [draft, total])

  const setM = (i: number, patch: Partial<TemplateMilestone>) => setDraft((d) => d && { ...d, milestones: d.milestones.map((m, j) => (j === i ? { ...m, ...patch } : m)) })
  const move = (i: number, dir: -1 | 1) => setDraft((d) => {
    if (!d) return d
    const ms = [...d.milestones]
    ;[ms[i], ms[i + dir]] = [ms[i + dir], ms[i]]
    return { ...d, milestones: ms }
  })

  const save = async () => {
    if (!draft) return
    setBusy(true)
    setMsg(null)
    const body = {
      name: draft.name.trim(), description: draft.description.trim() || null, isActive: draft.isActive,
      milestones: draft.milestones.map((m) => ({ name: m.name.trim(), weight: Number(m.weight), startPct: Number(m.startPct), endPct: Number(m.endPct), criteria: m.criteria?.trim() || null })),
    }
    try {
      if (draft.id) await api.updateCategory(draft.id, body)
      else setSelId((await api.createCategory(body)).id)
      setMsg({ ok: true, text: 'Saved. New projects of this type will use this plan.' })
      reload()
    } catch (e) {
      setMsg({ ok: false, text: (e as ApiError).message })
    } finally {
      setBusy(false)
    }
  }

  if (error) return <ErrorState error={error} onRetry={reload} />
  if (loading || !data) return <Loading />
  const preview = draft ? planMilestones(draft.milestones.map((m) => ({ ...m, weight: Number(m.weight), startPct: Number(m.startPct), endPct: Number(m.endPct) })), SAMPLE_START, SAMPLE_END) : []

  return (
    <div>
      <PageHeader
        eyebrow="Planning standards"
        title="Milestone templates"
        subtitle="One standard plan per type of work: its milestones, their points (total 100), when each normally happens, and what counts as done. Officers start every new project from these."
        actions={canEdit && <Button onClick={() => setSelId('new')}><Plus size={16} /> New template</Button>}
      />

      <Card className="mb-6 flex items-start gap-3 p-4 text-sm text-ink-600">
        <Info size={18} className="mt-0.5 shrink-0 text-grid-600" />
        <div>
          <b>Who sets what:</b> HQ (GM Projects) / IT Cell maintain these templates. When an officer (EEE/ESE) creates a project, the template is copied into the project and placed on its dates; the officer can adjust it then, or later through <i>Revise plan</i> with a recorded reason. Editing a template here never changes existing projects.
          {!canEdit && <span className="text-ink-400"> You can view templates; only IT Cell or HQ can change them.</span>}
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
        <Card className="overflow-hidden">
          <ul className="divide-y divide-ink-50">
            {data.map((c) => (
              <li key={c.id}>
                <button onClick={() => setSelId(c.id)} className={clsx('w-full p-4 text-left transition', selId === c.id ? 'bg-volt-50/70 shadow-[inset_3px_0_0_#f59e0b]' : 'hover:bg-ink-50', !c.isActive && 'opacity-50')}>
                  <div className="flex items-center justify-between gap-2"><span className="font-semibold text-ink-900">{c.name}</span>{!c.isActive && <span className="rounded bg-ink-100 px-1.5 text-[11px] text-ink-500">Inactive</span>}</div>
                  <div className="mt-0.5 text-xs text-ink-400">{c.milestones.length} milestones · used by {c.projectCount} project{c.projectCount !== 1 && 's'}</div>
                  <div className="mt-2 flex h-1.5 overflow-hidden rounded-full">
                    {c.milestones.map((m, i) => <div key={i} style={{ width: `${m.weight}%`, background: ['#2a78d6', '#1baf7a', '#6250d6', '#eb6834', '#eda100', '#e87ba4'][i % 6] }} title={`${m.name}: ${m.weight} pts`} />)}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        {draft && (
          <Card className="p-5 sm:p-6">
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <Field label="Type of work"><input value={draft.name} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputCls} placeholder="e.g. Agricultural Connections" /></Field>
              <label className="flex items-end gap-2 pb-3 text-sm text-ink-700"><input type="checkbox" disabled={!canEdit} checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} className="h-4 w-4 accent-ink-900" /> Available for new projects</label>
            </div>
            <div className="mt-3"><Field label="Description"><input value={draft.description} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className={inputCls} /></Field></div>
            {selected && <p className="mt-2 text-xs text-ink-400">Last changed by {selected.updatedBy} on {date(selected.updatedAt)}. Used by {selected.projectCount} existing project(s) — they keep their own plans.</p>}

            <div className="mt-6 flex items-center gap-2"><ListChecks size={16} className="text-ink-400" /><h3 className="font-display text-[15px] font-bold text-ink-900">Milestones</h3></div>
            <div className="mt-3 hidden grid-cols-[28px_1fr_80px_150px_76px] gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-ink-400 md:grid">
              <span>#</span><span>Milestone · counts as done when…</span><span className="text-center">Points</span><span className="text-center">Timeline % (from–to)</span><span />
            </div>
            <div className="mt-1 space-y-2">
              {draft.milestones.map((m, i) => (
                <div key={i} className="grid grid-cols-1 gap-2 rounded-xl border border-ink-100 p-2.5 md:grid-cols-[28px_1fr_80px_150px_76px] md:items-start">
                  <span className="hidden h-9 place-items-center text-sm font-bold text-ink-400 md:grid">{i + 1}</span>
                  <div className="space-y-1.5">
                    <input value={m.name} disabled={!canEdit} onChange={(e) => setM(i, { name: e.target.value })} placeholder="Milestone name" className={clsx(inputCls, '!py-2')} />
                    <input value={m.criteria ?? ''} disabled={!canEdit} onChange={(e) => setM(i, { criteria: e.target.value })} placeholder="Counts as done when… (e.g. poles erected ÷ poles in BOQ)" className={clsx(inputCls, '!py-1.5 text-xs')} />
                  </div>
                  <input value={m.weight} disabled={!canEdit} onChange={(e) => setM(i, { weight: e.target.value.replace(/[^\d.]/g, '') as unknown as number })} inputMode="decimal" className={clsx(inputCls, '!py-2 text-center font-semibold')} />
                  <div className="flex items-center gap-1">
                    <input value={m.startPct} disabled={!canEdit} onChange={(e) => setM(i, { startPct: e.target.value.replace(/[^\d.]/g, '') as unknown as number })} inputMode="decimal" className={clsx(inputCls, '!px-2 !py-2 text-center')} />
                    <span className="text-ink-300">–</span>
                    <input value={m.endPct} disabled={!canEdit} onChange={(e) => setM(i, { endPct: e.target.value.replace(/[^\d.]/g, '') as unknown as number })} inputMode="decimal" className={clsx(inputCls, '!px-2 !py-2 text-center')} />
                  </div>
                  {canEdit && (
                    <div className="flex items-center">
                      <button disabled={i === 0} onClick={() => move(i, -1)} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 disabled:opacity-30" aria-label="Move up"><ArrowUp size={14} /></button>
                      <button disabled={i === draft.milestones.length - 1} onClick={() => move(i, 1)} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 disabled:opacity-30" aria-label="Move down"><ArrowDown size={14} /></button>
                      <button disabled={draft.milestones.length === 1} onClick={() => setDraft({ ...draft, milestones: draft.milestones.filter((_, j) => j !== i) })} className="rounded-lg p-1.5 text-ink-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30" aria-label="Remove"><Trash2 size={14} /></button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {canEdit && <Button variant="secondary" className="!py-2 text-xs" onClick={() => setDraft({ ...draft, milestones: [...draft.milestones, { name: '', weight: 0, startPct: 80, endPct: 100, criteria: '' }] })}><Plus size={14} /> Add milestone</Button>}
              <span className={clsx('ml-auto rounded-full px-3 py-1 text-xs font-bold', Math.abs(total - 100) < 0.01 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>{total} / 100 points</span>
            </div>

            <div className="mt-5">
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-400">Preview on a sample 12-month project</div>
              <PlanTimeline rows={preview} start={SAMPLE_START} target={SAMPLE_END} />
            </div>

            {canEdit && (
              <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-ink-50 pt-5">
                <div className="min-w-0 flex-1 text-sm">
                  {msg ? <span className={msg.ok ? 'font-medium text-green-700' : 'font-medium text-red-700'}>{msg.text}</span> : problem ? <span className="text-ink-500">{problem}</span> : <span className="text-ink-500">Ready to save.</span>}
                </div>
                <Button onClick={save} disabled={busy || !!problem}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} {draft.id ? 'Save template' : 'Create template'}</Button>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  )
}
