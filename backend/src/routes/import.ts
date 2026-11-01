import type { FastifyInstance } from 'fastify'
import ExcelJS from 'exceljs'
import { z, ZodError } from 'zod'
import { pool, q } from '../db.js'
import { authenticate, requireRole } from '../lib/auth.js'
import { AppError, badRequest } from '../lib/errors.js'
import { planMilestones, type TemplateItem } from '../services/milestones.js'
import { createProject, ProjectInput } from '../services/projects.js'

const MAX_PROJECTS = 300
const MAX_BYTES = 5 * 1024 * 1024

interface Col { key: string; header: string; required?: boolean; width: number; note?: string; date?: boolean; list?: string }

const PROJECT_COLS: Col[] = [
  { key: 'ref', header: 'Project ref', required: true, width: 12, note: 'Any short label (P1, P2…). Links the Sites sheet to this project.' },
  { key: 'name', header: 'Project name', required: true, width: 38 },
  { key: 'scheme', header: 'Scheme', required: true, width: 14, list: 'Schemes' },
  { key: 'category', header: 'Category', required: true, width: 24, list: 'Categories', note: 'Decides the standard milestones' },
  { key: 'division', header: 'Executing division', required: true, width: 30, list: 'Divisions', note: 'Circle / Division of the EEE executing the work' },
  { key: 'agency', header: 'Agency', required: true, width: 30, list: 'Agencies', note: 'Must already be registered by IT Cell' },
  { key: 'loaNumber', header: 'LOA number', required: true, width: 20 },
  { key: 'loaDate', header: 'LOA date', required: true, width: 12, date: true },
  { key: 'sanctionedCr', header: 'Sanctioned cost (₹ Cr)', required: true, width: 14 },
  { key: 'awardedCr', header: 'Awarded value (₹ Cr)', required: true, width: 14, note: 'LOA contract value' },
  { key: 'paidCr', header: 'Paid to agency so far (₹ Cr)', width: 16, note: 'For running works. Recorded as an opening disbursed bill.' },
  { key: 'startDate', header: 'Start date', required: true, width: 12, date: true },
  { key: 'targetDate', header: 'Target date', required: true, width: 12, date: true },
  { key: 'code', header: 'Existing project code', width: 18, note: 'Leave blank to auto-generate (e.g. RDSS-26-014)' },
]

const SITE_COLS: Col[] = [
  { key: 'ref', header: 'Project ref', required: true, width: 12, note: 'Same label as on the Projects sheet' },
  { key: 'name', header: 'Site / village', required: true, width: 28 },
  { key: 'section', header: 'Section', required: true, width: 52, list: 'Sections', note: 'Circle / Division / Subdivision / Section' },
  { key: 'district', header: 'District', required: true, width: 14, list: 'Districts' },
  { key: 'lat', header: 'Latitude', width: 11, note: 'Optional — fill both Latitude and Longitude, or neither' },
  { key: 'lng', header: 'Longitude', width: 11 },
  { key: 'progress', header: 'Physical progress % (as on today)', width: 16, note: 'For running works. Recorded as approved opening progress.' },
  { key: 'weight', header: 'Site share', width: 10, note: 'Optional relative size of this site (default 1). E.g. 2 = twice the work of a 1.' },
]

const DISTRICT_ALIASES: Record<string, string> = { bhabhua: 'Kaimur', bhabua: 'Kaimur', arrah: 'Bhojpur', ara: 'Bhojpur', sasaram: 'Rohtas', biharsharif: 'Nalanda', 'bihar sharif': 'Nalanda' }
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue)
    if ('text' in v) return String(v.text)
    if ('richText' in v) return v.richText.map((r) => r.text).join('')
  }
  return String(v).trim()
}
function parseDate(s: string): string | null | 'invalid' {
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/) // DD-MM-YYYY
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : 'invalid'
}
function parseNumber(s: string): number | null {
  if (!s) return null
  const n = Number(s.replace(/[,₹\s]/g, ''))
  return Number.isFinite(n) ? n : NaN
}

