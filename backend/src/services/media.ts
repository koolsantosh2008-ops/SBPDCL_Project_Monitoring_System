import type { FastifyInstance } from 'fastify'
import { type Db, q } from '../db.js'

export const MEDIA_TTL = '15m'

export interface MediaDto {
  id: string
  kind: 'PHOTO' | 'VIDEO' | 'DOCUMENT'
  caption: string | null
  mime: string
  bytes: number
  takenAt: string | null
  uploadedAt: string
  lat: number | null
  lng: number | null
  milestoneId: string | null
  submissionId: string | null
  inspectionId: string | null
  siteId: string | null
  originalName: string | null
  url: string
}

const COLS = `id, kind, caption, mime, bytes, taken_at AS "takenAt", uploaded_at AS "uploadedAt", lat, lng,
  milestone_id AS "milestoneId", submission_id AS "submissionId", inspection_id AS "inspectionId", site_id AS "siteId", original_name AS "originalName"`

// <img src> cannot carry an Authorization header, so files are fetched with a
// short-lived signed URL — the same pattern as an S3 presigned GET.
export function signMediaUrl(app: FastifyInstance, id: string) {
  const t = app.jwt.sign({ mid: id, typ: 'media' }, { expiresIn: MEDIA_TTL })
  return `/api/v1/media/${id}/file?t=${t}`
}

export async function listMedia(app: FastifyInstance, where: string, params: unknown[], db?: Db, limit = 200) {
  const rows = await q<Omit<MediaDto, 'url'>>(`SELECT ${COLS} FROM media WHERE ${where} ORDER BY uploaded_at DESC LIMIT ${limit}`, params, db)
  return rows.map((m) => ({ ...m, url: signMediaUrl(app, m.id) }))
}
