import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { type Db, one, Params, q, tx } from '../db.js'
import { assertExecAuthority, authenticate, projectScope, requireRole } from '../lib/auth.js'
import { badRequest, notFound } from '../lib/errors.js'
import { audit } from '../services/audit.js'
import { listMedia, signMediaUrl } from '../services/media.js'
import { BOTH_COORDS_MSG, bothCoords, createProject, ProjectInput, SiteFields } from '../services/projects.js'

export const PROJECT_COLS = `
  p.id, p.code, p.name, p.category,
  sc.id AS "schemeId", sc.code AS "schemeCode", sc.short_name AS scheme, sc.name AS "schemeName",
  c.id AS "circleId", c.name AS circle, dv.id AS "divisionId", dv.name AS division,
  a.id AS "agencyId", a.name AS "agencyName",
  p.sanctioned_cr AS "sanctionedCr", p.awarded_cr AS "awardedCr",
  f.paid_cr AS "spentCr", f.approved_cr AS "approvedBillsCr", f.pending_cr AS "pendingBillsCr",
  p.start_date AS "startDate", p.target_date AS "targetDate",
  m.physical, m.planned, m.status, p.lifecycle, p.updated_at AS "updatedAt",
  COALESCE(fs.n, 0)::int AS "siteCount", fs.district, fs.lat, fs.lng,
  (SELECT x.q FROM (
     SELECT outcome AS q, inspected_on + created_at::time AS at FROM inspections WHERE project_id = p.id
     UNION ALL SELECT quality, reviewed_at FROM submissions WHERE project_id = p.id AND quality IS NOT NULL
   ) x ORDER BY x.at DESC LIMIT 1) AS "latestQuality"`

export const PROJECT_FROM = `
  FROM projects p
  JOIN divisions dv ON dv.id = p.division_id
  JOIN circles c    ON c.id = dv.circle_id
  JOIN schemes sc   ON sc.id = p.scheme_id
  JOIN agencies a   ON a.id = p.agency_id
  JOIN project_metrics m ON m.project_id = p.id
  JOIN project_finance f ON f.project_id = p.id
  LEFT JOIN LATERAL (
    SELECT ps.lat, ps.lng, dt.name AS district, COUNT(*) OVER () AS n
    FROM project_sites ps JOIN districts dt ON dt.id = ps.district_id
    WHERE ps.project_id = p.id ORDER BY ps.seq LIMIT 1
  ) fs ON TRUE`

const SORTS: Record<string, string> = {
  gap: '(m.planned - m.physical) DESC',
  physical: 'm.physical DESC',
  sanctioned: 'p.sanctioned_cr DESC',
  target: 'p.target_date ASC',
  name: 'p.name ASC',
  updated: 'p.updated_at DESC',
}

/** Loads a project the caller is allowed to see, or throws 404 (never reveals existence). */
export async function loadScopedProject(req: FastifyRequest, id: string, db?: Db) {
  const p = new Params()
  const idParam = p.add(id)
  const row = await one<Record<string, unknown> & { id: string; code: string; agencyId: string; startDate: string; targetDate: string; divisionId: number; circleId: number }>(
    `SELECT ${PROJECT_COLS} ${PROJECT_FROM} WHERE p.id = ${idParam} AND ${projectScope(req.user, p)}`,
    p.values,
    db,
  )
  if (!row) throw notFound('Project')
  return row
}

export const ReportFilter = z.object({
  projectId: z.string().uuid().optional(),
  schemeId: z.coerce.number().optional(),
  divisionId: z.coerce.number().optional(),
  sectionId: z.coerce.number().optional(),
})

/** Report filters on projects (alias p). A section matches projects with at least one site in it. */
export function reportFilter(f: z.infer<typeof ReportFilter>, p: Params): string[] {
  const w: string[] = []
  if (f.projectId) w.push(`p.id = ${p.add(f.projectId)}`)
  if (f.schemeId) w.push(`p.scheme_id = ${p.add(f.schemeId)}`)
  if (f.divisionId) w.push(`p.division_id = ${p.add(f.divisionId)}`)
  if (f.sectionId) w.push(`EXISTS (SELECT 1 FROM project_sites fs WHERE fs.project_id = p.id AND fs.section_id = ${p.add(f.sectionId)})`)
  return w
}

