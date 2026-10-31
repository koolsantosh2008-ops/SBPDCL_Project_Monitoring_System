// Milestone planning helpers shared by project creation, Excel import and the seed.
// (frontend/src/lib/milestones.ts mirrors planMilestones for the form preview.)

/** A template milestone. weight = points (all milestones total 100). */
export interface TemplateItem {
  name: string
  weight: number
  startPct?: number // when it normally starts, as % of the project timeline
  endPct?: number // when it normally ends
  criteria?: string | null // what counts as done
}
export interface PlannedMilestone { name: string; weight: number; start: string; end: string; criteria: string | null }

const DAY = 86400000
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

/**
 * Places a template on the project's own dates. Uses each milestone's
 * startPct/endPct; templates without them are split evenly with 25% overlap.
 */
export function planMilestones(template: TemplateItem[], start: Date | string, target: Date | string): PlannedMilestone[] {
  const s = new Date(start).getTime()
  const e = new Date(target).getTime()
  const span = Math.max(DAY, e - s)
  const n = template.length
  return template.map((m, i) => {
    const a = m.startPct ?? Math.max(0, (i - 0.25) * (100 / n))
    const b = m.endPct ?? (i + 1) * (100 / n)
    return {
      name: m.name,
      weight: m.weight,
      start: iso(s + (span * a) / 100),
      end: iso(i === n - 1 && b >= 100 ? e : s + (span * b) / 100),
      criteria: m.criteria ?? null,
    }
  })
}

/** Checks a template: names, points total 100, timeline shares within 0–100. Returns an error or null. */
export function validateTemplate(items: TemplateItem[]): string | null {
  if (!items.length) return 'Add at least one milestone'
  const names = new Set<string>()
  for (const m of items) {
    if (!m.name?.trim()) return 'Every milestone needs a name'
    const k = m.name.trim().toLowerCase()
    if (names.has(k)) return `"${m.name}" appears twice`
    names.add(k)
    if (!(m.weight > 0)) return `"${m.name}" needs points above 0`
    if (m.startPct == null || m.endPct == null) return `"${m.name}" needs a timeline start and end`
    if (m.startPct < 0 || m.endPct > 100 || m.endPct <= m.startPct) return `"${m.name}": timeline must be within 0–100% and end after it starts`
  }
  const total = items.reduce((a, m) => a + m.weight, 0)
  if (Math.abs(total - 100) > 0.01) return `Points must total 100 (currently ${total})`
  return null
}

/**
 * Converts an overall physical % into per-milestone progress, filling milestones
 * in order (a running project at 45% has its early milestones done first).
 */
export function distributeProgress(weights: number[], overall: number): number[] {
  let remaining = Math.max(0, Math.min(100, overall))
  return weights.map((w) => {
    const share = Math.min(w, remaining)
    remaining -= share
    return Math.round((share / w) * 10000) / 100
  })
}
