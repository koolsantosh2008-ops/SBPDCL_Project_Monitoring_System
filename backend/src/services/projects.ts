import type { FastifyRequest } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { type Db, one, q } from '../db.js'
import { badRequest, conflict, forbidden } from '../lib/errors.js'
import { audit } from './audit.js'
import { distributeProgress } from './milestones.js'
import { todayIST } from '../lib/dates.js'

// Indian financial year starting April: Oct 2026 → FY 2026-27 → "26"
const fyOf = (d: Date) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1) % 100

export async function nextProjectCode(db: Db, schemeId: number, on: Date) {
  const fy = fyOf(on)
  const r = await one<{ prefix: string; seq: number }>(
    `WITH c AS (
       INSERT INTO project_code_counters (scheme_id, fy, last_seq) VALUES ($1, $2, 1)
       ON CONFLICT (scheme_id, fy) DO UPDATE SET last_seq = project_code_counters.last_seq + 1
       RETURNING last_seq)
     SELECT s.project_prefix AS prefix, c.last_seq AS seq FROM c, schemes s WHERE s.id = $1`,
    [schemeId, fy],
    db,
  )
  if (!r) throw badRequest('Unknown scheme')
  return `${r.prefix}-${String(fy).padStart(2, '0')}-${String(r.seq).padStart(3, '0')}`
}

export const MilestoneInput = z.object({
  name: z.string().trim().min(2).max(120),
  weight: z.number().positive().max(100),
  plannedStart: z.string().date(),
  plannedEnd: z.string().date(),
  criteria: z.string().trim().max(300).optional().nullable(),
})

export const bothCoords = (s: { lat: number | null; lng: number | null }) => (s.lat === null) === (s.lng === null)
export const BOTH_COORDS_MSG = { message: 'Enter both latitude and longitude, or neither', path: ['lat'] }

export const SiteFields = z.object({
  name: z.string().trim().min(2).max(120),
  sectionId: z.number().int(),
  districtId: z.number().int(),
  // Map location is optional, but latitude and longitude go together.
  lat: z.number().min(5).max(40, 'Latitude looks wrong for Bihar').nullish().transform((v) => v ?? null),
  lng: z.number().min(65).max(100, 'Longitude looks wrong for Bihar').nullish().transform((v) => v ?? null),
  geofenceM: z.number().int().min(50).max(5000).default(250),
  weight: z.number().positive().max(10000).default(1),
  // Running works brought in from Excel: approved physical % at this site as on import.
  openingProgress: z.number().min(0).max(100).default(0),
})
export const SiteInput = SiteFields.refine(bothCoords, BOTH_COORDS_MSG)

export const ProjectInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9/_-]{2,40}$/, 'Project code may contain letters, digits, - / _').optional().nullable(),
  name: z.string().trim().min(3).max(200),
  category: z.string().trim().min(2),
  description: z.string().trim().max(2000).optional().nullable(),
  schemeId: z.number().int(),
  divisionId: z.number().int(),
  agencyId: z.string().uuid(),
  loaNumber: z.string().trim().min(3, 'LOA number is required').max(80),
  loaDate: z.string().date('LOA date is required'),
  sanctionedCr: z.number().positive().max(100000),
  awardedCr: z.number().positive().max(100000),
  startDate: z.string().date(),
  targetDate: z.string().date(),
  sites: z.array(SiteInput).min(1, 'Add at least one site').max(200),
  milestones: z.array(MilestoneInput).min(1).max(20),
  // Import only: money already paid to the agency before onboarding (₹ crore).
  openingPaidCr: z.number().min(0).default(0),
})
export type ProjectInput = z.infer<typeof ProjectInput>

/**
 * Validates references and business rules, then creates the project, sites,
 * milestone plan and progress rows, plus opening balances for running works.
 * Must run inside a transaction.
 */
