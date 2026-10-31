// Auth, office scoping, progress review and bills (run after `npm run db:reset`).
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { one, pool } from '../src/db.js'
import { buildApp } from '../src/server.js'
import { client } from './helpers.js'

let app: FastifyInstance
let api: ReturnType<typeof client>
const AGENCY = 'amit@shaktiinfra'
const GM = 'gm.projects'

before(async () => {
  app = await buildApp()
  await app.ready()
  api = client(app)
})
after(async () => {
  await app.close()
  await pool.end()
})

describe('auth', () => {
  it('rejects a wrong password with a generic message', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { login: 'admin', password: 'wrong' } })
    assert.equal(r.statusCode, 401)
    assert.match(r.json().message, /Invalid login ID or password/)
  })

  it('accepts post login ID, email or employee ID; refresh rotates the session', async () => {
    for (const id of ['GM.Projects', 'santhosh.kumar@sbpdcl.co.in', 'SB1002']) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { login: id, password: 'Sbpdcl@2026' } })
      assert.equal(r.statusCode, 200, id)
    }
    const r1 = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { login: 'ese@gaya', password: 'Sbpdcl@2026' } })
    const r2 = await app.inject({ method: 'POST', url: '/api/v1/auth/otp', payload: { challengeId: r1.json().challengeId, code: r1.json().devCode } })
    assert.equal(r2.json().user.officeName, 'Gaya circle')
    const cookie = r2.cookies.find((c) => c.name === 'sbpdcl_rt')!.value
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', cookies: { sbpdcl_rt: cookie } })).statusCode, 200)
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/refresh', cookies: { sbpdcl_rt: cookie } })).statusCode, 401, 'old refresh token revoked')
  })
})

describe('office scoping', () => {
  it('narrows from HQ → circle → division → section, and agencies see only their projects', async () => {
    const total = async (id: string) => (await api.call(id, 'GET', '/projects?pageSize=500')).json().total as number
    const [hq, circle, division, section] = [await total(GM), await total('ese@gaya'), await total('eee@sherghati'), await total('jee@dobhi-1')]
    assert.ok(hq > circle && circle > division && division >= section, `${hq} > ${circle} > ${division} >= ${section}`)
    const sec = (await api.call('jee@dobhi-1', 'GET', '/sites')).json() as { section: string; projectId: string }[]
    const mine = new Set(sec.filter((s) => s.section === 'Dobhi-1').map((s) => s.projectId))
    assert.equal(mine.size, section, 'JEE sees exactly the projects with a site in Dobhi-1')
    const own = (await api.call(AGENCY, 'GET', '/projects?pageSize=500')).json()
    assert.ok(own.items.every((p: { agencyName: string }) => p.agencyName === 'Shakti Infra Services'))
  })
})

describe('dashboard', () => {
  it('loads for every role and office level', async () => {
    for (const id of [GM, 'ese@gaya', 'eee@sherghati', 'aee@sherghati', 'jee@dobhi-1', AGENCY, 'admin']) {
      const r = await api.call(id, 'GET', '/dashboard')
      assert.equal(r.statusCode, 200, `${id}: ${r.body.slice(0, 200)}`)
    }
  })
})