export default async function projectRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate)

  app.get('/projects', async (req) => {
    const f = z
      .object({
        q: z.string().trim().optional(),
        circleId: z.coerce.number().optional(),
        divisionId: z.coerce.number().optional(),
        schemeId: z.coerce.number().optional(),
        agencyId: z.string().uuid().optional(),
        sectionId: z.coerce.number().optional(),
        projectId: z.string().uuid().optional(),
        status: z.enum(['ON_TRACK', 'AT_RISK', 'DELAYED', 'COMPLETED', 'NOT_STARTED', 'ON_HOLD']).optional(),
        sort: z.enum(Object.keys(SORTS) as [string, ...string[]]).default('gap'),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(500).default(50),
      })
      .parse(req.query)
    const p = new Params()
    const where = [projectScope(req.user, p)]
    if (f.q) {
      const like = p.add(`%${f.q}%`)
      where.push(`(p.name ILIKE ${like} OR p.code ILIKE ${like} OR dv.name ILIKE ${like} OR a.name ILIKE ${like}
                   OR EXISTS (SELECT 1 FROM project_sites ps2 JOIN districts d2 ON d2.id = ps2.district_id
                              WHERE ps2.project_id = p.id AND (ps2.name ILIKE ${like} OR d2.name ILIKE ${like})))`)
    }
    if (f.circleId) where.push(`c.id = ${p.add(f.circleId)}`)
    if (f.agencyId) where.push(`a.id = ${p.add(f.agencyId)}`)
    where.push(...reportFilter(f, p))
    if (f.status) where.push(`m.status = ${p.add(f.status)}`)
    const cond = where.join(' AND ')
    const [items, total] = await Promise.all([
      q(`SELECT ${PROJECT_COLS} ${PROJECT_FROM} WHERE ${cond} ORDER BY ${SORTS[f.sort]}, p.code
         LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, p.values),
      one<{ n: number; sanctioned: number }>(`SELECT COUNT(*)::int AS n, COALESCE(SUM(p.sanctioned_cr), 0) AS sanctioned ${PROJECT_FROM} WHERE ${cond}`, p.values),
    ])
    return { items, total: total!.n, sanctionedCr: total!.sanctioned, page: f.page, pageSize: f.pageSize }
  })

  // Every site in scope, for the map
  app.get('/sites', async (req) => {
    const p = new Params()
    return q(
      `SELECT s.id, s.name, s.lat, s.lng, sm.physical, t.section, t.subdivision, t.division,
              p.id AS "projectId", p.code AS "projectCode", p.name AS "projectName", sc.short_name AS scheme,
              m.status, m.planned, p.awarded_cr / GREATEST(1, (SELECT COUNT(*) FROM project_sites x WHERE x.project_id = p.id)) AS "valueCr"
       FROM project_sites s
       JOIN projects p ON p.id = s.project_id
       JOIN schemes sc ON sc.id = p.scheme_id
       JOIN project_metrics m ON m.project_id = p.id
       JOIN site_metrics sm ON sm.site_id = s.id
       JOIN section_tree t ON t.section_id = s.section_id
       WHERE s.lat IS NOT NULL AND ${projectScope(req.user, p)}`,
      p.values,
    )
  })

  app.get('/projects/:id', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const project = await loadScopedProject(req, id)
    const [milestones, sites, extra] = await Promise.all([
      q(`SELECT ms.id, ms.seq, ms.name, ms.weight, ms.planned_start AS "plannedStart", ms.planned_end AS "plannedEnd", ms.criteria,
                EXISTS (SELECT 1 FROM submissions x WHERE x.milestone_id = ms.id) AS "hasHistory",
                ROUND(mp.progress, 1) AS progress,
                (SELECT MAX(actual_end) FROM site_progress x WHERE x.milestone_id = ms.id AND NOT EXISTS
                   (SELECT 1 FROM site_progress y WHERE y.milestone_id = ms.id AND y.progress < 100)) AS "actualEnd",
                (SELECT COUNT(*)::int FROM media x WHERE x.milestone_id = ms.id) AS "mediaCount"
         FROM milestones ms JOIN milestone_progress mp ON mp.milestone_id = ms.id
         WHERE ms.project_id = $1 ORDER BY ms.seq`, [id]),
      q(`SELECT s.id, s.seq, s.name, s.lat, s.lng, s.geofence_m AS "geofenceM", s.weight, sm.physical,
                t.section_id AS "sectionId", t.section, t.subdivision, t.division, t.circle, dt.name AS district,
                COALESCE(json_object_agg(sp.milestone_id, sp.progress) FILTER (WHERE sp.milestone_id IS NOT NULL), '{}') AS progress
         FROM project_sites s
         JOIN site_metrics sm ON sm.site_id = s.id
         JOIN section_tree t ON t.section_id = s.section_id
         JOIN districts dt ON dt.id = s.district_id
         LEFT JOIN site_progress sp ON sp.site_id = s.id
         WHERE s.project_id = $1 GROUP BY s.id, sm.physical, t.section_id, t.section, t.subdivision, t.division, t.circle, dt.name
         ORDER BY s.seq`, [id]),
      one(`SELECT p.description, p.loa_number AS "loaNumber", p.loa_date AS "loaDate", p.loa_media_id AS "loaMediaId",
                  (SELECT COUNT(*)::int FROM media WHERE project_id = p.id AND bill_id IS NULL AND id IS DISTINCT FROM p.loa_media_id) AS "mediaCount",
                  (SELECT COUNT(*)::int FROM inspections WHERE project_id = p.id) AS "inspectionCount",
                  (SELECT string_agg(u.login_id, ', ' ORDER BY u.login_id) FROM users u
                     WHERE u.role = 'OFFICER' AND u.is_active AND u.division_id = p.division_id) AS "eeeLogins"
           FROM projects p WHERE p.id = $1`, [id]),
    ])
    const loaMediaId = (extra as { loaMediaId?: string } | undefined)?.loaMediaId
    return { ...project, ...extra, loaUrl: loaMediaId ? signMediaUrl(app, loaMediaId) : null, milestones, sites }
  })

  // Planned vs approved-actual cumulative physical %, month by month.
  app.get('/projects/:id/curve', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const project = await loadScopedProject(req, id)
    return q(
      `WITH months AS (
         SELECT (gs + interval '1 month - 1 day')::date AS d
         FROM generate_series(date_trunc('month', $2::date), date_trunc('month', $3::date), interval '1 month') gs
       ), sw AS (SELECT SUM(weight) AS total FROM project_sites WHERE project_id = $1)
       SELECT to_char(mo.d, 'Mon YY') AS label, mo.d AS date,
              ROUND((SELECT SUM(ms.weight * LEAST(1, GREATEST(0, (mo.d - ms.planned_start)::numeric / NULLIF(ms.planned_end - ms.planned_start, 0))))
                     FROM milestones ms WHERE ms.project_id = $1), 1) AS planned,
              CASE WHEN mo.d - 31 <= CURRENT_DATE THEN
                ROUND((SELECT COALESCE(SUM(ms.weight * (s.reported_progress - s.previous_progress) / 100 * st.weight / sw.total), 0)
                       FROM submissions s JOIN milestones ms ON ms.id = s.milestone_id JOIN project_sites st ON st.id = s.site_id
                       WHERE s.project_id = $1 AND s.status = 'APPROVED' AND COALESCE(s.approved_at, s.reviewed_at)::date <= mo.d), 1)
              END AS actual
       FROM months mo, sw ORDER BY mo.d`,
      [id, project.startDate, project.targetDate],
    )
  })

  app.get('/projects/:id/media', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    await loadScopedProject(req, id)
    return listMedia(app, `project_id = $1 AND bill_id IS NULL AND id IS DISTINCT FROM (SELECT loa_media_id FROM projects WHERE id = $1)`, [id])
  })

  app.get('/projects/:id/inspections', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    await loadScopedProject(req, id)
    const rows = await q<{ id: string }>(
      `SELECT i.id, i.inspected_on AS date, i.outcome, i.notes, u.name AS inspector, u.designation, s.name AS site
       FROM inspections i JOIN users u ON u.id = i.inspector_id LEFT JOIN project_sites s ON s.id = i.site_id
       WHERE i.project_id = $1 ORDER BY i.inspected_on DESC, i.created_at DESC`,
      [id],
    )
    const photos = await listMedia(app, 'project_id = $1 AND inspection_id IS NOT NULL', [id])
    return rows.map((r) => ({ ...r, photos: photos.filter((m) => m.inspectionId === r.id) }))
  })

  // Projects are registered by IT Cell (Admin) from the Letter of Award.
  app.post('/projects', { preHandler: requireRole('ADMIN') }, async (req, reply) => {
    const b = ProjectInput.parse(req.body)
    const created = await tx((c) => createProject(c, req, { ...b, openingPaidCr: 0, sites: b.sites.map((s) => ({ ...s, openingProgress: 0 })) }))
    reply.code(201)
    return created
  })

  app.post('/projects/:id/sites', { preHandler: requireRole('ADMIN') }, async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const s = SiteFields.omit({ openingProgress: true }).refine(bothCoords, BOTH_COORDS_MSG).parse(req.body)
    const created = await tx(async (c) => {
      const project = await loadScopedProject(req, id, c)
      const sec = await one<{ circleId: number }>(`SELECT circle_id AS "circleId" FROM section_tree WHERE section_id = $1`, [s.sectionId], c)
      if (!sec) throw badRequest('Unknown section')
      if (sec.circleId !== project.circleId) throw badRequest('Site is outside the executing division’s circle')
      if (await one(`SELECT 1 FROM project_sites WHERE project_id = $1 AND lower(name) = lower($2)`, [id, s.name], c)) throw badRequest(`Site "${s.name}" already exists`)
      const r = await one<{ id: string }>(
        `INSERT INTO project_sites (project_id, seq, name, section_id, district_id, lat, lng, geofence_m, weight)
         VALUES ($1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM project_sites WHERE project_id = $1), $2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [id, s.name, s.sectionId, s.districtId, s.lat, s.lng, s.geofenceM, s.weight], c)
      await q(`INSERT INTO site_progress (site_id, milestone_id) SELECT $1, id FROM milestones WHERE project_id = $2`, [r!.id, id], c)
      await audit(c, req, { action: 'project.add_site', entity: 'project', entityId: id, after: s })
      return r
    })
    reply.code(201)
    return created
  })

  // ---------- Milestone plan: history and revision ----------
  app.get('/projects/:id/plan-revisions', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    await loadScopedProject(req, id)
    return q(
      `SELECT r.id, r.at, r.reason, r.before, r.after, r.target_before AS "targetBefore", r.target_after AS "targetAfter",
              COALESCE(r.actor_name, u.name) AS by, u.login_id AS "loginId"
       FROM plan_revisions r JOIN users u ON u.id = r.revised_by WHERE r.project_id = $1 ORDER BY r.at DESC`,
      [id],
    )
  })

  /**
   * Revise a running project's milestone plan (rename, re-point, re-date, add,
   * remove, reorder) and optionally its target date. Reason mandatory; points
   * must total 100; milestones with any progress history cannot be removed.
   */
  app.put('/projects/:id/milestones', { preHandler: requireRole('ADMIN', 'OFFICER') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const b = z.object({
      reason: z.string().trim().min(10, 'Give a reason of at least 10 characters (e.g. EOT letter no., scope change)').max(1000),
      targetDate: z.string().date().optional(),
      milestones: z.array(z.object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(2).max(120),
        weight: z.number().positive().max(100),
        plannedStart: z.string().date(),
        plannedEnd: z.string().date(),
        criteria: z.string().trim().max(300).optional().nullable(),
      })).min(1).max(20),
    }).parse(req.body)

    return tx(async (c) => {
      const project = await loadScopedProject(req, id, c)
      await assertExecAuthority(req, c, id, 'revise this plan')
      const target = b.targetDate ?? (project.targetDate as string)
      if (target < project.startDate) throw badRequest('Target date is before the start date')

      const total = b.milestones.reduce((a, m) => a + m.weight, 0)
      if (Math.abs(total - 100) > 0.01) throw badRequest(`Points must total 100 (currently ${total})`)
      const names = new Set<string>()
      for (const m of b.milestones) {
        const k = m.name.toLowerCase()
        if (names.has(k)) throw badRequest(`"${m.name}" appears twice`)
        names.add(k)
        if (m.plannedEnd < m.plannedStart) throw badRequest(`"${m.name}" ends before it starts`)
        if (m.plannedStart < project.startDate || m.plannedEnd > target) throw badRequest(`"${m.name}" must fall between the start (${project.startDate}) and target (${target}) dates — extend the target date if needed`)
      }

      type Cur = { id: string; seq: number; name: string; weight: number; plannedStart: string; plannedEnd: string; criteria: string | null; history: boolean }
      const current = await q<Cur>(
        `SELECT id, seq, name, weight, planned_start AS "plannedStart", planned_end AS "plannedEnd", criteria,
                EXISTS (SELECT 1 FROM submissions s WHERE s.milestone_id = m.id) AS history
         FROM milestones m WHERE project_id = $1 ORDER BY seq FOR UPDATE`, [id], c)
      const curIds = new Set(current.map((m) => m.id))
      for (const m of b.milestones) if (m.id && !curIds.has(m.id)) throw badRequest('A milestone does not belong to this project')
      const keep = new Set(b.milestones.filter((m) => m.id).map((m) => m.id!))
      const removed = current.filter((m) => !keep.has(m.id))
      const blocked = removed.find((m) => m.history)
      if (blocked) throw badRequest(`"${blocked.name}" already has progress updates and cannot be removed. Keep it (you can reduce its points) instead.`)

      const snap = (ms: { id?: string; name: string; weight: number; plannedStart: string; plannedEnd: string; criteria?: string | null }[]) =>
        ms.map((m) => ({ id: m.id ?? null, name: m.name, weight: Number(m.weight), plannedStart: m.plannedStart, plannedEnd: m.plannedEnd, criteria: m.criteria ?? null }))
      const before = snap(current)
      const after = snap(b.milestones)
      if (JSON.stringify(before) === JSON.stringify(after) && target === project.targetDate) throw badRequest('Nothing has changed')

      for (const m of removed) await q(`DELETE FROM milestones WHERE id = $1`, [m.id], c)
      await q(`UPDATE milestones SET seq = seq + 100 WHERE project_id = $1`, [id], c) // free seq numbers for reordering
      for (const [i, m] of b.milestones.entries()) {
        if (m.id) {
          await q(`UPDATE milestones SET seq = $2, name = $3, weight = $4, planned_start = $5, planned_end = $6, criteria = $7 WHERE id = $1`,
            [m.id, i + 1, m.name, m.weight, m.plannedStart, m.plannedEnd, m.criteria ?? null], c)
        } else {
          const r = await one<{ id: string }>(
            `INSERT INTO milestones (project_id, seq, name, weight, planned_start, planned_end, criteria) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [id, i + 1, m.name, m.weight, m.plannedStart, m.plannedEnd, m.criteria ?? null], c)
          await q(`INSERT INTO site_progress (site_id, milestone_id) SELECT s.id, $2 FROM project_sites s WHERE s.project_id = $1`, [id, r!.id], c)
        }
      }
      if (target !== project.targetDate) await q(`UPDATE projects SET target_date = $2 WHERE id = $1`, [id, target], c)
      await q(`UPDATE projects SET updated_at = now() WHERE id = $1`, [id], c)
      await q(
        `INSERT INTO plan_revisions (project_id, revised_by, actor_name, reason, before, after, target_before, target_after) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, req.user.id, req.user.name, b.reason, JSON.stringify(before), JSON.stringify(after), project.targetDate, target], c)
      await audit(c, req, { action: 'project.revise_plan', entity: 'project', entityId: id, before: { milestones: before, targetDate: project.targetDate }, after: { milestones: after, targetDate: target, reason: b.reason } })
      return { ok: true }
    })
  })

  app.patch('/projects/:id', { preHandler: requireRole('ADMIN') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const b = z
      .object({
        name: z.string().trim().min(3),
        targetDate: z.string().date(),
        lifecycle: z.enum(['ACTIVE', 'ON_HOLD', 'CLOSED', 'CANCELLED']),
        sanctionedCr: z.number().positive(),
        awardedCr: z.number().positive(),
        loaNumber: z.string().trim().min(3).max(80),
        loaDate: z.string().date(),
      })
      .partial()
      .parse(req.body)
    return tx(async (c) => {
      const before = await loadScopedProject(req, id, c)
      if (b.targetDate && b.targetDate < before.startDate) throw badRequest('Target date is before start date')
      if (b.awardedCr !== undefined && b.awardedCr < (before.approvedBillsCr as number)) throw badRequest('Awarded value cannot be below bills already approved')
      await q(
        `UPDATE projects SET name = COALESCE($2, name), target_date = COALESCE($3, target_date), lifecycle = COALESCE($4, lifecycle),
           sanctioned_cr = COALESCE($5, sanctioned_cr), awarded_cr = COALESCE($6, awarded_cr),
           loa_number = COALESCE($7, loa_number), loa_date = COALESCE($8, loa_date), updated_at = now()
         WHERE id = $1`,
        [id, b.name, b.targetDate, b.lifecycle, b.sanctionedCr, b.awardedCr, b.loaNumber, b.loaDate],
        c,
      )
      await audit(c, req, { action: 'project.update', entity: 'project', entityId: id, before, after: b })
      return { ok: true }
    })
  })
}
