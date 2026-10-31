import type { FastifyInstance, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { one, Params, q, tx } from '../db.js'
import { assertExecAuthority, authenticate, projectScope, requireRole } from '../lib/auth.js'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js'
import type { Role } from '../lib/types.js'
import { audit } from '../services/audit.js'
import { listMedia } from '../services/media.js'
import { loadScopedProject } from './projects.js'

// Bills: agency submits → engineer (JEE/AEE of the project's sites) verifies →
// officer (EEE/ESE) approves → admin disburses.
type BillStatus = 'SUBMITTED' | 'VERIFIED' | 'RETURNED' | 'APPROVED' | 'REJECTED' | 'PAID'
const STATUSES = ['SUBMITTED', 'VERIFIED', 'RETURNED', 'APPROVED', 'REJECTED', 'PAID'] as const

const RULES: { to: BillStatus; from: BillStatus[]; role: Role; remarkRequired?: boolean }[] = [
  { to: 'VERIFIED', from: ['SUBMITTED'], role: 'ENGINEER' },
  { to: 'RETURNED', from: ['SUBMITTED'], role: 'ENGINEER', remarkRequired: true },
  { to: 'APPROVED', from: ['VERIFIED'], role: 'OFFICER' },
  { to: 'RETURNED', from: ['VERIFIED'], role: 'OFFICER', remarkRequired: true },
  { to: 'REJECTED', from: ['VERIFIED'], role: 'OFFICER', remarkRequired: true },
  { to: 'SUBMITTED', from: ['RETURNED'], role: 'AGENCY' },
  { to: 'PAID', from: ['APPROVED'], role: 'ADMIN' },
]
const allowed = (role: Role, from: BillStatus) => RULES.filter((r) => r.role === role && r.from.includes(from)).map((r) => r.to)

const COLS = `
  b.id, b.ref, b.status, b.version, b.agency_bill_no AS "agencyBillNo", b.bill_date AS "billDate",
  b.period_from AS "periodFrom", b.period_to AS "periodTo", b.description, b.source,
  b.amount_claimed AS "amountClaimed", b.amount_verified AS "amountVerified", b.amount_approved AS "amountApproved", b.amount_paid AS "amountPaid",
  b.payment_ref AS "paymentRef", b.paid_on AS "paidOn", b.submitted_at AS "submittedAt", b.updated_at AS "updatedAt",
  p.id AS "projectId", p.code AS "projectCode", p.name AS "projectName", sc.short_name AS scheme,
  a.name AS "agencyName", dv.name AS division, u.name AS "submittedBy",
  (SELECT COUNT(*)::int FROM media x WHERE x.bill_id = b.id) AS "documentCount"`
const FROM = `
  FROM bills b
  JOIN projects p ON p.id = b.project_id
  JOIN schemes sc ON sc.id = p.scheme_id
  JOIN agencies a ON a.id = p.agency_id
  JOIN divisions dv ON dv.id = p.division_id
  JOIN users u ON u.id = b.submitted_by`

/** Money context for a project (₹ rupees): what has been done, approved, paid and is still under review. */
async function finance(db: pg.ClientBase | undefined, projectId: string, excludeBillId?: string) {
  return (await one<{ awarded: number; workDone: number; approved: number; paid: number; inReview: number; physical: number }>(
    `SELECT p.awarded_cr * 1e7 AS awarded, ROUND(p.awarded_cr * 1e7 * m.physical / 100, 2) AS "workDone", m.physical,
            COALESCE((SELECT SUM(amount_approved) FROM bills WHERE project_id = p.id AND status IN ('APPROVED','PAID') AND id IS DISTINCT FROM $2), 0) AS approved,
            COALESCE((SELECT SUM(amount_paid) FROM bills WHERE project_id = p.id AND status = 'PAID'), 0) AS paid,
            COALESCE((SELECT SUM(COALESCE(amount_verified, amount_claimed)) FROM bills
                      WHERE project_id = p.id AND status::text IN ('SUBMITTED','VERIFIED') AND id IS DISTINCT FROM $2), 0) AS "inReview"
     FROM projects p JOIN project_metrics m ON m.project_id = p.id WHERE p.id = $1`,
    [projectId, excludeBillId ?? null],
    db,
  ))!
}

/** A new or resubmitted claim must fit within the awarded value, counting bills still under review. */
async function checkClaimHeadroom(db: pg.ClientBase, projectId: string, amount: number, billId?: string) {
  const fin = await finance(db, projectId, billId)
  const left = fin.awarded - fin.approved - fin.inReview
  if (amount > left + 1) {
    throw badRequest(`This claim exceeds what is left of the awarded value: ₹${(Math.max(0, left) / 1e5).toFixed(2)} lakh remaining after approved bills and bills under review`, 'EXCEEDS_AWARDED')
  }
}

async function attachDocs(c: pg.PoolClient, req: FastifyRequest, billId: string, projectId: string, ids: string[]) {
  if (!ids.length) return
  const r = await q(
    `UPDATE media SET bill_id = $1 WHERE id = ANY($2::uuid[]) AND uploaded_by = $3 AND project_id = $4
       AND bill_id IS NULL AND submission_id IS NULL AND inspection_id IS NULL RETURNING id`,
    [billId, ids, req.user.id, projectId], c)
  if (r.length !== ids.length) throw badRequest('Some documents are invalid or already attached elsewhere')
}

export default async function billRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate)

  app.get('/bills', async (req) => {
    const f = z.object({
      status: z.string().optional().transform((v) => (v ? v.split(',') : undefined)).pipe(z.array(z.enum(STATUSES)).optional()),
      projectId: z.string().uuid().optional(),
      limit: z.coerce.number().int().min(1).max(500).default(200),
    }).parse(req.query)
    const p = new Params()
    const where = [projectScope(req.user, p)]
    if (f.status) where.push(`b.status = ANY(${p.add(f.status)}::bill_status[])`)
    if (f.projectId) where.push(`p.id = ${p.add(f.projectId)}`)
    return q(`SELECT ${COLS} ${FROM} WHERE ${where.join(' AND ')} ORDER BY b.submitted_at DESC LIMIT ${f.limit}`, p.values)
  })

  app.get('/bills/counts', async (req) => {
    const p = new Params()
    const rows = await q<{ status: BillStatus; n: number }>(
      `SELECT b.status, COUNT(*)::int AS n FROM bills b JOIN projects p ON p.id = b.project_id WHERE ${projectScope(req.user, p)} GROUP BY b.status`, p.values)
    return Object.fromEntries(STATUSES.map((s) => [s, rows.find((r) => r.status === s)?.n ?? 0]))
  })

  app.get('/bills/:id', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const p = new Params()
    const idp = p.add(id)
    const b = await one<{ id: string; status: BillStatus; projectId: string }>(`SELECT ${COLS} ${FROM} WHERE b.id = ${idp} AND ${projectScope(req.user, p)}`, p.values)
    if (!b) throw notFound('Bill')
    const [trail, documents, fin] = await Promise.all([
      q(`SELECT e.at, e.from_status AS "from", e.to_status AS "to", e.amount, e.remark, COALESCE(e.actor_name, u.name) AS by, u.designation, u.login_id AS "loginId"
         FROM bill_events e JOIN users u ON u.id = e.actor_id WHERE e.bill_id = $1 ORDER BY e.at`, [id]),
      listMedia(app, 'bill_id = $1', [id]),
      finance(undefined, b.projectId, id),
    ])
    return { ...b, trail, documents, finance: fin, allowedActions: allowed(req.user.role, b.status) }
  })

  app.post('/bills', { preHandler: requireRole('AGENCY') }, async (req, reply) => {
    const b = z.object({
      projectId: z.string().uuid(),
      agencyBillNo: z.string().trim().min(1).max(60),
      billDate: z.string().date(),
      periodFrom: z.string().date().optional().nullable(),
      periodTo: z.string().date().optional().nullable(),
      description: z.string().trim().min(10).max(2000),
      amountClaimed: z.number().positive().max(1e11),
      documentIds: z.array(z.string().uuid()).min(1, 'Attach the bill / invoice and measurement sheet').max(10),
    }).parse(req.body)
    if (b.billDate > new Date().toISOString().slice(0, 10)) throw badRequest('Bill date cannot be in the future')
    if (b.periodFrom && b.periodTo && b.periodTo < b.periodFrom) throw badRequest('Bill period ends before it starts')
    const created = await tx(async (c) => {
      const project = await loadScopedProject(req, b.projectId, c)
      if (await one(`SELECT 1 FROM bills WHERE project_id = $1 AND agency_bill_no = $2`, [b.projectId, b.agencyBillNo], c)) {
        throw conflict(`Bill number ${b.agencyBillNo} was already submitted for this project`)
      }
      await checkClaimHeadroom(c, b.projectId, b.amountClaimed)
      const r = await one<{ id: string; ref: string }>(
        `INSERT INTO bills (project_id, agency_bill_no, bill_date, period_from, period_to, description, amount_claimed, submitted_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, ref`,
        [b.projectId, b.agencyBillNo, b.billDate, b.periodFrom ?? null, b.periodTo ?? null, b.description, b.amountClaimed, req.user.id], c)
      await attachDocs(c, req, r!.id, b.projectId, b.documentIds)
      await q(`INSERT INTO bill_events (bill_id, to_status, actor_id, actor_name, amount) VALUES ($1,'SUBMITTED',$2,$3,$4)`, [r!.id, req.user.id, req.user.name, b.amountClaimed], c)
      await audit(c, req, { action: 'bill.submit', entity: 'bill', entityId: r!.id, after: { ...b, project: project.code } })
      return r
    })
    reply.code(201)
    return created
  })

  app.post('/bills/:id/transition', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const body = z.object({
      to: z.enum(STATUSES),
      version: z.number().int(),
      remark: z.string().trim().max(2000).optional(),
      amountVerified: z.number().positive().optional(),
      amountApproved: z.number().positive().optional(),
      amountPaid: z.number().positive().optional(),
      paymentRef: z.string().trim().min(3).max(60).optional(),
      paidOn: z.string().date().optional(),
      amountClaimed: z.number().positive().optional(),
      description: z.string().trim().min(10).max(2000).optional(),
      documentIds: z.array(z.string().uuid()).max(10).optional(),
    }).parse(req.body)

    return tx(async (c) => {
      const p = new Params()
      const idp = p.add(id)
      const b = await one<{ id: string; status: BillStatus; version: number; projectId: string; amountClaimed: number; amountVerified: number | null; amountApproved: number | null }>(
        `SELECT b.id, b.status, b.version, b.project_id AS "projectId", b.amount_claimed AS "amountClaimed",
                b.amount_verified AS "amountVerified", b.amount_approved AS "amountApproved"
         FROM bills b JOIN projects p ON p.id = b.project_id WHERE b.id = ${idp} AND ${projectScope(req.user, p)} FOR UPDATE OF b`, p.values, c)
      if (!b) throw notFound('Bill')
      const rule = RULES.find((r) => r.to === body.to && r.from.includes(b.status) && r.role === req.user.role)
      if (!rule) throw forbidden(`A ${req.user.role.toLowerCase()} cannot move a bill from ${b.status} to ${body.to}`)
      if (rule.remarkRequired && (body.remark ?? '').length < 5) throw badRequest('A remark (min 5 characters) is required', 'REMARK_REQUIRED')
      if (b.version !== body.version) throw conflict('This bill was changed by someone else. Reload and try again.', 'STALE_VERSION')
      if (req.user.role === 'OFFICER') await assertExecAuthority(req, c, b.projectId, 'decide this bill')

      const sets = ['status = $2', 'version = version + 1', 'updated_at = now()']
      const vals: unknown[] = [id, body.to]
      const add = (sql: string, v: unknown) => { vals.push(v); sets.push(sql.replace('?', `$${vals.length}`)) }
      let amount: number | null = null

      // Engineer and officer both check against the value of approved work.
      const checkWorkDone = async (amt: number) => {
        const fin = await finance(c, b.projectId, id)
        if (fin.approved + amt > fin.awarded) throw badRequest(`This would exceed the awarded value (₹${(fin.awarded / 1e7).toFixed(2)} Cr)`)
        if (fin.approved + amt > fin.workDone + 1 && (body.remark ?? '').length < 10) {
          throw badRequest(`Total would exceed the value of approved work (₹${(fin.workDone / 1e5).toFixed(2)} lakh at ${fin.physical}% physical). Add a remark of at least 10 characters to justify.`, 'EXCEEDS_WORK_DONE')
        }
      }
      if (body.to === 'VERIFIED') {
        amount = body.amountVerified ?? b.amountClaimed
        if (amount > b.amountClaimed) throw badRequest('Verified amount cannot exceed the claimed amount')
        await checkWorkDone(amount)
        add('amount_verified = ?', amount)
        add('verified_by = ?', req.user.id)
        sets.push('verified_at = now()')
      }
      if (body.to === 'APPROVED') {
        amount = body.amountApproved ?? b.amountVerified ?? b.amountClaimed
        if (amount > (b.amountVerified ?? b.amountClaimed)) throw badRequest('Approved amount cannot exceed the amount verified by the engineer')
        await checkWorkDone(amount)
        add('amount_approved = ?', amount)
        add('approved_by = ?', req.user.id)
        sets.push('approved_at = now()')
      }
      if (body.to === 'PAID') {
        if (!body.paymentRef || !body.paidOn) throw badRequest('Payment reference and payment date are required')
        if (body.paidOn > new Date().toISOString().slice(0, 10)) throw badRequest('Payment date cannot be in the future')
        amount = body.amountPaid ?? b.amountApproved!
        if (amount > b.amountApproved!) throw badRequest('Cannot disburse more than the officer approved')
        add('amount_paid = ?', amount)
        add('payment_ref = ?', body.paymentRef)
        add('paid_on = ?', body.paidOn)
        add('paid_by = ?', req.user.id)
        sets.push('paid_at = now()')
      }
      if (body.to === 'SUBMITTED') {
        amount = body.amountClaimed ?? b.amountClaimed
        await checkClaimHeadroom(c, b.projectId, amount, id)
        add('amount_claimed = ?', amount)
        sets.push('amount_verified = NULL', 'verified_by = NULL', 'verified_at = NULL')
        if (body.description) add('description = ?', body.description)
        add('submitted_at = ?', new Date())
        if (body.documentIds?.length) await attachDocs(c, req, id, b.projectId, body.documentIds)
      }

      await q(`UPDATE bills SET ${sets.join(', ')} WHERE id = $1`, vals, c)
      await q(`INSERT INTO bill_events (bill_id, from_status, to_status, actor_id, actor_name, amount, remark) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, b.status, body.to, req.user.id, req.user.name, amount, body.remark ?? null], c)
      await audit(c, req, { action: `bill.${body.to.toLowerCase()}`, entity: 'bill', entityId: id, before: { status: b.status }, after: { status: body.to, amount, remark: body.remark, paymentRef: body.paymentRef } })
      return { ok: true, status: body.to }
    })
  })
}