async function lookups() {
  const [schemes, categories, divisions, sections, districts, agencies] = await Promise.all([
    q<{ id: number; code: string; shortName: string; isActive: boolean }>(`SELECT id, code, short_name AS "shortName", is_active AS "isActive" FROM schemes ORDER BY short_name`),
    q<{ name: string; milestones: TemplateItem[] }>(`SELECT name, milestones FROM project_categories WHERE is_active ORDER BY name`),
    q<{ id: number; label: string; circleId: number }>(`SELECT d.id, c.name || ' / ' || d.name AS label, c.id AS "circleId" FROM divisions d JOIN circles c ON c.id = d.circle_id ORDER BY 2`),
    q<{ id: number; label: string; circleId: number; divisionId: number }>(
      `SELECT section_id AS id, circle || ' / ' || division || ' / ' || subdivision || ' / ' || section AS label, circle_id AS "circleId", division_id AS "divisionId"
       FROM section_tree ORDER BY 2`),
    q<{ id: number; name: string }>(`SELECT id, name FROM districts ORDER BY name`),
    q<{ id: string; name: string; gstin: string | null }>(`SELECT id, name, gstin FROM agencies WHERE is_active ORDER BY name`),
  ])
  return { schemes, categories, divisions, sections, districts, agencies }
}

function readSheet(ws: ExcelJS.Worksheet, cols: Col[]) {
  const colOf: Record<string, number> = {}
  ws.getRow(1).eachCell((cell, ci) => {
    const h = norm(cellText(cell.value).replace(/\*$/, ''))
    const c = cols.find((x) => norm(x.header) === h)
    if (c) colOf[c.key] = ci
  })
  const missing = cols.filter((c) => c.required && !colOf[c.key]).map((c) => c.header)
  if (missing.length) throw badRequest(`Sheet "${ws.name}" is missing columns: ${missing.join(', ')}. Please use the downloaded template.`)
  const rows: { row: number; get: (k: string) => string }[] = []
  ws.eachRow((r, rn) => {
    if (rn === 1) return
    const get = (k: string) => (colOf[k] ? cellText(r.getCell(colOf[k]).value) : '')
    if (cols.every((c) => !get(c.key))) return
    rows.push({ row: rn, get })
  })
  return rows
}

