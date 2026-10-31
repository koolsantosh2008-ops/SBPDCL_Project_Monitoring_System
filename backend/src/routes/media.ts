import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { one, q, tx } from '../db.js'
import { authenticate, requireRole } from '../lib/auth.js'
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized } from '../lib/errors.js'
import { audit } from '../services/audit.js'
import { signMediaUrl } from '../services/media.js'
import { bucketFor, FileTooLargeError, storage } from '../services/storage.js'
import { loadScopedProject } from './projects.js'
import { todayIST } from '../lib/dates.js'

const MAX_BYTES = 25 * 1024 * 1024
const ALLOWED: Record<string, { kind: 'PHOTO' | 'VIDEO' | 'DOCUMENT'; ext: string }> = {
  'image/jpeg': { kind: 'PHOTO', ext: 'jpg' },
  'image/png': { kind: 'PHOTO', ext: 'png' },
  'image/webp': { kind: 'PHOTO', ext: 'webp' },
  'image/heic': { kind: 'PHOTO', ext: 'heic' },
  'image/svg+xml': { kind: 'PHOTO', ext: 'svg' }, // seed placeholders only; served with a strict CSP below
  'video/mp4': { kind: 'VIDEO', ext: 'mp4' },
  'video/quicktime': { kind: 'VIDEO', ext: 'mov' },
  'application/pdf': { kind: 'DOCUMENT', ext: 'pdf' },
}

const Fields = z.object({
  projectId: z.string().uuid(),
  siteId: z.string().uuid().optional(),
  milestoneId: z.string().uuid().optional(),
  caption: z.string().trim().max(200).optional(),
  purpose: z.enum(['LOA']).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  accuracy: z.coerce.number().min(0).optional(),
  takenAt: z.string().datetime().optional(),
})

