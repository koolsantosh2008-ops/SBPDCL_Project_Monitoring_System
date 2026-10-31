import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { one, Params, q, tx } from '../db.js'
import { authenticate, baseScopeSql, projectScope, requireRole } from '../lib/auth.js'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js'
import { hashPassword } from '../lib/password.js'
import { audit } from '../services/audit.js'
import { validateTemplate } from '../services/milestones.js'
import { USER_COLS, USER_FROM } from './auth.js'

const SchemeBody = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,16}$/),
  shortName: z.string().trim().min(2).max(24),
  projectPrefix: z.string().trim().toUpperCase().regex(/^[A-Z]{2,8}$/),
  name: z.string().trim().min(3),
  funding: z.enum(['CENTRAL', 'STATE', 'INTERNAL', 'OTHER']),
  nodalAgency: z.string().trim().optional().nullable(),
  description: z.string().trim().optional().nullable(),
  startYear: z.number().int().min(2000).max(2100).optional().nullable(),
  endYear: z.number().int().min(2000).max(2100).optional().nullable(),
  isActive: z.boolean().default(true),
})

const AgencyBody = z.object({
  name: z.string().trim().min(3),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z0-9]{13}$/, 'GSTIN must be 15 characters').optional().nullable(),
  contactPerson: z.string().trim().optional().nullable(),
  email: z.string().trim().toLowerCase().email().optional().nullable().or(z.literal('').transform(() => null)),
  phone: z.string().trim().optional().nullable(),
  address: z.string().trim().optional().nullable(),
  isActive: z.boolean().default(true),
})

const Office = z.object({
  level: z.enum(['HQ', 'CIRCLE', 'DIVISION', 'SUBDIVISION', 'SECTION']),
  id: z.number().int().optional().nullable(),
})

const UserBody = z.object({
  loginId: z.string().trim().toLowerCase().regex(/^[a-z0-9._@-]{3,64}$/, 'Login ID may use letters, digits and . _ @ -'),
  email: z.string().trim().toLowerCase().email().optional().nullable().or(z.literal('').transform(() => null)),
  employeeId: z.string().trim().optional().nullable(),
  name: z.string().trim().min(2),
  designation: z.string().trim().optional().nullable(),
  mobile: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number').optional().nullable().or(z.literal('').transform(() => null)),
  role: z.enum(['AGENCY', 'ENGINEER', 'OFFICER', 'ADMIN']),
  agencyId: z.string().uuid().optional().nullable(),
  office: Office.optional(),
  mfaEnabled: z.boolean().default(true),
  isActive: z.boolean().default(true),
})

const tempPassword = () => `Tmp-${randomBytes(6).toString('base64url')}9!`

/** Validates role ↔ office and returns the four office columns. */
function officeColumns(role: string, office: z.infer<typeof Office> | undefined) {
  const cols = { circle_id: null as number | null, division_id: null as number | null, subdivision_id: null as number | null, section_id: null as number | null }
  const level = office?.level ?? 'HQ'
  if (role === 'AGENCY' || role === 'ADMIN') return cols
  if (role === 'ENGINEER' && level !== 'SECTION' && level !== 'SUBDIVISION') throw badRequest('Engineers (JEE/AEE) belong to a section or subdivision')
  if (role === 'OFFICER' && (level === 'SECTION' || level === 'SUBDIVISION')) throw badRequest('Officers (EEE/ESE) belong to a division, circle or HQ')
  if (level !== 'HQ' && !office?.id) throw badRequest('Choose the office')
  if (level === 'CIRCLE') cols.circle_id = office!.id!
  if (level === 'DIVISION') cols.division_id = office!.id!
  if (level === 'SUBDIVISION') cols.subdivision_id = office!.id!
  if (level === 'SECTION') cols.section_id = office!.id!
  return cols
}

