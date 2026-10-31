import type { FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import type { AuthUser, Office, Role } from './types.js'
import { forbidden, unauthorized } from './errors.js'
import { one, type Params } from '../db.js'

// preHandler: verifies the Bearer access token and sets req.user
export async function authenticate(req: FastifyRequest, _reply: FastifyReply) {
  try {
    await req.jwtVerify()
  } catch {
    throw unauthorized('Session expired or invalid. Please sign in again.')
  }
}

export const requireRole =
  (...roles: Role[]) =>
  async (req: FastifyRequest) => {
    if (!roles.includes(req.user.role)) throw forbidden()
  }

/** Condition on a `section_tree` row (alias t) being inside the office. */
export function officeCond(o: Office, params: Params, t = 't'): string {
  if (o.sectionId) return `${t}.section_id = ${params.add(o.sectionId)}`
  if (o.subdivisionId) return `${t}.subdivision_id = ${params.add(o.subdivisionId)}`
  if (o.divisionId) return `${t}.division_id = ${params.add(o.divisionId)}`
  if (o.circleId) return `${t}.circle_id = ${params.add(o.circleId)}`
  return 'TRUE'
}

const hasOffice = (o: Office) => !!(o.sectionId || o.subdivisionId || o.divisionId || o.circleId)

function sitesInOffice(o: Office, params: Params) {
  return `EXISTS (SELECT 1 FROM project_sites ps JOIN section_tree t ON t.section_id = ps.section_id
                  WHERE ps.project_id = p.id AND ${officeCond(o, params)})`
}

function mapped(user: AuthUser, params: Params) {
  const u = params.add(user.id)
  return `(NOT EXISTS (SELECT 1 FROM user_projects up WHERE up.user_id = ${u})
           OR EXISTS (SELECT 1 FROM user_projects up WHERE up.user_id = ${u} AND up.project_id = p.id))`
}

/**
 * Row-level scope for projects (alias `p`). Every query touching projects ANDs this in.
 *   ADMIN / HQ officer → everything
 *   OFFICER (EEE/ESE)  → projects executed by their division/circle, or with a site there
 *   ENGINEER (JEE/AEE) → projects with a site in their section/subdivision ┐ narrowed to mapped
 *   AGENCY             → projects awarded to their agency                  ┘ projects, if any
 */
export function projectScope(user: AuthUser, params: Params): string {
  switch (user.role) {
    case 'ADMIN':
      return 'TRUE'
    case 'AGENCY':
      return `(p.agency_id = ${params.add(user.agencyId)} AND ${mapped(user, params)})`
    case 'ENGINEER':
      return `(${sitesInOffice(user, params)} AND ${mapped(user, params)})`
    case 'OFFICER': {
      if (!hasOffice(user)) return 'TRUE'
      const own = user.divisionId
        ? `p.division_id = ${params.add(user.divisionId)}`
        : `EXISTS (SELECT 1 FROM divisions pd WHERE pd.id = p.division_id AND pd.circle_id = ${params.add(user.circleId)})`
      return `(${own} OR ${sitesInOffice(user, params)})`
    }
  }
}

/** Extra condition on a site row (alias s): engineers act only on sites in their area. */
export function siteScope(user: AuthUser, params: Params, s = 's'): string {
  if (user.role !== 'ENGINEER') return 'TRUE'
  return `EXISTS (SELECT 1 FROM section_tree t WHERE t.section_id = ${s}.section_id AND ${officeCond(user, params)})`
}

/** Base scope ignoring per-user mapping: which projects a user *could* be mapped to. */
export function baseScopeSql(u: { role: string; agencyId: string | null } & Office, params: Params): string {
  if (u.role === 'AGENCY') return `p.agency_id = ${params.add(u.agencyId)}`
  if (u.role === 'ENGINEER') return sitesInOffice(u, params)
  return 'FALSE'
}

/**
 * Who may manage a project: Admin, or the EEE of its executing division, the ESE
 * of that circle, or HQ. Used for plan revisions and (officers only) bill approval.
 */
export async function assertExecAuthority(req: FastifyRequest, db: pg.ClientBase, projectId: string, what: string) {
  const u = req.user
  if (u.role === 'ADMIN') return
  if (u.role !== 'OFFICER') throw forbidden()
  if (!u.divisionId && !u.circleId) return
  const ok = await one(
    `SELECT 1 FROM projects p JOIN divisions d ON d.id = p.division_id WHERE p.id = $1 AND (d.id = $2 OR d.circle_id = $3)`,
    [projectId, u.divisionId, u.circleId], db)
  if (!ok) throw forbidden(`Only the executing division’s EEE, its circle’s ESE or HQ can ${what}`)
}
