import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { one, Params, q, tx } from '../db.js'
import { authenticate, projectScope, requireRole, siteScope } from '../lib/auth.js'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import { audit } from '../services/audit.js'
import { listMedia } from '../services/media.js'
import { allowedTransitions, attachMedia, computeGeoMatch, OPEN_STATUSES, transition, type SubmissionStatus } from '../services/workflow.js'
import { loadScopedProject } from './projects.js'

const STATUSES = ['SUBMITTED', 'VERIFIED', 'RETURNED', 'APPROVED', 'REJECTED'] as const

const COLS = `
  s.id, s.ref, s.status, s.version, s.remarks, s.source,
  s.previous_progress AS "previousProgress", s.reported_progress AS "reportedProgress",
  s.geo_match AS "geoMatch", s.review_mode AS "reviewMode", s.quality, s.submitted_at AS "submittedAt", s.updated_at AS "updatedAt",
  p.id AS "projectId", p.code AS "projectCode", p.name AS "projectName", sc.short_name AS scheme,
  st.id AS "siteId", st.name AS "siteName", t.section, t.subdivision, t.division, t.circle,
  ms.id AS "milestoneId", ms.name AS "milestoneName",
  a.id AS "agencyId", a.name AS "agencyName",
  u.name AS "submittedBy", rv.name AS "reviewedBy", rv.login_id AS "reviewerLogin", ap.name AS "approvedBy",
  (SELECT COUNT(*)::int FROM media x WHERE x.submission_id = s.id) AS "mediaCount"`

const FROM = `
  FROM submissions s
  JOIN projects p      ON p.id = s.project_id
  JOIN schemes sc      ON sc.id = p.scheme_id
  JOIN agencies a      ON a.id = p.agency_id
  JOIN project_sites st ON st.id = s.site_id
  JOIN section_tree t  ON t.section_id = st.section_id
  JOIN milestones ms   ON ms.id = s.milestone_id
  JOIN users u         ON u.id = s.submitted_by
  LEFT JOIN users rv   ON rv.id = s.reviewed_by
  LEFT JOIN users ap   ON ap.id = s.approved_by`

