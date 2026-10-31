import clsx from 'clsx'
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from 'lucide-react'
import type { MilestoneDraft } from '@/lib/types'
import { pointsTotal } from '@/lib/milestones'
import { date } from '@/lib/format'
import { Button, inputCls } from './ui'

export type PlanRow = MilestoneDraft & { locked?: boolean } // locked = has progress history, cannot be removed

/** Editable milestone plan for one project: points, planned dates, completion criteria. */
export function MilestonePlanEditor({ rows, onChange, start, target }: { rows: PlanRow[]; onChange: (rows: PlanRow[]) => void; start: string; target: string }) {
  const total = pointsTotal(rows)
  const set = (i: number, patch: Partial<PlanRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const move = (i: number, d: -1 | 1) => {
    const next = [...rows]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    onChange(next)
  }
  return (
    <div>
      <div className="space-y-2">
        {rows.map((m, i) => (
          <div key={m.id ?? `new-${i}`} className="rounded-xl border border-ink-100 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink-100 text-xs font-bold text-ink-600">{i + 1}</span>
              <input value={m.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Milestone name" className={clsx(inputCls, '!py-2 min-w-[180px] flex-1')} />
              <div className="flex items-center gap-1">
                <input value={m.weight} onChange={(e) => set(i, { weight: e.target.value.replace(/[^\d.]/g, '') as unknown as number })} inputMode="decimal" className={clsx(inputCls, '!w-16 !py-2 text-center font-semibold')} />
                <span className="text-xs text-ink-400">pts</span>
              </div>
              <input type="date" value={m.plannedStart} min={start} max={target} onChange={(e) => set(i, { plannedStart: e.target.value })} className={clsx(inputCls, '!w-40 !py-2')} />
              <span className="text-ink-300">→</span>
              <input type="date" value={m.plannedEnd} min={start} max={target} onChange={(e) => set(i, { plannedEnd: e.target.value })} className={clsx(inputCls, '!w-40 !py-2')} />
              <div className="flex">
                <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 disabled:opacity-30" aria-label="Move up"><ArrowUp size={14} /></button>
                <button type="button" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 disabled:opacity-30" aria-label="Move down"><ArrowDown size={14} /></button>
                {m.locked ? (
                  <span className="p-1.5 text-ink-300" title="Has progress updates — cannot be removed"><Lock size={14} /></span>
                ) : (
                  <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="rounded-lg p-1.5 text-ink-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove"><Trash2 size={14} /></button>
                )}
              </div>
            </div>
            <input value={m.criteria ?? ''} onChange={(e) => set(i, { criteria: e.target.value })} placeholder="Counts as done when… (e.g. poles erected ÷ poles in BOQ)" className={clsx(inputCls, '!mt-2 !py-1.5 text-xs')} />
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" className="!py-2 text-xs" onClick={() => onChange([...rows, { name: '', weight: 0, plannedStart: start, plannedEnd: target, criteria: '' }])}><Plus size={14} /> Add milestone</Button>
        <span className={clsx('ml-auto rounded-full px-3 py-1 text-xs font-bold', Math.abs(total - 100) < 0.01 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>
          {total} / 100 points{Math.abs(total - 100) >= 0.01 && ` — ${total < 100 ? `add ${+(100 - total).toFixed(2)}` : `remove ${+(total - 100).toFixed(2)}`}`}
        </span>
      </div>
      {start && target && rows.length > 0 && <PlanTimeline rows={rows} start={start} target={target} />}
    </div>
  )
}

/** Gantt-style preview of planned windows across the project timeline. */
export function PlanTimeline({ rows, start, target, progress }: { rows: MilestoneDraft[]; start: string; target: string; progress?: number[] }) {
  const s = new Date(start).getTime()
  const span = Math.max(1, new Date(target).getTime() - s)
  const pos = (d: string) => Math.max(0, Math.min(100, ((new Date(d).getTime() - s) / span) * 100))
  const today = pos(new Date().toISOString().slice(0, 10))
  return (
    <div className="mt-4 rounded-xl bg-ink-50/70 p-3">
      <div className="mb-2 flex justify-between text-[11px] text-ink-400"><span>{date(start)}</span><span>Planned timeline</span><span>{date(target)}</span></div>
      <div className="relative space-y-1.5">
        {today > 0 && today < 100 && <div className="absolute inset-y-0 z-10 w-px bg-red-400" style={{ left: `${today}%` }} title="Today" />}
        {rows.map((m, i) => (
          <div key={i} className="relative h-5 rounded bg-white">
            <div className="absolute inset-y-0 overflow-hidden rounded bg-grid-500/25" style={{ left: `${pos(m.plannedStart)}%`, width: `${Math.max(1, pos(m.plannedEnd) - pos(m.plannedStart))}%` }}>
              {progress && <div className="h-full bg-grid-500" style={{ width: `${progress[i] ?? 0}%` }} />}
            </div>
            <span className="absolute left-1.5 top-0.5 z-10 truncate text-[10px] font-medium text-ink-700" style={{ maxWidth: '95%' }}>{m.name || `Milestone ${i + 1}`} · {m.weight} pts</span>
          </div>
        ))}
      </div>
    </div>
  )
}