export default async function masterRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate)
  const admin = { preHandler: requireRole('ADMIN') }

  // ---------- Reference lists ----------
  // Full office tree: circle → division → subdivision → section
  app.get('/offices', async () =>
    q(`SELECT c.id, c.code, c.name,
              COALESCE((SELECT json_agg(json_build_object('id', d.id, 'name', d.name, 'subdivisions',
                 COALESCE((SELECT json_agg(json_build_object('id', sd.id, 'name', sd.name, 'sections',
                    COALESCE((SELECT json_agg(json_build_object('id', sec.id, 'name', sec.name) ORDER BY sec.name) FROM sections sec WHERE sec.subdivision_id = sd.id), '[]'))
                  ORDER BY sd.name) FROM subdivisions sd WHERE sd.division_id = d.id), '[]'))
               ORDER BY d.name) FROM divisions d WHERE d.circle_id = c.id), '[]') AS divisions
       FROM circles c ORDER BY c.name`),
  )
  app.get('/districts', async () => q(`SELECT id, name FROM districts ORDER BY name`))
  // ---------- Milestone templates (one per work category) ----------
  // Owned by HQ planning: editable by IT Cell or an HQ officer. Editing a template
  // affects only projects created afterwards; existing plans are copies.
  app.get('/categories', async (req) => {
    const { all } = z.object({ all: z.enum(['true', 'false']).optional() }).parse(req.query)
    return q(
      `SELECT c.id, c.name, c.description, c.milestones, c.is_active AS "isActive", c.updated_at AS "updatedAt",
              COALESCE(u.name, 'System') AS "updatedBy",
              (SELECT COUNT(*)::int FROM projects p WHERE p.category = c.name) AS "projectCount"
       FROM project_categories c LEFT JOIN users u ON u.id = c.updated_by
       ${all === 'true' ? '' : 'WHERE c.is_active'} ORDER BY c.name`,
    )
  })

  const TemplateBody = z.object({
    name: z.string().trim().min(3).max(80),
    description: z.string().trim().max(300).optional().nullable(),
    isActive: z.boolean().default(true),
    milestones: z.array(z.object({
      name: z.string().trim().min(2).max(120),
      weight: z.number().positive().max(100),
      startPct: z.number().min(0).max(100),
      endPct: z.number().min(0).max(100),
      criteria: z.string().trim().max(300).optional().nullable(),
    })).min(1).max(20),
  })
  const templateEditor = async (req: FastifyRequest) => {
    const u = req.user
    const hq = u.role === 'OFFICER' && !u.circleId && !u.divisionId
    if (u.role !== 'ADMIN' && !hq) throw forbidden('Only IT Cell or HQ (GM Projects) can edit milestone templates')
  }

  app.post('/categories', { preHandler: templateEditor }, async (req, reply) => {
    const b = TemplateBody.parse(req.body)
    const err = validateTemplate(b.milestones)
    if (err) throw badRequest(err)
    const r = await tx(async (c) => {
      if (await one(`SELECT 1 FROM project_categories WHERE lower(name) = lower($1)`, [b.name], c)) throw conflict(`A template named "${b.name}" already exists`)
      const row = await one<{ id: number }>(
        `INSERT INTO project_categories (name, description, milestones, is_active, updated_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [b.name, b.description ?? null, JSON.stringify(b.milestones), b.isActive, req.user.id], c)
      await audit(c, req, { action: 'template.create', entity: 'category', entityId: String(row!.id), after: b })
      return row
    })
    reply.code(201)
    return r
  })

  app.put('/categories/:id', { preHandler: templateEditor }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params)
    const b = TemplateBody.parse(req.body)
    const err = validateTemplate(b.milestones)
    if (err) throw badRequest(err)
    return tx(async (c) => {
      const before = await one<{ name: string }>(`SELECT name, description, milestones, is_active FROM project_categories WHERE id = $1 FOR UPDATE`, [id], c)
      if (!before) throw notFound('Template')
      if (b.name.toLowerCase() !== before.name.toLowerCase() && (await one(`SELECT 1 FROM project_categories WHERE lower(name) = lower($1)`, [b.name], c))) {
        throw conflict(`A template named "${b.name}" already exists`)
      }
      // Renaming cascades to projects.category (FK ON UPDATE CASCADE); their milestone plans are untouched.
      await q(`UPDATE project_categories SET name = $2, description = $3, milestones = $4, is_active = $5, updated_by = $6, updated_at = now() WHERE id = $1`,
        [id, b.name, b.description ?? null, JSON.stringify(b.milestones), b.isActive, req.user.id], c)
      await audit(c, req, { action: 'template.update', entity: 'category', entityId: String(id), before, after: b })
      return { ok: true }
    })
  })

  // ---------- Schemes ----------
  app.get('/schemes', async (req) => {
    const p = new Params()
    const scope = projectScope(req.user, p)
    return q(
      `SELECT s.id, s.code, s.short_name AS "shortName", s.project_prefix AS "projectPrefix", s.name, s.funding, s.nodal_agency AS "nodalAgency",
              s.description, s.start_year AS "startYear", s.end_year AS "endYear", s.is_active AS "isActive",
              COUNT(x.id)::int AS "projectCount",
              COALESCE(SUM(x.sanctioned_cr), 0) AS "sanctionedCr",
              COALESCE(SUM(x.awarded_cr), 0) AS "awardedCr",
              COALESCE(SUM(x.paid_cr), 0) AS "spentCr",
              COALESCE(ROUND(SUM(x.sanctioned_cr * x.physical) / NULLIF(SUM(x.sanctioned_cr), 0), 1), 0) AS physical,
              COALESCE(ROUND(SUM(x.sanctioned_cr * x.planned) / NULLIF(SUM(x.sanctioned_cr), 0), 1), 0) AS planned,
              COUNT(x.id) FILTER (WHERE x.status = 'DELAYED')::int AS delayed,
              COUNT(x.id) FILTER (WHERE x.status = 'COMPLETED')::int AS completed
       FROM schemes s
       LEFT JOIN (
         SELECT p.id, p.scheme_id, p.sanctioned_cr, p.awarded_cr, f.paid_cr, m.physical, m.planned, m.status
         FROM projects p JOIN project_metrics m ON m.project_id = p.id JOIN project_finance f ON f.project_id = p.id
         WHERE ${scope}
       ) x ON x.scheme_id = s.id
       GROUP BY s.id ORDER BY "sanctionedCr" DESC, s.code`,
      p.values,
    )
  })

  app.post('/schemes', admin, async (req, reply) => {
    const b = SchemeBody.parse(req.body)
    const row = await tx(async (c) => {
      if (await one(`SELECT 1 FROM schemes WHERE code = $1`, [b.code], c)) throw conflict(`Scheme code ${b.code} already exists`)
      const r = await one<{ id: number }>(
        `INSERT INTO schemes (code, short_name, project_prefix, name, funding, nodal_agency, description, start_year, end_year, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [b.code, b.shortName, b.projectPrefix, b.name, b.funding, b.nodalAgency, b.description, b.startYear, b.endYear, b.isActive],
        c,
      )
      await audit(c, req, { action: 'scheme.create', entity: 'scheme', entityId: String(r!.id), after: b })
      return r
    })
    reply.code(201)
    return row
  })

  // ---------- Agencies ----------
  app.get('/agencies', async (req) => {
    const p = new Params()
    const scope = projectScope(req.user, p)
    const own = req.user.role === 'AGENCY' ? `WHERE a.id = ${p.add(req.user.agencyId)}` : ''
    return q(
      `SELECT a.id, a.name, a.gstin, a.contact_person AS "contactPerson", a.email, a.phone, a.address, a.is_active AS "isActive",
              COUNT(x.id)::int AS "projectCount",
              COALESCE(SUM(x.awarded_cr), 0) AS "awardedCr",
              COALESCE(SUM(x.paid_cr), 0) AS "paidCr",
              COALESCE(ROUND(AVG(x.physical), 1), 0) AS "avgPhysical",
              COALESCE(ROUND(AVG(x.planned - x.physical), 1), 0) AS "avgSlippage",
              (SELECT COUNT(*) FROM submissions s JOIN projects sp ON sp.id = s.project_id
                WHERE sp.agency_id = a.id AND s.status IN ('RETURNED', 'REJECTED'))::int AS "returnedCount",
              (SELECT COUNT(*) FROM submissions s JOIN projects sp ON sp.id = s.project_id WHERE sp.agency_id = a.id AND s.source = 'FIELD')::int AS "submissionCount",
              (SELECT COUNT(*) FROM users u WHERE u.agency_id = a.id AND u.is_active)::int AS "userCount"
       FROM agencies a
       LEFT JOIN (
         SELECT p.id, p.agency_id, p.awarded_cr, f.paid_cr, m.physical, m.planned
         FROM projects p JOIN project_metrics m ON m.project_id = p.id JOIN project_finance f ON f.project_id = p.id
         WHERE ${scope}
       ) x ON x.agency_id = a.id
       ${own}
       GROUP BY a.id ORDER BY a.is_active DESC, a.name`,
      p.values,
    )
  })

  app.post('/agencies', admin, async (req, reply) => {
    const b = AgencyBody.parse(req.body)
    const row = await tx(async (c) => {
      if (await one(`SELECT 1 FROM agencies WHERE lower(name) = lower($1)`, [b.name], c)) throw conflict('An agency with this name already exists')
      if (b.gstin && (await one(`SELECT 1 FROM agencies WHERE gstin = $1`, [b.gstin], c))) throw conflict('An agency with this GSTIN already exists')
      const r = await one<{ id: string }>(
        `INSERT INTO agencies (name, gstin, contact_person, email, phone, address, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [b.name, b.gstin, b.contactPerson, b.email, b.phone, b.address, b.isActive],
        c,
      )
      await audit(c, req, { action: 'agency.create', entity: 'agency', entityId: r!.id, after: b })
      return r
    })
    reply.code(201)
    return row
  })

  app.patch('/agencies/:id', admin, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const b = AgencyBody.partial().parse(req.body)
    return tx(async (c) => {
      const before = await one(`SELECT * FROM agencies WHERE id = $1 FOR UPDATE`, [id], c)
      if (!before) throw notFound('Agency')
      await q(
        `UPDATE agencies SET name = COALESCE($2, name), gstin = COALESCE($3, gstin), contact_person = COALESCE($4, contact_person),
           email = COALESCE($5, email), phone = COALESCE($6, phone), address = COALESCE($7, address), is_active = COALESCE($8, is_active)
         WHERE id = $1`,
        [id, b.name, b.gstin, b.contactPerson, b.email, b.phone, b.address, b.isActive],
        c,
      )
      if (b.isActive === false) {
        await q(`UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE agency_id = $1)`, [id], c)
      }
      await audit(c, req, { action: 'agency.update', entity: 'agency', entityId: id, before, after: b })
      return { ok: true }
    })
  })

  // ---------- Users (admin) ----------
  app.get('/users', admin, async () =>
    q(`SELECT ${USER_COLS}, u.employee_id AS "employeeId", u.is_active AS "isActive",
              u.last_login_at AS "lastLoginAt", COALESCE(u.locked_until > now(), false) AS "isLocked",
              (SELECT COUNT(*)::int FROM user_projects up WHERE up.user_id = u.id) AS "mappedProjects"
       ${USER_FROM}
       ORDER BY array_position(ARRAY['ADMIN','OFFICER','ENGINEER','AGENCY']::user_role[], u.role), u.login_id`),
  )

  app.post('/users', admin, async (req, reply) => {
    const b = UserBody.parse(req.body)
    if (b.role === 'AGENCY' && !b.agencyId) throw badRequest('Choose the agency')
    const off = officeColumns(b.role, b.office)
    const temp = tempPassword()
    const row = await tx(async (c) => {
      if (await one(`SELECT 1 FROM users WHERE login_id = $1`, [b.loginId], c)) throw conflict(`Login ID ${b.loginId} is already taken`)
      if (b.email && (await one(`SELECT 1 FROM users WHERE email = $1`, [b.email], c))) throw conflict('A user with this email already exists')
      const r = await one<{ id: string }>(
        `INSERT INTO users (login_id, email, employee_id, name, designation, mobile, role, agency_id, circle_id, division_id, subdivision_id, section_id,
           mfa_enabled, is_active, password_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [b.loginId, b.email ?? null, b.employeeId ?? null, b.name, b.designation ?? null, b.mobile ?? null, b.role,
         b.role === 'AGENCY' ? b.agencyId : null, off.circle_id, off.division_id, off.subdivision_id, off.section_id,
         b.mfaEnabled, b.isActive, await hashPassword(temp)],
        c,
      )
      await audit(c, req, { action: 'user.create', entity: 'user', entityId: r!.id, after: { ...b } })
      return r
    })
    reply.code(201)
    // Shown once to the admin; never stored in plain text.
    return { id: row!.id, temporaryPassword: temp }
  })

  // Hand over a post-based account to a new holder (transfer), or edit details.
  app.patch('/users/:id', admin, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const b = UserBody.omit({ loginId: true, role: true, agencyId: true, office: true }).partial().parse(req.body)
    return tx(async (c) => {
      const before = await one<{ name: string }>(`SELECT name, mobile, designation, is_active, mfa_enabled FROM users WHERE id = $1 FOR UPDATE`, [id], c)
      if (!before) throw notFound('User')
      await q(
        `UPDATE users SET name = COALESCE($2, name), designation = COALESCE($3, designation), mobile = COALESCE($4, mobile),
           mfa_enabled = COALESCE($5, mfa_enabled), is_active = COALESCE($6, is_active), employee_id = COALESCE($7, employee_id),
           email = COALESCE($8, email)
         WHERE id = $1`,
        [id, b.name, b.designation, b.mobile, b.mfaEnabled, b.isActive, b.employeeId, b.email],
        c,
      )
      // A new holder (or deactivation) must not inherit the previous holder's sessions.
      if (b.isActive === false || (b.name && b.name !== before.name) || b.mobile) {
        await q(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id], c)
      }
      const handover = b.name && b.name !== before.name
      await audit(c, req, { action: handover ? 'user.handover' : 'user.update', entity: 'user', entityId: id, before, after: b })
      return { ok: true }
    })
  })

  app.post('/users/:id/reset-password', admin, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const temp = tempPassword()
    await tx(async (c) => {
      const r = await one(`UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1 RETURNING id`, [id, await hashPassword(temp)], c)
      if (!r) throw notFound('User')
      await q(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id], c)
      await audit(c, req, { action: 'user.reset_password', entity: 'user', entityId: id })
    })
    return { temporaryPassword: temp }
  })

  // ---------- Per-user project mapping (AGENCY / ENGINEER) ----------
  async function loadMappable(id: string) {
    const u = await one<{ role: string; agencyId: string | null; circleId: number | null; divisionId: number | null; subdivisionId: number | null; sectionId: number | null; name: string }>(
      `SELECT role, name, agency_id AS "agencyId", circle_id AS "circleId", division_id AS "divisionId",
              subdivision_id AS "subdivisionId", section_id AS "sectionId" FROM users WHERE id = $1`, [id])
    if (!u) throw notFound('User')
    if (u.role !== 'AGENCY' && u.role !== 'ENGINEER') throw badRequest('Project mapping applies only to agency and engineer users')
    return u
  }

  app.get('/users/:id/projects', admin, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const u = await loadMappable(id)
    const p = new Params()
    const uid = p.add(id)
    const candidates = await q<{ id: string; mapped: boolean }>(
      `SELECT p.id, p.code, p.name, s.short_name AS scheme,
              (SELECT COUNT(*)::int FROM project_sites ps WHERE ps.project_id = p.id) AS "siteCount",
              EXISTS (SELECT 1 FROM user_projects up WHERE up.user_id = ${uid} AND up.project_id = p.id) AS mapped
       FROM projects p JOIN schemes s ON s.id = p.scheme_id
       WHERE ${baseScopeSql(u, p)} ORDER BY p.code`,
      p.values,
    )
    return { restricted: candidates.some((c) => c.mapped), candidates }
  })

  app.put('/users/:id/projects', admin, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const { projectIds } = z.object({ projectIds: z.array(z.string().uuid()).max(1000) }).parse(req.body)
    const u = await loadMappable(id)
    return tx(async (c) => {
      if (projectIds.length) {
        const p = new Params()
        const ids = p.add(projectIds)
        const ok = await q(`SELECT p.id FROM projects p WHERE p.id = ANY(${ids}::uuid[]) AND ${baseScopeSql(u, p)}`, p.values, c)
        if (ok.length !== new Set(projectIds).size) throw badRequest(`Some projects are outside ${u.name}'s ${u.role === 'AGENCY' ? 'agency' : 'office area'}`)
      }
      const before = await q<{ projectId: string }>(`SELECT project_id AS "projectId" FROM user_projects WHERE user_id = $1`, [id], c)
      await q(`DELETE FROM user_projects WHERE user_id = $1`, [id], c)
      for (const pid of new Set(projectIds)) {
        await q(`INSERT INTO user_projects (user_id, project_id, granted_by) VALUES ($1,$2,$3)`, [id, pid, req.user.id], c)
      }
      await audit(c, req, { action: 'user.map_projects', entity: 'user', entityId: id, before: before.map((b) => b.projectId), after: projectIds })
      return { restricted: projectIds.length > 0, count: new Set(projectIds).size }
    })
  })

  // ---------- Audit log (admin) ----------
  app.get('/audit', admin, async (req) => {
    const f = z.object({ entity: z.string().optional(), entityId: z.string().optional(), limit: z.coerce.number().max(500).default(100) }).parse(req.query)
    const p = new Params()
    const where = ['TRUE']
    if (f.entity) where.push(`l.entity = ${p.add(f.entity)}`)
    if (f.entityId) where.push(`l.entity_id = ${p.add(f.entityId)}`)
    return q(
      `SELECT l.id, l.at, l.action, l.entity, l.entity_id AS "entityId", l.actor_role AS "actorRole", COALESCE(l.actor_name, u.name) AS "actorName", u.login_id AS "actorLogin", l.ip
       FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id
       WHERE ${where.join(' AND ')} ORDER BY l.at DESC LIMIT ${p.add(f.limit)}`,
      p.values,
    )
  })
}