export default async function mediaRoutes(app: FastifyInstance) {
  /**
   * Multipart upload. Send text fields BEFORE the file part:
   *   projectId, milestoneId?, caption?, lat?, lng?, accuracy?, takenAt?, file
   * GPS comes from the browser's geolocation at capture time.
   * TODO: also read EXIF GPS/time server-side and flag mismatches.
   */
  app.post('/media', { preHandler: [authenticate, requireRole('AGENCY', 'ENGINEER', 'OFFICER', 'ADMIN')] }, async (req, reply) => {
    const part = await req.file({ limits: { fileSize: MAX_BYTES, files: 1 } })
    if (!part) throw badRequest('No file received')
    const raw = Object.fromEntries(
      Object.entries(part.fields)
        .filter(([k, v]) => k !== 'file' && v && 'value' in v)
        .map(([k, v]) => [k, (v as { value: string }).value || undefined]),
    )
    const f = Fields.parse(raw)
    const type = ALLOWED[part.mimetype]
    if (!type || part.mimetype === 'image/svg+xml') throw badRequest(`File type ${part.mimetype} is not allowed`, 'UNSUPPORTED_TYPE')

    await loadScopedProject(req, f.projectId)
    if (f.milestoneId && !(await one(`SELECT 1 FROM milestones WHERE id = $1 AND project_id = $2`, [f.milestoneId, f.projectId]))) {
      throw badRequest('Milestone does not belong to this project')
    }
    if (f.siteId && !(await one(`SELECT 1 FROM project_sites WHERE id = $1 AND project_id = $2`, [f.siteId, f.projectId]))) {
      throw badRequest('Site does not belong to this project')
    }

    const id = randomUUID()
    const key = `projects/${f.projectId}/${id}.${type.ext}`
    let stored: { bytes: number; sha256: string }
    try {
      stored = await storage.put(bucketFor(type.kind), key, part.file, MAX_BYTES, part.mimetype)
    } catch (e) {
      if (e instanceof FileTooLargeError || part.file.truncated) throw new AppError(413, 'TOO_LARGE', 'File exceeds 25 MB')
      throw e
    }
    if (part.file.truncated) {
      await storage.remove(bucketFor(type.kind), key)
      throw new AppError(413, 'TOO_LARGE', 'File exceeds 25 MB')
    }

    // The same photo must not be reused as evidence for different work. Uploads that were never
    // attached (an abandoned form) don't count, so the agency can pick that photo again.
    const dup = await one<{ ref: string }>(
      `SELECT COALESCE(s.ref, b.ref, CASE WHEN m.inspection_id IS NOT NULL THEN 'an inspection' END, 'the LOA of ' || p.code) AS ref
       FROM media m JOIN projects p ON p.id = m.project_id
       LEFT JOIN submissions s ON s.id = m.submission_id LEFT JOIN bills b ON b.id = m.bill_id
       WHERE m.sha256 = $1 AND (m.submission_id IS NOT NULL OR m.bill_id IS NOT NULL OR m.inspection_id IS NOT NULL
                                OR EXISTS (SELECT 1 FROM projects lp WHERE lp.loa_media_id = m.id))
       LIMIT 1`, [stored.sha256])
    if (dup) {
      await storage.remove(bucketFor(type.kind), key)
      throw conflict(`This photo is already used as evidence in ${dup.ref}. Please take a new photo.`, 'DUPLICATE_MEDIA')
    }

    await tx(async (c) => {
      await q(
        `INSERT INTO media (id, project_id, milestone_id, kind, storage_key, sha256, bytes, mime, original_name, caption,
           taken_at, lat, lng, gps_accuracy_m, uploaded_by, site_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [id, f.projectId, f.milestoneId ?? null, type.kind, key, stored.sha256, stored.bytes, part.mimetype, part.filename,
         f.caption ?? null, f.takenAt ?? new Date().toISOString(), f.lat ?? null, f.lng ?? null, f.accuracy ?? null, req.user.id, f.siteId ?? null],
        c,
      )
      if (f.purpose === 'LOA') {
        if (req.user.role !== 'ADMIN') throw forbidden('Only IT Cell can attach the LOA copy')
        await q(`UPDATE projects SET loa_media_id = $2, updated_at = now() WHERE id = $1`, [f.projectId, id], c)
      } else if (req.user.role === 'ADMIN') {
        throw forbidden('IT Cell uploads only the LOA copy')
      }
      await audit(c, req, { action: 'media.upload', entity: 'media', entityId: id, after: { projectId: f.projectId, sha256: stored.sha256, bytes: stored.bytes } })
    })
    reply.code(201)
    return { id, kind: type.kind, bytes: stored.bytes, sha256: stored.sha256, url: signMediaUrl(app, id) }
  })

  // Signed-URL download (no Authorization header needed — works in <img src>).
  app.get('/media/:id/file', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const { t } = z.object({ t: z.string() }).parse(req.query)
    let claims: { mid?: string; typ?: string }
    try {
      claims = app.jwt.verify(t)
    } catch {
      throw unauthorized('Link expired')
    }
    if (claims.typ !== 'media' || claims.mid !== id) throw forbidden()
    const m = await one<{ key: string; mime: string; name: string | null; kind: 'PHOTO' | 'VIDEO' | 'DOCUMENT' }>(
      `SELECT storage_key AS key, mime, original_name AS name, kind FROM media WHERE id = $1`, [id])
    if (!m) throw notFound('File')
    const bucket = bucketFor(m.kind)
    const filename = m.name ?? id
    // On S3: hand the browser a 5-minute signed URL instead of streaming through the API server.
    if (storage.signedUrl) return reply.redirect(await storage.signedUrl(bucket, m.key, filename, m.mime), 302)
    const { stream, bytes } = await storage.get(bucket, m.key)
    reply
      .header('Content-Type', m.mime)
      .header('Content-Length', bytes)
      .header('Cache-Control', 'private, max-age=600')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header('Content-Disposition', `inline; filename="${filename.replace(/[^\w.-]/g, '_')}"`)
    return reply.send(stream)
  })

  // Remove an upload that has not been attached to a submission/inspection yet.
  app.delete('/media/:id', { preHandler: authenticate }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const m = await one<{ key: string; uploadedBy: string; attached: boolean; kind: 'PHOTO' | 'VIDEO' | 'DOCUMENT' }>(
      `SELECT storage_key AS key, kind, uploaded_by AS "uploadedBy", (submission_id IS NOT NULL OR inspection_id IS NOT NULL OR bill_id IS NOT NULL) AS attached
       FROM media WHERE id = $1`, [id])
    if (!m || m.uploadedBy !== req.user.id) throw notFound('File')
    if (m.attached) throw conflict('Evidence already attached to a record cannot be deleted')
    await q(`DELETE FROM media WHERE id = $1`, [id])
    await storage.remove(bucketFor(m.kind), m.key)
    return { ok: true }
  })

  app.post('/inspections', { preHandler: [authenticate, requireRole('ENGINEER', 'OFFICER')] }, async (req, reply) => {
    const b = z
      .object({
        projectId: z.string().uuid(),
        siteId: z.string().uuid().optional(),
        inspectedOn: z.string().date(),
        outcome: z.enum(['GOOD', 'SATISFACTORY', 'UNSATISFACTORY']),
        notes: z.string().trim().min(10).max(4000),
        mediaIds: z.array(z.string().uuid()).max(10).default([]),
      })
      .parse(req.body)
    if (b.inspectedOn > todayIST()) throw badRequest('Inspection date cannot be in the future')
    const r = await tx(async (c) => {
      await loadScopedProject(req, b.projectId, c)
      if (b.siteId && !(await one(`SELECT 1 FROM project_sites WHERE id = $1 AND project_id = $2`, [b.siteId, b.projectId], c))) {
        throw badRequest('Site does not belong to this project')
      }
      const ins = await one<{ id: string }>(
        `INSERT INTO inspections (project_id, site_id, inspector_id, inspected_on, outcome, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [b.projectId, b.siteId ?? null, req.user.id, b.inspectedOn, b.outcome, b.notes], c)
      if (b.mediaIds.length) {
        const linked = await q(
          `UPDATE media SET inspection_id = $1 WHERE id = ANY($2::uuid[]) AND uploaded_by = $3 AND project_id = $4
             AND submission_id IS NULL AND inspection_id IS NULL AND bill_id IS NULL RETURNING id`,
          [ins!.id, b.mediaIds, req.user.id, b.projectId], c)
        if (linked.length !== b.mediaIds.length) throw badRequest('Some photos are invalid or already used')
      }
      await audit(c, req, { action: 'inspection.create', entity: 'inspection', entityId: ins!.id, after: b })
      return ins
    })
    reply.code(201)
    return r
  })
}
