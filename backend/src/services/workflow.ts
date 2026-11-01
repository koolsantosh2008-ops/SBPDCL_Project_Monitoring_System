import type { FastifyRequest } from 'fastify'
import type pg from 'pg'
import { one, q } from '../db.js'
import { badRequest, conflict, forbidden } from '../lib/errors.js'
import type { Role } from '../lib/types.js'
import { assertExecAuthority } from '../lib/auth.js'
import { audit } from './audit.js'

// Progress: agency submits per site & milestone → engineer (JEE/AEE) verifies → officer (EEE/ESE/HQ) approves.
export type SubmissionStatus = 'SUBMITTED' | 'VERIFIED' | 'RETURNED' | 'APPROVED' | 'REJECTED'
export const OPEN_STATUSES: SubmissionStatus[] = ['SUBMITTED', 'VERIFIED', 'RETURNED']

const RULES: { to: SubmissionStatus; from: SubmissionStatus[]; role: Role; remarkRequired?: boolean }[] = [
  { to: 'VERIFIED', from: ['SUBMITTED'], role: 'ENGINEER' },
  { to: 'RETURNED', from: ['SUBMITTED'], role: 'ENGINEER', remarkRequired: true },
  { to: 'REJECTED', from: ['SUBMITTED'], role: 'ENGINEER', remarkRequired: true },
  { to: 'APPROVED', from: ['VERIFIED'], role: 'OFFICER' },
  { to: 'RETURNED', from: ['VERIFIED'], role: 'OFFICER', remarkRequired: true },
  { to: 'REJECTED', from: ['VERIFIED'], role: 'OFFICER', remarkRequired: true },
  { to: 'SUBMITTED', from: ['RETURNED'], role: 'AGENCY' }, // resubmission after correction
]

export function allowedTransitions(role: Role, from: SubmissionStatus) {
  return RULES.filter((r) => r.role === role && r.from.includes(from)).map((r) => r.to)
}

const R_EARTH = 6371000
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const toR = Math.PI / 180
  const dLat = (b.lat - a.lat) * toR
  const dLng = (b.lng - a.lng) * toR
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2
  return 2 * R_EARTH * Math.asin(Math.sqrt(h))
}

/** true = every geotagged item inside the site's geofence, false = at least one outside, null = no GPS. */
export async function computeGeoMatch(c: pg.PoolClient, siteId: string, mediaIds: string[]) {
  if (!mediaIds.length) return null
  const site = await one<{ lat: number | null; lng: number | null; geofenceM: number }>(
    `SELECT lat, lng, geofence_m AS "geofenceM" FROM project_sites WHERE id = $1`, [siteId], c)
  const pts = await q<{ lat: number; lng: number }>(
    `SELECT lat, lng FROM media WHERE id = ANY($1::uuid[]) AND lat IS NOT NULL AND lng IS NOT NULL`, [mediaIds], c)
  if (!pts.length || !site || site.lat == null || site.lng == null) return null
  const here = { lat: site.lat, lng: site.lng }
  return pts.every((pt) => distanceM(pt, here) <= site.geofenceM)
}

/** Links the caller's freshly uploaded, unattached files of this project to a submission. */
export async function attachMedia(c: pg.PoolClient, req: FastifyRequest, target: { submissionId: string; projectId: string; siteId: string; milestoneId: string }, mediaIds: string[]) {
  if (!mediaIds.length) return
  const r = await q(
    `UPDATE media SET submission_id = $1, site_id = $2, milestone_id = $3
     WHERE id = ANY($4::uuid[]) AND uploaded_by = $5 AND project_id = $6
       AND submission_id IS NULL AND inspection_id IS NULL AND bill_id IS NULL
     RETURNING id`,
    [target.submissionId, target.siteId, target.milestoneId, mediaIds, req.user.id, target.projectId],
    c,
  )
  if (r.length !== mediaIds.length) throw badRequest('Some files are invalid, belong to another project, or are already used')
}

interface Locked {
  id: string
  status: SubmissionStatus
  version: number
  projectId: string
  siteId: string
  milestoneId: string
  reportedProgress: number
}

