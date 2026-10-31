// Mirrors backend/src/services/milestones.ts → planMilestones, for form previews.
import type { MilestoneDraft, TemplateMilestone } from './types'

const DAY = 86400000
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

/** Places a template on a project's dates using each milestone's timeline share. */
export function planMilestones(template: Partial<TemplateMilestone>[], start: string, target: string): MilestoneDraft[] {
  const s = new Date(start).getTime()
  const e = new Date(target).getTime()
  const span = Math.max(DAY, e - s)
  const n = template.length
  return template.map((m, i) => {
    const a = m.startPct ?? Math.max(0, (i - 0.25) * (100 / n))
    const b = m.endPct ?? (i + 1) * (100 / n)
    return {
      name: m.name ?? '',
      weight: m.weight ?? 0,
      plannedStart: iso(s + (span * a) / 100),
      plannedEnd: iso(i === n - 1 && b >= 100 ? e : s + (span * b) / 100),
      criteria: m.criteria ?? null,
    }
  })
}

export const pointsTotal = (ms: { weight: number | string }[]) => Math.round(ms.reduce((a, m) => a + (Number(m.weight) || 0), 0) * 100) / 100