export default async function submissionRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate)

  const scoped = (req: Parameters<typeof projectScope>[0], p: Params) => `${projectScope(req, p)} AND ${siteScope(req, p, 'st')}`

  app.get('/submissions', async (req) => {
    const f = z
      .object({
        status: z.string().optional().transform((v) => (v ? v.split(',') : undefined)).pipe(z.array(z.enum(STATUSES)).optional()),
        open: z.enum(['true', 'false']).optional(),
        projectId: z.string().uuid().optional(),
        siteId: z.string().uuid().optional(),
        source: z.enum(['FIELD', 'IMPORT']).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(req.query)
    const p = new Params()
    const where = [scoped(req.user, p)]
    if (f.status) where.push(`s.status = ANY(${p.add(f.status)}::submission_status[])`)
    if (f.open === 'true') where.push(`s.status = ANY(${p.add(OPEN_STATUSES)}::submission_status[])`)
    if (f.open === 'false') where.push(`s.status <> ALL(${p.add(OPEN_STATUSES)}::submission_status[])`)
    if (f.projectId) where.push(`p.id = ${p.add(f.projectId)}`)
    if (f.siteId) where.push(`st.id = ${p.add(f.siteId)}`)
    if (f.source) where.push(`s.source = ${p.add(f.source)}`)
    return q(`SELECT ${COLS} ${FROM} WHERE ${where.join(' AND ')} ORDER BY s.submitted_at DESC LIMIT ${f.limit}`, p.values)
  })

  // Badge counts for the sidebar, by status, within the caller's scope.
  app.get('/submissions/counts', async (req) => {
    const p = new Params()
    const rows = await q<{ status: SubmissionStatus; n: number }>(
      `SELECT s.status, COUNT(*)::int AS n FROM submissions s JOIN projects p ON p.id = s.project_id JOIN project_sites st ON st.id = s.site_id
       WHERE ${scoped(req.user, p)} GROUP BY s.status`,
      p.values,
    )
    return Object.fromEntries(STATUSES.map((s) => [s, rows.find((r) => r.status === s)?.n ?? 0]))
  })

  app.get('/submissions/:id', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const p = new Params()
    const idp = p.add(id)
    const s = await one<{ id: string; status: SubmissionStatus; siteId: string }>(`SELECT ${COLS}, st.lat AS "siteLat", st.lng AS "siteLng", st.geofence_m AS "geofenceM" ${FROM} WHERE s.id = ${idp} AND ${scoped(req.user, p)}`, p.values)
    if (!s) throw notFound('Submission')
    const [trail, media] = await Promise.all([
      q(`SELECT e.at, e.from_status AS "from", e.to_status AS "to", e.remark, COALESCE(e.actor_name, u.name) AS by, u.designation, u.login_id AS "loginId", u.role
         FROM submission_events e JOIN users u ON u.id = e.actor_id WHERE e.submission_id = $1 ORDER BY e.at`, [id]),
      q<{ id: string }>(`SELECT m.id, u.role AS "uploaderRole" FROM media m JOIN users u ON u.id = m.uploaded_by WHERE m.submission_id = $1`, [id]),
    ])
    const files = await listMedia(app, 'submission_id = $1', [id])
    const roleOf = new Map(media.map((m) => [m.id, (m as unknown as { uploaderRole: string }).uploaderRole]))
    return {
      ...s,
      trail,
      media: files.filter((f) => roleOf.get(f.id) === 'AGENCY'),
      reviewMedia: files.filter((f) => roleOf.get(f.id) !== 'AGENCY'),
      allowedActions: allowedTransitions(req.user.role, s.status),
    }
  })

  app.post('/submissions', { preHandler: requireRole('AGENCY') }, async (req, reply) => {
    const b = z
      .object({
        projectId: z.string().uuid(),
        siteId: z.string().uuid(),
        milestoneId: z.string().uuid(),
        reportedProgress: z.number().min(0).max(100),
        remarks: z.string().trim().min(10).max(4000),
        mediaIds: z.array(z.string().uuid()).min(1, 'Attach at least one photo or video as evidence').max(10),
      })
      .parse(req.body)
    const created = await tx(async (c) => {
      const project = await loadScopedProject(req, b.projectId, c)
      const sp = await one<{ progress: number }>(
        `SELECT sp.progress FROM site_progress sp JOIN project_sites st ON st.id = sp.site_id JOIN milestones ms ON ms.id = sp.milestone_id
         WHERE sp.site_id = $1 AND sp.milestone_id = $2 AND st.project_id = $3 AND ms.project_id = $3 FOR UPDATE OF sp`,
        [b.siteId, b.milestoneId, b.projectId], c)
      if (!sp) throw badRequest('Site or milestone does not belong to this project')
      if (b.reportedProgress <= sp.progress) throw badRequest(`Reported progress must exceed the approved ${sp.progress}%`)
      const open = await one<{ ref: string }>(`SELECT ref FROM submissions WHERE site_id = $1 AND milestone_id = $2 AND status = ANY($3::submission_status[])`,
        [b.siteId, b.milestoneId, OPEN_STATUSES], c)
      if (open) throw conflict(`${open.ref} is still open for this site and milestone. Wait for the review, or correct it if returned.`, 'OPEN_SUBMISSION_EXISTS')

      const s = await one<{ id: string; ref: string }>(
        `INSERT INTO submissions (project_id, site_id, milestone_id, submitted_by, previous_progress, reported_progress, remarks)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, ref`,
        [b.projectId, b.siteId, b.milestoneId, req.user.id, sp.progress, b.reportedProgress, b.remarks], c)
      await attachMedia(c, req, { submissionId: s!.id, projectId: b.projectId, siteId: b.siteId, milestoneId: b.milestoneId }, b.mediaIds)
      await q(`UPDATE submissions SET geo_match = $2 WHERE id = $1`, [s!.id, await computeGeoMatch(c, b.siteId, b.mediaIds)], c)
      await q(`INSERT INTO submission_events (submission_id, to_status, actor_id, actor_name) VALUES ($1, 'SUBMITTED', $2, $3)`, [s!.id, req.user.id, req.user.name], c)
      await audit(c, req, { action: 'submission.create', entity: 'submission', entityId: s!.id, after: { ...b, project: project.code } })
      return s
    })
    reply.code(201)
    return created
  })

  app.post('/submissions/:id/transition', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const b = z
      .object({
        to: z.enum(STATUSES),
        version: z.number().int(),
        remark: z.string().trim().max(2000).optional(),
        reviewMode: z.enum(['SITE_VISIT', 'DESK']).optional(),
        quality: z.enum(['GOOD', 'SATISFACTORY', 'UNSATISFACTORY']).optional(),
        reviewMediaIds: z.array(z.string().uuid()).max(10).optional(),
        reportedProgress: z.number().min(0).max(100).optional(),
        remarks: z.string().trim().min(10).max(4000).optional(),
        mediaIds: z.array(z.string().uuid()).max(10).optional(),
      })
      .parse(req.body)
    return tx(async (c) => {
      const p = new Params()
      const idp = p.add(id)
      const s = await one<Parameters<typeof transition>[2]>(
        `SELECT s.id, s.status, s.version, s.project_id AS "projectId", s.site_id AS "siteId", s.milestone_id AS "milestoneId",
                s.reported_progress AS "reportedProgress"
         FROM submissions s JOIN projects p ON p.id = s.project_id JOIN project_sites st ON st.id = s.site_id
         WHERE s.id = ${idp} AND ${scoped(req.user, p)} FOR UPDATE OF s`,
        p.values,
        c,
      )
      if (!s) throw notFound('Submission')
      await transition(c, req, s, b.to, b)
      return { ok: true, status: b.to }
    })
  })
}