export async function transition(
  c: pg.PoolClient,
  req: FastifyRequest,
  s: Locked,
  to: SubmissionStatus,
  opts: { remark?: string; version: number; reviewMode?: 'SITE_VISIT' | 'DESK'; quality?: 'GOOD' | 'SATISFACTORY' | 'UNSATISFACTORY'; reviewMediaIds?: string[]; reportedProgress?: number; remarks?: string; mediaIds?: string[] },
) {
  const rule = RULES.find((r) => r.to === to && r.from.includes(s.status) && r.role === req.user.role)
  if (!rule) throw forbidden(`A ${req.user.role.toLowerCase()} cannot move a submission from ${s.status} to ${to}`)
  if (rule.remarkRequired && (opts.remark ?? '').trim().length < 5) throw badRequest('A remark (min 5 characters) is required for this action', 'REMARK_REQUIRED')
  if (s.version !== opts.version) throw conflict('This submission was changed by someone else. Reload and try again.', 'STALE_VERSION')
  if (req.user.role === 'OFFICER') await assertExecAuthority(req, c, s.projectId, 'approve this progress')

  const sets = ['status = $2', 'version = version + 1', 'updated_at = now()']
  const params: unknown[] = [s.id, to]
  const add = (sql: string, v: unknown) => { params.push(v); sets.push(sql.replace('?', `$${params.length}`)) }

  if (req.user.role === 'ENGINEER') {
    if (!opts.reviewMode) throw badRequest('Say whether you visited the site or reviewed at the desk', 'REVIEW_MODE_REQUIRED')
    add('reviewed_by = ?', req.user.id)
    sets.push('reviewed_at = now()')
    add('review_mode = ?', opts.reviewMode)
    if (to === 'VERIFIED') {
      if (!opts.quality) throw badRequest('Rate the quality of work: good, satisfactory or unsatisfactory', 'QUALITY_REQUIRED')
      add('quality = ?', opts.quality)
    }
    // Engineer's own site photos are kept with the submission as review evidence.
    if (opts.reviewMediaIds?.length) {
      const r = await q(
        `UPDATE media SET submission_id = $1, site_id = $2, milestone_id = $3
         WHERE id = ANY($4::uuid[]) AND uploaded_by = $5 AND project_id = $6 AND submission_id IS NULL AND inspection_id IS NULL AND bill_id IS NULL
         RETURNING id`,
        [s.id, s.siteId, s.milestoneId, opts.reviewMediaIds, req.user.id, s.projectId], c)
      if (r.length !== opts.reviewMediaIds.length) throw badRequest('Some review photos are invalid or already used')
    }
  }

  if (to === 'SUBMITTED') {
    const sp = await one<{ progress: number }>(`SELECT progress FROM site_progress WHERE site_id = $1 AND milestone_id = $2`, [s.siteId, s.milestoneId], c)
    const reported = opts.reportedProgress ?? s.reportedProgress
    if (reported <= sp!.progress) throw badRequest(`Reported progress must exceed the approved ${sp!.progress}%`)
    add('previous_progress = ?', sp!.progress)
    add('reported_progress = ?', reported)
    if (opts.remarks) add('remarks = ?', opts.remarks)
    add('submitted_at = ?', new Date())
    if (opts.mediaIds?.length) await attachMedia(c, req, { submissionId: s.id, projectId: s.projectId, siteId: s.siteId, milestoneId: s.milestoneId }, opts.mediaIds)
    const agencyMedia = await q<{ id: string }>(
      `SELECT m.id FROM media m JOIN users u ON u.id = m.uploaded_by WHERE m.submission_id = $1 AND u.role = 'AGENCY'`, [s.id], c)
    add('geo_match = ?', await computeGeoMatch(c, s.siteId, agencyMedia.map((m) => m.id)))
  }

  await q(`UPDATE submissions SET ${sets.join(', ')} WHERE id = $1`, params, c)

  if (to === 'APPROVED') {
    await q(`UPDATE submissions SET approved_by = $2, approved_at = now() WHERE id = $1`, [s.id, req.user.id], c)
    // Only approval changes official progress. GREATEST guards against regressions.
    await q(
      `UPDATE site_progress SET progress = GREATEST(progress, $3::numeric),
         actual_end = CASE WHEN GREATEST(progress, $3::numeric) >= 100 AND actual_end IS NULL THEN CURRENT_DATE ELSE actual_end END
       WHERE site_id = $1 AND milestone_id = $2`,
      [s.siteId, s.milestoneId, s.reportedProgress],
      c,
    )
    await q(`UPDATE projects SET updated_at = now() WHERE id = $1`, [s.projectId], c)
  }

  await q(
    `INSERT INTO submission_events (submission_id, from_status, to_status, actor_id, actor_name, remark) VALUES ($1,$2,$3,$4,$5,$6)`,
    [s.id, s.status, to, req.user.id, req.user.name, opts.remark ?? null],
    c,
  )
  await audit(c, req, {
    action: `submission.${to.toLowerCase()}`,
    entity: 'submission',
    entityId: s.id,
    before: { status: s.status },
    after: { status: to, remark: opts.remark, reviewMode: opts.reviewMode },
  })
}
