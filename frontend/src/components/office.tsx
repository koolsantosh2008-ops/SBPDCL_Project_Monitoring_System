import clsx from 'clsx'
import type { OfficeCircle, OfficeLevel } from '@/lib/types'
import { Field, inputCls } from './ui'

export interface OfficeValue { circleId?: number; divisionId?: number; subdivisionId?: number; sectionId?: number }

const ORDER: OfficeLevel[] = ['CIRCLE', 'DIVISION', 'SUBDIVISION', 'SECTION']

/** Cascading Circle → Division → Subdivision → Section selects, down to `depth`. */
export function OfficePicker({
  offices, depth, value, onChange, lockCircle, lockDivision, compact,
}: {
  offices: OfficeCircle[]
  depth: Exclude<OfficeLevel, 'HQ'>
  value: OfficeValue
  onChange: (v: OfficeValue) => void
  lockCircle?: number | null
  lockDivision?: number | null
  compact?: boolean
}) {
  const levels = ORDER.slice(0, ORDER.indexOf(depth) + 1)
  const circles = lockCircle ? offices.filter((c) => c.id === lockCircle) : offices
  const circle = offices.find((c) => c.id === value.circleId)
  const divisions = (circle?.divisions ?? []).filter((d) => !lockDivision || d.id === lockDivision)
  const division = circle?.divisions.find((d) => d.id === value.divisionId)
  const subdivision = division?.subdivisions.find((s) => s.id === value.subdivisionId)
  const cls = clsx(inputCls, compact && '!py-2')
  const wrap = (label: string, el: React.ReactNode) => (compact ? <div key={label}>{el}</div> : <Field key={label} label={label}>{el}</Field>)

  return (
    <>
      {levels.includes('CIRCLE') && wrap('Circle', (
        <select className={cls} value={value.circleId ?? ''} onChange={(e) => onChange({ circleId: +e.target.value || undefined })} disabled={!!lockCircle && circles.length === 1 && !!value.circleId}>
          <option value="">Circle…</option>
          {circles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      ))}
      {levels.includes('DIVISION') && wrap('Division', (
        <select className={cls} value={value.divisionId ?? ''} disabled={!circle || (!!lockDivision && !!value.divisionId)} onChange={(e) => onChange({ circleId: value.circleId, divisionId: +e.target.value || undefined })}>
          <option value="">{circle ? 'Division…' : '—'}</option>
          {divisions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      ))}
      {levels.includes('SUBDIVISION') && wrap('Subdivision', (
        <select className={cls} value={value.subdivisionId ?? ''} disabled={!division} onChange={(e) => onChange({ circleId: value.circleId, divisionId: value.divisionId, subdivisionId: +e.target.value || undefined })}>
          <option value="">{division ? 'Subdivision…' : '—'}</option>
          {division?.subdivisions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ))}
      {levels.includes('SECTION') && wrap('Section', (
        <select className={cls} value={value.sectionId ?? ''} disabled={!subdivision} onChange={(e) => onChange({ ...value, sectionId: +e.target.value || undefined })}>
          <option value="">{subdivision ? 'Section…' : '—'}</option>
          {subdivision?.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ))}
    </>
  )
}

/** Finds the full path of a section id in the tree. */
export function sectionPath(offices: OfficeCircle[], sectionId: number): OfficeValue | null {
  for (const c of offices) for (const d of c.divisions) for (const s of d.subdivisions) for (const x of s.sections) {
    if (x.id === sectionId) return { circleId: c.id, divisionId: d.id, subdivisionId: s.id, sectionId: x.id }
  }
  return null
}