describe('progress: agency → engineer', () => {
  it('only the site’s engineer can review; approval moves site progress', async () => {
    const t = await one<{ projectId: string; siteId: string; milestoneId: string; progress: number; lat: number; lng: number; section: string; subdivision: string }>(
      `SELECT p.id AS "projectId", st.id AS "siteId", sp.milestone_id AS "milestoneId", sp.progress, st.lat, st.lng, tr.section, tr.subdivision
       FROM site_progress sp JOIN project_sites st ON st.id = sp.site_id JOIN projects p ON p.id = st.project_id
       JOIN agencies a ON a.id = p.agency_id JOIN section_tree tr ON tr.section_id = st.section_id
       WHERE a.name = 'Shakti Infra Services' AND sp.progress < 90
         AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.site_id = st.id AND s.milestone_id = sp.milestone_id AND s.status IN ('SUBMITTED','RETURNED'))
       ORDER BY sp.progress LIMIT 1`)
    assert.ok(t)
    const jee = `jee@${t.section.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    const otherJee = t.section === 'Dobhi-1' ? 'jee@bhabhua-1' : 'jee@dobhi-1'

    const up = await api.upload(AGENCY, '/media', { projectId: t.projectId, siteId: t.siteId, lat: String(t.lat), lng: String(t.lng) }, randomBytes(4000), 'image/jpeg', 'site.jpg')
    assert.equal(up.statusCode, 201, up.body)
    const sub = await api.call(AGENCY, 'POST', '/submissions', {
      projectId: t.projectId, siteId: t.siteId, milestoneId: t.milestoneId, reportedProgress: t.progress + 10, remarks: 'Automated test: 10 poles erected.', mediaIds: [up.json().id],
    })
    assert.equal(sub.statusCode, 201, sub.body)
    const id = sub.json().id

    assert.equal((await api.call(otherJee, 'GET', `/submissions/${id}`)).statusCode, 404, 'engineer of another section cannot see it')
    assert.equal((await api.call(GM, 'POST', `/submissions/${id}/transition`, { to: 'APPROVED', version: 1, reviewMode: 'DESK' })).statusCode, 403, 'officers do not approve progress')
    const d = (await api.call(jee, 'GET', `/submissions/${id}`)).json()
    assert.equal(d.geoMatch, true)
    assert.deepEqual(d.allowedActions.sort(), ['APPROVED', 'REJECTED', 'RETURNED'])
    assert.equal((await api.call(jee, 'POST', `/submissions/${id}/transition`, { to: 'APPROVED', version: 1 })).statusCode, 400, 'must say site visit or desk')
    assert.equal((await api.call(jee, 'POST', `/submissions/${id}/transition`, { to: 'APPROVED', version: 1, reviewMode: 'SITE_VISIT' })).statusCode, 200)
    const sp = await one<{ progress: number }>(`SELECT progress FROM site_progress WHERE site_id = $1 AND milestone_id = $2`, [t.siteId, t.milestoneId])
    assert.equal(sp!.progress, t.progress + 10)
  })
})

describe('bills: agency → officer → admin', () => {
  it('enforces who approves and who disburses, and updates spent', async () => {
    const p = await one<{ id: string; division: string; awarded: number; workDone: number; approved: number }>(
      `SELECT p.id, d.name AS division, p.awarded_cr * 1e7 AS awarded, p.awarded_cr * 1e7 * m.physical / 100 AS "workDone",
              COALESCE((SELECT SUM(amount_approved) FROM bills WHERE project_id = p.id AND status IN ('APPROVED','PAID')), 0) AS approved
       FROM projects p JOIN agencies a ON a.id = p.agency_id JOIN divisions d ON d.id = p.division_id JOIN project_metrics m ON m.project_id = p.id
       WHERE a.name = 'Shakti Infra Services' AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.project_id = p.id AND b.status = 'SUBMITTED')
       ORDER BY p.awarded_cr * m.physical / 100 - COALESCE((SELECT SUM(amount_claimed) FROM bills WHERE project_id = p.id AND status <> 'REJECTED'), 0) * 1e-7 DESC LIMIT 1`)
    assert.ok(p)
    const eee = `eee@${p.division.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    const otherEee = p.division === 'Bhabhua' ? 'eee@sherghati' : 'eee@bhabhua'

    const doc = await api.upload(AGENCY, '/media', { projectId: p.id }, Buffer.from(`%PDF-1.4 test ${randomBytes(8).toString('hex')}`), 'application/pdf', 'invoice.pdf')
    assert.equal(doc.statusCode, 201, doc.body)
    const tooMuch = await api.call(AGENCY, 'POST', '/bills', { projectId: p.id, agencyBillNo: 'T-1', billDate: '2026-10-01', description: 'Test bill above awarded value', amountClaimed: p.awarded + 1, documentIds: [doc.json().id] })
    assert.equal(tooMuch.statusCode, 400, 'cannot bill above awarded value')

    const claim = 150000
    const bill = await api.call(AGENCY, 'POST', '/bills', { projectId: p.id, agencyBillNo: `T-${Date.now()}`, billDate: '2026-10-01', description: 'Test RA bill for stringing work', amountClaimed: claim, documentIds: [doc.json().id] })
    assert.equal(bill.statusCode, 201, bill.body)
    const id = bill.json().id

    assert.equal((await api.call('admin', 'POST', `/bills/${id}/transition`, { to: 'PAID', version: 1, paymentRef: 'UTR1', paidOn: '2026-10-02' })).statusCode, 403, 'admin cannot pay an unapproved bill')
    const other = await api.call(otherEee, 'POST', `/bills/${id}/transition`, { to: 'APPROVED', version: 1 })
    assert.ok([403, 404].includes(other.statusCode), 'EEE of another division cannot approve')
    const approve = await api.call(eee, 'POST', `/bills/${id}/transition`, { to: 'APPROVED', version: 1, amountApproved: 140000, remark: 'Approved after deduction of 10,000 for pending earthing work' })
    assert.equal(approve.statusCode, 200, approve.body)
    assert.equal((await api.call('admin', 'POST', `/bills/${id}/transition`, { to: 'PAID', version: 2, amountPaid: 150000, paymentRef: 'UTR1', paidOn: '2026-10-02' })).statusCode, 400, 'cannot pay more than approved')
    assert.equal((await api.call('admin', 'POST', `/bills/${id}/transition`, { to: 'PAID', version: 2, paymentRef: 'UTR123456', paidOn: '2026-10-02' })).statusCode, 200)
    const b = await one<{ status: string; paid: number }>(`SELECT status, amount_paid AS paid FROM bills WHERE id = $1`, [id])
    assert.deepEqual(b, { status: 'PAID', paid: 140000 })
    const trail = (await api.call(AGENCY, 'GET', `/bills/${id}`)).json().trail.map((e: { to: string }) => e.to)
    assert.deepEqual(trail, ['SUBMITTED', 'APPROVED', 'PAID'])
  })
})