export async function createProject(c: pg.PoolClient, req: FastifyRequest, b: ProjectInput, source: 'FORM' | 'IMPORT' = 'FORM') {
  const total = b.milestones.reduce((s, m) => s + m.weight, 0)
  if (Math.abs(total - 100) > 0.01) throw badRequest(`Milestone weights must add up to 100 (currently ${total})`)
  if (b.targetDate < b.startDate) throw badRequest('Target date is before start date')
  if (b.loaDate > todayIST()) throw badRequest('LOA date cannot be in the future')
  if (await one(`SELECT 1 FROM projects WHERE lower(loa_number) = lower($1)`, [b.loaNumber], c)) throw conflict(`A project with LOA ${b.loaNumber} is already registered`)
  if (b.awardedCr > b.sanctionedCr * 1.25) throw badRequest('Awarded value is more than 25% above the sanctioned cost — please check')
  if (b.openingPaidCr > b.awardedCr) throw badRequest('Amount already paid exceeds the awarded value')
  for (const m of b.milestones) if (m.plannedEnd < m.plannedStart) throw badRequest(`Milestone "${m.name}" ends before it starts`)
  const names = new Set<string>()
  for (const s of b.sites) {
    const k = s.name.toLowerCase()
    if (names.has(k)) throw badRequest(`Site "${s.name}" is listed twice`)
    names.add(k)
  }

  const ref = await one<{ circleId: number; scheme: boolean; agency: boolean; category: boolean }>(
    `SELECT d.circle_id AS "circleId",
            EXISTS (SELECT 1 FROM schemes WHERE id = $2 AND is_active) AS scheme,
            EXISTS (SELECT 1 FROM agencies WHERE id = $3 AND is_active) AS agency,
            EXISTS (SELECT 1 FROM project_categories WHERE name = $4 AND is_active) AS category
     FROM divisions d WHERE d.id = $1`,
    [b.divisionId, b.schemeId, b.agencyId, b.category],
    c,
  )
  if (!ref) throw badRequest('Unknown executing division')
  if (!ref.scheme) throw badRequest('Scheme not found or closed')
  if (!ref.agency) throw badRequest('Agency not found or inactive')
  if (!ref.category) throw badRequest(`Unknown category "${b.category}"`)
  const u = req.user
  if ((u.divisionId && u.divisionId !== b.divisionId) || (u.circleId && u.circleId !== ref.circleId)) {
    throw forbidden('You can only create projects executed by your own division/circle')
  }
  const siteRefs = await q<{ id: number; circleId: number }>(
    `SELECT section_id AS id, circle_id AS "circleId" FROM section_tree WHERE section_id = ANY($1::int[])`, [b.sites.map((s) => s.sectionId)], c)
  const districts = await q<{ id: number }>(`SELECT id FROM districts WHERE id = ANY($1::smallint[])`, [b.sites.map((s) => s.districtId)], c)
  for (const s of b.sites) {
    const sec = siteRefs.find((x) => x.id === s.sectionId)
    if (!sec) throw badRequest(`Site "${s.name}": unknown section`)
    if (sec.circleId !== ref.circleId) throw badRequest(`Site "${s.name}" is outside the executing division's circle`)
    if (!districts.some((d) => d.id === s.districtId)) throw badRequest(`Site "${s.name}": unknown district`)
  }

  let code = b.code ?? null
  if (code) {
    if (await one(`SELECT 1 FROM projects WHERE code = $1`, [code], c)) throw conflict(`Project code ${code} already exists`)
  } else {
    code = await nextProjectCode(c, b.schemeId, new Date(b.startDate))
  }

  const p = await one<{ id: string }>(
    `INSERT INTO projects (code, name, category, description, scheme_id, division_id, agency_id, loa_number, loa_date,
       sanctioned_cr, awarded_cr, start_date, target_date, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [code, b.name, b.category, b.description ?? null, b.schemeId, b.divisionId, b.agencyId, b.loaNumber, b.loaDate,
     b.sanctionedCr, b.awardedCr, b.startDate, b.targetDate, req.user.id],
    c,
  )
  const projectId = p!.id

  const msIds: string[] = []
  for (const [i, m] of b.milestones.entries()) {
    const r = await one<{ id: string }>(
      `INSERT INTO milestones (project_id, seq, name, weight, planned_start, planned_end, criteria) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [projectId, i + 1, m.name, m.weight, m.plannedStart, m.plannedEnd, m.criteria ?? null], c)
    msIds.push(r!.id)
  }

  const today = todayIST()
  for (const [i, s] of b.sites.entries()) {
    const site = await one<{ id: string }>(
      `INSERT INTO project_sites (project_id, seq, name, section_id, district_id, lat, lng, geofence_m, weight)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [projectId, i + 1, s.name, s.sectionId, s.districtId, s.lat, s.lng, s.geofenceM, s.weight], c)
    const opening = distributeProgress(b.milestones.map((m) => m.weight), s.openingProgress)
    for (const [k, msId] of msIds.entries()) {
      await q(`INSERT INTO site_progress (site_id, milestone_id, progress, actual_end) VALUES ($1,$2,$3,$4)`,
        [site!.id, msId, opening[k], opening[k] >= 100 ? today : null], c)
      if (opening[k] > 0) {
        // Opening balance = approved IMPORT submission, so history and S-curve stay consistent.
        const sub = await one<{ id: string }>(
          `INSERT INTO submissions (project_id, site_id, milestone_id, submitted_by, previous_progress, reported_progress, remarks,
             status, source, reviewed_by, reviewed_at, review_mode)
           VALUES ($1,$2,$3,$4,0,$5,$6,'APPROVED','IMPORT',$4,now(),'DESK') RETURNING id`,
          [projectId, site!.id, msId, req.user.id, opening[k], `Opening balance as on ${new Date().toLocaleDateString('en-IN')} (imported by ${req.user.name})`], c)
        await q(`INSERT INTO submission_events (submission_id, to_status, actor_id, actor_name, remark) VALUES ($1,'APPROVED',$2,$3,'Opening balance from import')`, [sub!.id, req.user.id, req.user.name], c)
      }
    }
  }

  if (b.openingPaidCr > 0) {
    const amt = Math.round(b.openingPaidCr * 1e7 * 100) / 100
    const bill = await one<{ id: string }>(
      `INSERT INTO bills (project_id, agency_bill_no, bill_date, description, amount_claimed, amount_approved, amount_paid, status, source,
         submitted_by, approved_by, approved_at, paid_by, paid_at, paid_on, payment_ref)
       VALUES ($1,'OPENING',$2,$3,$4,$4,$4,'PAID','IMPORT',$5,$5,now(),$5,now(),$2,'OPENING-BALANCE') RETURNING id`,
      [projectId, today, `Payments made before onboarding (imported by ${req.user.name})`, amt, req.user.id], c)
    await q(`INSERT INTO bill_events (bill_id, to_status, actor_id, actor_name, amount, remark) VALUES ($1,'PAID',$2,$3,$4,'Opening balance from import')`, [bill!.id, req.user.id, req.user.name, amt], c)
  }

  await audit(c, req, { action: source === 'IMPORT' ? 'project.import' : 'project.create', entity: 'project', entityId: projectId, after: { ...b, code } })
  return { id: projectId, code }
}
