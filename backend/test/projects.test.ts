// Project creation with sites, Excel import, per-user mapping (run after `npm run db:reset`).
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import { one, pool } from '../src/db.js'
import { buildApp } from '../src/server.js'
import { client } from './helpers.js'

let app: FastifyInstance
let api: ReturnType<typeof client>

before(async () => {
  app = await buildApp()
  await app.ready()
  api = client(app)
})
after(async () => {
  await app.close()
  await pool.end()
})

const refs = async () =>
  (await one<{ schemeId: number; sherghati: number; bhabhua: number; dobhi1: number; bhabhuaSec: number; gaya: number; agencyId: string }>(
    `SELECT (SELECT id FROM schemes WHERE code = 'MKVSY') AS "schemeId",
            (SELECT id FROM divisions WHERE name = 'Sherghati') AS sherghati,
            (SELECT id FROM divisions WHERE name = 'Bhabhua') AS bhabhua,
            (SELECT section_id FROM section_tree WHERE section = 'Dobhi-1') AS dobhi1,
            (SELECT section_id FROM section_tree WHERE section = 'Bhabhua-1') AS "bhabhuaSec",
            (SELECT id FROM districts WHERE name = 'Gaya') AS gaya,
            (SELECT id FROM agencies WHERE name = 'Shakti Infra Services') AS "agencyId"`))!

describe('creating a project with sites', () => {
  it('lets the executing EEE create it; blocks IT Cell, other divisions and out-of-circle sites', async () => {
    const r = await refs()
    const body = {
      name: 'Test agricultural connections – Dobhi', category: 'Agricultural Connections', schemeId: r.schemeId, divisionId: r.sherghati, agencyId: r.agencyId,
      sanctionedCr: 3.2, awardedCr: 2.95, startDate: '2026-11-01', targetDate: '2027-08-31',
      sites: [
        { name: 'Kesari', sectionId: r.dobhi1, districtId: r.gaya, lat: 24.42, lng: 84.92 },
        { name: 'Pipra', sectionId: r.dobhi1, districtId: r.gaya, lat: 24.44, lng: 84.95, weight: 2 },
      ],
      milestones: [
        { name: 'Applicant survey', weight: 20, plannedStart: '2026-11-01', plannedEnd: '2026-12-31' },
        { name: 'Connections', weight: 80, plannedStart: '2026-12-01', plannedEnd: '2027-08-31' },
      ],
    }
    assert.equal((await api.call('admin', 'POST', '/projects', body)).statusCode, 403, 'IT Cell cannot create projects')
    assert.equal((await api.call('eee@bhabhua', 'POST', '/projects', body)).statusCode, 403, 'other division’s EEE')
    const outside = await api.call('ese@gaya', 'POST', '/projects', { ...body, sites: [{ ...body.sites[0], sectionId: r.bhabhuaSec }] })
    assert.equal(outside.statusCode, 400)
    assert.match(outside.json().message, /outside/)

    const ok = await api.call('eee@sherghati', 'POST', '/projects', body)
    assert.equal(ok.statusCode, 201, ok.body)
    assert.match(ok.json().code, /^MKVSY-26-\d{3}$/)
    const d = (await api.call('jee@dobhi-1', 'GET', `/projects/${ok.json().id}`)).json()
    assert.equal(d.sites.length, 2, 'the section JEE sees the new project and its sites')
  })
})

describe('Excel import (Projects + Sites sheets)', () => {
  it('previews errors without saving, then imports with opening progress and payments', async () => {
    const tpl = await api.call('eee@sherghati', 'GET', '/projects/import/template')
    assert.equal(tpl.statusCode, 200)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(tpl.rawPayload as unknown as ArrayBuffer)
    const P = wb.getWorksheet('Projects')!
    const S = wb.getWorksheet('Sites')!
    P.getRow(2).values = ['P1', 'Imported feeder – Imamganj', 'RDSS', 'Feeder Separation', 'Gaya / Sherghati', 'Shakti Infra Services', 'LOA/9', '01-04-2025', 6, 5.4, 1.2, '15-04-2025', '31-03-2027', '']
    P.getRow(3).values = ['P2', 'Broken project', 'NOPE', 'Feeder Separation', 'Gaya / Sherghati', 'Unknown Co', '', '', 'abc', 2, '', '15-04-2025', '31-03-2027', '']
    S.getRow(2).values = ['P1', 'Kothi', 'Gaya / Sherghati / Imamganj / Imamganj-1', 'Gaya', 24.35, 84.59, 60, 1]
    S.getRow(3).values = ['P1', 'Raniganj', 'Gaya / Sherghati / Imamganj / Imamganj-2', 'Gaya', 24.33, 84.61, 20, 1]
    S.getRow(4).values = ['P2', 'Nowhere', 'Bad section', 'Gaya', 24.3, 84.6, '', '']
    const preview = await api.upload('eee@sherghati', '/projects/import?commit=false', {}, Buffer.from(await wb.xlsx.writeBuffer()), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'import.xlsx')
    assert.equal(preview.statusCode, 200, preview.body)
    const pv = preview.json()
    assert.equal(pv.valid, 1)
    assert.equal(pv.failed, 1)
    assert.ok(pv.rows[1].errors.some((e: string) => e.includes('Unknown scheme')))
    assert.ok(pv.rows[1].errors.some((e: string) => e.includes('unknown section')))
    assert.equal(await one(`SELECT 1 FROM projects WHERE name = 'Imported feeder – Imamganj'`), undefined, 'preview saves nothing')

    P.getRow(3).values = []
    S.getRow(4).values = []
    const done = await api.upload('eee@sherghati', '/projects/import?commit=true', {}, Buffer.from(await wb.xlsx.writeBuffer()), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'import.xlsx')
    assert.equal(done.statusCode, 200, done.body)
    const m = await one<{ physical: number; paid: number; sites: number }>(
      `SELECT pm.physical, f.paid_cr AS paid, (SELECT COUNT(*)::int FROM project_sites WHERE project_id = p.id) AS sites
       FROM projects p JOIN project_metrics pm ON pm.project_id = p.id JOIN project_finance f ON f.project_id = p.id WHERE p.name = 'Imported feeder – Imamganj'`)
    assert.deepEqual(m, { physical: 40, paid: 1.2, sites: 2 }, 'equal-share sites at 60% and 20% → 40%; paid becomes spent')
  })
})

describe('per-user project mapping', () => {
  it('narrows an agency user to mapped projects, only within their agency', async () => {
    const amit = (await one<{ id: string }>(`SELECT id FROM users WHERE login_id = 'amit@shaktiinfra'`))!.id
    const all = (await api.call('amit@shaktiinfra', 'GET', '/projects?pageSize=500')).json()
    const foreign = (await one<{ id: string }>(`SELECT p.id FROM projects p JOIN agencies a ON a.id = p.agency_id WHERE a.name <> 'Shakti Infra Services' LIMIT 1`))!.id
    assert.equal((await api.call('admin', 'PUT', `/users/${amit}/projects`, { projectIds: [foreign] })).statusCode, 400)
    assert.equal((await api.call('admin', 'PUT', `/users/${amit}/projects`, { projectIds: [all.items[0].id] })).statusCode, 200)
    assert.equal((await api.call('amit@shaktiinfra', 'GET', '/projects?pageSize=500')).json().total, 1)
    await api.call('admin', 'PUT', `/users/${amit}/projects`, { projectIds: [] })
    assert.equal((await api.call('amit@shaktiinfra', 'GET', '/projects?pageSize=500')).json().total, all.total)
  })
})