export default async function importRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate)
  app.addHook('preHandler', requireRole('ADMIN'))

  // ---------- Template with drop-downs, limited to the officer's own area ----------
  app.get('/projects/import/template', async (req, reply) => {
    const L = await lookups()
    const u = req.user
    const divs = L.divisions.filter((d) => (u.divisionId ? d.id === u.divisionId : u.circleId ? d.circleId === u.circleId : true))
    const circleIds = new Set(divs.map((d) => d.circleId))
    const lists: Record<string, string[]> = {
      Schemes: L.schemes.filter((s) => s.isActive).map((s) => s.shortName),
      Categories: L.categories.map((c) => c.name),
      Divisions: divs.map((d) => d.label),
      Sections: L.sections.filter((s) => circleIds.has(s.circleId)).map((s) => s.label),
      Districts: L.districts.map((d) => d.name),
      Agencies: L.agencies.map((a) => a.name),
    }

    const wb = new ExcelJS.Workbook()
    wb.creator = 'SBPDCL Project Monitoring System'
    const listRef = (title: string) => {
      const i = Object.keys(lists).indexOf(title)
      const col = String.fromCharCode(65 + i)
      return `Lists!$${col}$2:$${col}$${Math.max(2, lists[title].length + 1)}`
    }

    const addSheet = (name: string, cols: Col[], rows: number) => {
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
      ws.columns = cols.map((c) => ({ header: c.header + (c.required ? ' *' : ''), key: c.key, width: c.width }))
      const head = ws.getRow(1)
      head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1830' } }
      head.height = 32
      head.alignment = { vertical: 'middle', wrapText: true }
      cols.forEach((c, i) => {
        if (c.note) ws.getCell(1, i + 1).note = c.note
        for (let r = 2; r <= rows + 1; r++) {
          if (c.list) ws.getCell(r, i + 1).dataValidation = { type: 'list', allowBlank: true, formulae: [listRef(c.list)], showErrorMessage: true, errorTitle: 'Not in list', error: 'Pick a value from the list.' }
          if (c.date) ws.getCell(r, i + 1).numFmt = 'dd-mm-yyyy'
        }
      })
    }
    addSheet('Projects', PROJECT_COLS, MAX_PROJECTS)
    addSheet('Sites', SITE_COLS, 1000)
    const listWs = wb.addWorksheet('Lists') // drop-downs above reference this sheet by name
    Object.entries(lists).forEach(([title, values], i) => {
      listWs.getColumn(i + 1).width = title === 'Sections' ? 60 : 32
      listWs.getCell(1, i + 1).value = title
      listWs.getCell(1, i + 1).font = { bold: true }
      values.forEach((v, r) => (listWs.getCell(r + 2, i + 1).value = v))
    })

    const help = wb.addWorksheet('How to fill')
    help.getColumn(1).width = 110
    ;[
      'SBPDCL — bulk project import',
      '',
      'Projects sheet: one row per project (one LOA / one agency / one budget). Give each a short "Project ref" such as P1, P2.',
      'Sites sheet: one row per village / location where that project works, with the same Project ref. Every project needs at least one site.',
      'Drop-downs come from the "Lists" sheet. Dates: DD-MM-YYYY. Money in ₹ crore (e.g. 4.25). Lat/Long in decimal degrees.',
      'Milestones are created from the Category template and spread between Start and Target dates.',
      'Running works: enter each site\'s physical % and the amount already paid. They become approved opening balances in your name.',
      'Upload in the app: you see a row-by-row check first. Nothing is saved until every row is valid and you confirm.',
    ].forEach((t, i) => { help.getCell(i + 1, 1).value = t; if (i === 0) help.getCell(1, 1).font = { bold: true, size: 14 } })

    const buf = await wb.xlsx.writeBuffer()
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    reply.header('Content-Disposition', 'attachment; filename="SBPDCL-project-import-template.xlsx"')
    return reply.send(Buffer.from(buf))
  })

  // ---------- Upload: preview (commit=false) or import (commit=true) ----------
  app.post('/projects/import', async (req) => {
    const { commit } = z.object({ commit: z.enum(['true', 'false']).default('false') }).parse(req.query)
    const part = await req.file({ limits: { fileSize: MAX_BYTES, files: 1 } })
    if (!part) throw badRequest('No file received')
    const buf = await part.toBuffer()
    if (part.file.truncated) throw new AppError(413, 'TOO_LARGE', 'File exceeds 5 MB')

    const wb = new ExcelJS.Workbook()
    try {
      await wb.xlsx.load(buf as unknown as ArrayBuffer)
    } catch {
      throw badRequest('Could not read the file. Please upload the .xlsx template (not .xls or .csv).')
    }
    const pws = wb.getWorksheet('Projects')
    const sws = wb.getWorksheet('Sites')
    if (!pws || !sws) throw badRequest('The workbook needs both "Projects" and "Sites" sheets. Please use the downloaded template.')
    const projRows = readSheet(pws, PROJECT_COLS)
    const siteRows = readSheet(sws, SITE_COLS)
    if (!projRows.length) throw badRequest('No rows found on the "Projects" sheet')
    if (projRows.length > MAX_PROJECTS) throw badRequest(`Too many projects (${projRows.length}). Import at most ${MAX_PROJECTS} at a time.`)

    const L = await lookups()
    const results: { row: number; ref: string; name: string; scheme: string; sites: number; code?: string; ok: boolean; errors: string[] }[] = []
    const refsSeen = new Set<string>()
    const usedSiteRows = new Set<number>()

    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      for (const { row, get } of projRows) {
        const errors: string[] = []
        const ref = get('ref')
        if (!ref) errors.push('Project ref is required')
        else if (refsSeen.has(norm(ref))) errors.push(`Project ref "${ref}" is used twice`)
        refsSeen.add(norm(ref))
        const need = (k: string, label: string) => { const v = get(k); if (!v) errors.push(`${label} is required`); return v }

        const schemeTxt = need('scheme', 'Scheme')
        const scheme = L.schemes.find((s) => norm(s.shortName) === norm(schemeTxt) || norm(s.code) === norm(schemeTxt))
        if (schemeTxt && !scheme) errors.push(`Unknown scheme "${schemeTxt}"`)
        const catTxt = need('category', 'Category')
        const category = L.categories.find((x) => norm(x.name) === norm(catTxt))
        if (catTxt && !category) errors.push(`Unknown category "${catTxt}"`)
        const divTxt = need('division', 'Executing division')
        const division = L.divisions.find((d) => norm(d.label) === norm(divTxt))
        if (divTxt && !division) errors.push(`Unknown division "${divTxt}" (use Circle / Division from the list)`)
        const agTxt = need('agency', 'Agency')
        const agency = L.agencies.find((a) => norm(a.name) === norm(agTxt) || (a.gstin && a.gstin === agTxt.toUpperCase()))
        if (agTxt && !agency) errors.push(`Agency "${agTxt}" is not registered — ask IT Cell to add it first`)

        const dates: Record<string, string | null> = {}
        for (const [k, label, req] of [['startDate', 'Start date', true], ['targetDate', 'Target date', true], ['loaDate', 'LOA date', true]] as const) {
          const d = parseDate(get(k))
          if (d === 'invalid') errors.push(`${label} "${get(k)}" is not a date (use DD-MM-YYYY)`)
          else if (!d && req) errors.push(`${label} is required`)
          dates[k] = d === 'invalid' ? null : d
        }
        const nums: Record<string, number | null> = {}
        for (const [k, label, req] of [['sanctionedCr', 'Sanctioned cost', true], ['awardedCr', 'Awarded value', true], ['paidCr', 'Paid so far', false]] as const) {
          const n = parseNumber(get(k))
          if (Number.isNaN(n)) errors.push(`${label} "${get(k)}" is not a number`)
          else if (n === null && req) errors.push(`${label} is required`)
          nums[k] = Number.isNaN(n) ? null : n
        }

        // Sites for this project
        const mine = siteRows.filter((s) => norm(s.get('ref')) === norm(ref))
        mine.forEach((s) => usedSiteRows.add(s.row))
        if (ref && !mine.length) errors.push(`No sites listed for "${ref}" on the Sites sheet`)
        const sites = mine.map((s) => {
          const at = `Sites row ${s.row}`
          const secTxt = s.get('section')
          const section = L.sections.find((x) => norm(x.label) === norm(secTxt))
          if (!secTxt) errors.push(`${at}: Section is required`)
          else if (!section) errors.push(`${at}: unknown section "${secTxt}"`)
          const distTxt = s.get('district')
          const district = L.districts.find((d) => norm(d.name) === norm(DISTRICT_ALIASES[norm(distTxt)] ?? distTxt))
          if (!distTxt) errors.push(`${at}: District is required`)
          else if (!district) errors.push(`${at}: unknown district "${distTxt}"`)
          const n = (k: string, label: string, req: boolean) => {
            const v = parseNumber(s.get(k))
            if (Number.isNaN(v)) errors.push(`${at}: ${label} "${s.get(k)}" is not a number`)
            else if (v === null && req) errors.push(`${at}: ${label} is required`)
            return Number.isNaN(v) ? null : v
          }
          if (!s.get('name')) errors.push(`${at}: Site / village is required`)
          const lat = n('lat', 'Latitude', false), lng = n('lng', 'Longitude', false)
          if ((lat === null) !== (lng === null)) errors.push(`${at}: enter both Latitude and Longitude, or neither`)
          return {
            name: s.get('name'), sectionId: section?.id ?? 0, districtId: district?.id ?? 0,
            lat, lng,
            openingProgress: n('progress', 'Physical progress %', false) ?? 0, weight: n('weight', 'Site share', false) ?? 1,
          }
        })

        const result = { row, ref, name: get('name') || '(no name)', scheme: scheme?.shortName ?? schemeTxt, sites: mine.length, ok: false, errors, code: undefined as string | undefined }
        results.push(result)
        if (errors.length) continue

        const input = {
          code: get('code') || null, name: get('name'), category: category!.name, schemeId: scheme!.id, divisionId: division!.id, agencyId: agency!.id,
          loaNumber: need('loaNumber', 'LOA number'), loaDate: dates.loaDate, sanctionedCr: nums.sanctionedCr, awardedCr: nums.awardedCr,
          openingPaidCr: nums.paidCr ?? 0, startDate: dates.startDate, targetDate: dates.targetDate, sites,
          milestones: planMilestones(category!.milestones, dates.startDate!, dates.targetDate!).map((m) => ({ name: m.name, weight: m.weight, plannedStart: m.start, plannedEnd: m.end, criteria: m.criteria })),
        }
        // Same validation + insert as the form; a savepoint isolates each project.
        await c.query('SAVEPOINT r')
        try {
          const created = await createProject(c, req, ProjectInput.parse(input), 'IMPORT')
          result.code = created.code
          result.ok = true
          await c.query('RELEASE SAVEPOINT r')
        } catch (e) {
          await c.query('ROLLBACK TO SAVEPOINT r')
          if (e instanceof ZodError) errors.push(...e.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`))
          else if (e instanceof AppError) errors.push(e.message)
          else throw e
        }
      }

      const orphanSites = siteRows.filter((s) => !usedSiteRows.has(s.row)).map((s) => s.row)
      const failed = results.filter((r) => !r.ok).length
      const doCommit = commit === 'true' && failed === 0 && orphanSites.length === 0
      await c.query(doCommit ? 'COMMIT' : 'ROLLBACK')
      if (commit === 'true' && !doCommit) throw badRequest('Some rows have errors. Nothing was imported — fix them and upload again.')
      return { committed: doCommit, total: results.length, valid: results.length - failed, failed, orphanSiteRows: orphanSites, rows: results }
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {})
      throw e
    } finally {
      c.release()
    }
  })
}
