// Small demo seed: 1–3 rows per item, built on real SBPDCL work types
// (11 kV line, DTR installation, new 33/11 kV PSS). Every workflow state is
// represented once so each role has something to look at.
//
//   npm run db:reset          (this seed)
//   npm run db:reset:large    (45-project load-test style seed in seed-large.ts)
import { Readable } from 'node:stream'
import pg from 'pg'
import { hashPassword } from '../src/lib/password.js'
import { planMilestones } from '../src/services/milestones.js'
import { nextProjectCode } from '../src/services/projects.js'
import { storage, type Bucket } from '../src/services/storage.js'

const PASSWORD = process.env.SEED_PASSWORD ?? 'Sbpdcl@2026'
const DAY = 86400000
const NOW = new Date()
const ago = (days: number, hour = 11) => { const d = new Date(NOW.getTime() - days * DAY); d.setHours(hour, 0, 0, 0); return d }
const iso = (d: Date) => d.toISOString().slice(0, 10)

const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
const one = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await client.query(sql, p)).rows[0] as T
const exec = (sql: string, p: unknown[] = []) => client.query(sql, p)

if ((await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM users')).n > 0) {
  console.error('Database already has data. Run `npm run db:reset` to wipe and reseed.')
  process.exit(1)
}
await exec('BEGIN')
const pw = await hashPassword(PASSWORD)
const names = new Map<string, string>()
let mob = 9431000100

// ---------- helpers ----------
const user = async (loginId: string, name: string, designation: string, role: string, extra: Record<string, unknown> = {}) => {
  const cols = ['login_id', 'name', 'designation', 'role', 'mobile', 'password_hash', ...Object.keys(extra)]
  const vals = [loginId, name, designation, role, String(mob++), pw, ...Object.values(extra)]
  const id = (await one<{ id: string }>(`INSERT INTO users (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, vals)).id
  names.set(id, name)
  return id
}
const audit = (at: Date, actor: string, action: string, entity: string, id: string, after: unknown) =>
  exec(`INSERT INTO audit_log (at, actor_id, actor_role, actor_name, action, entity, entity_id, after) VALUES ($1,$2,(SELECT role FROM users WHERE id=$2),$3,$4,$5,$6,$7)`,
    [at, actor, names.get(actor), action, entity, id, JSON.stringify(after)])
// Through the app's storage layer: local disk in development, S3 on AWS.
const saveFile = async (bucket: Bucket, key: string, body: string, mime: string) => {
  const r = await storage.put(bucket, key, Readable.from([Buffer.from(body)]), 50 * 1024 * 1024, mime)
  return { sha: r.sha256, bytes: r.bytes }
}
function photoSvg(caption: string, lat: number, lng: number, at: Date, hue: number) {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,30%)"/><stop offset="1" stop-color="hsl(${hue + 35},55%,58%)"/></linearGradient></defs>
<rect width="800" height="600" fill="url(#g)"/><path d="M0 470 L160 360 L280 420 L440 250 L600 340 L800 220 L800 600 L0 600Z" fill="rgba(0,0,0,.28)"/>
<g stroke="rgba(255,255,255,.75)" stroke-width="5" fill="none"><path d="M520 90 v330"/><path d="M480 130 h80 M465 165 h110"/><path d="M300 150 v280"/><path d="M270 185 h60 M258 215 h84"/></g>
<path d="M300 185 Q410 230 520 130 M300 215 Q410 260 520 165" stroke="rgba(255,255,255,.45)" stroke-width="2" fill="none"/>
<rect y="500" width="800" height="100" fill="rgba(0,0,0,.55)"/>
<text x="24" y="538" font-family="Arial,sans-serif" font-size="24" font-weight="bold" fill="#fff">${esc(caption)}</text>
<text x="24" y="574" font-family="Arial,sans-serif" font-size="18" fill="#ffcb47">Lat ${lat.toFixed(5)}  Long ${lng.toFixed(5)}  ·  ${at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</text></svg>`
}
function pdf(lines: string[]) {
  const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 60 ${760 - i * 22} Td (${l.replace(/[()\\]/g, '')}) Tj ET`).join('\n')
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let out = '%PDF-1.4\n'
  const offs: number[] = []
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const x = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`
  return out
}

// ---------- geography & offices ----------
const district: Record<string, number> = {}
for (const d of ['Gaya', 'Jehanabad', 'Kaimur']) district[d] = (await one<{ id: number }>('INSERT INTO districts (name) VALUES ($1) RETURNING id', [d])).id

const adminId = await user('admin', 'System Administrator', 'IT Cell', 'ADMIN', { email: 'admin@sbpdcl.co.in' })
await user('gm.projects', 'Santhosh Kumar', 'General Manager (Projects)', 'OFFICER', { email: 'santhosh.kumar@sbpdcl.co.in', employee_id: 'SB1002' })

const OFFICES = [
  { circle: 'Gaya', code: 'GAYA', ese: 'Anil Prasad', divisions: [
    { name: 'Sherghati', eee: 'Mukesh Ram', subs: [{ name: 'Sherghati', aee: 'Priya Sinha', jee: 'Neha Bharti' }, { name: 'Dobhi', aee: 'Rajeev Ranjan', jee: 'Manoj Paswan' }] },
    { name: 'Jehanabad', eee: 'Vivek Anand', subs: [{ name: 'Jehanabad', aee: 'Kavita Kumari', jee: 'Suresh Yadav' }] },
  ] },
  { circle: 'Bhabhua', code: 'BHB', ese: 'Dinesh Prasad', divisions: [
    { name: 'Bhabhua', eee: 'Sanjeev Singh', subs: [{ name: 'Bhabhua', aee: 'Anjali Gupta', jee: 'Pankaj Verma' }] },
  ] },
]
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const sec: Record<string, { id: number; jee: string; aee: string }> = {}
const eee: Record<string, { divId: number; id: string }> = {}
for (const c of OFFICES) {
  const cid = (await one<{ id: number }>('INSERT INTO circles (code, name) VALUES ($1,$2) RETURNING id', [c.code, c.circle])).id
  await user(`ese@${slug(c.circle)}`, c.ese, 'Electrical Superintending Engineer (ESE)', 'OFFICER', { circle_id: cid })
  for (const d of c.divisions) {
    const did = (await one<{ id: number }>('INSERT INTO divisions (circle_id, name) VALUES ($1,$2) RETURNING id', [cid, d.name])).id
    eee[d.name] = { divId: did, id: await user(`eee@${slug(d.name)}`, d.eee, 'Executive Electrical Engineer (EEE)', 'OFFICER', { division_id: did }) }
    for (const s of d.subs) {
      const sid = (await one<{ id: number }>('INSERT INTO subdivisions (division_id, name) VALUES ($1,$2) RETURNING id', [did, s.name])).id
      const aee = await user(`aee@${slug(s.name)}`, s.aee, 'Assistant Electrical Engineer (AEE)', 'ENGINEER', { subdivision_id: sid })
      const secName = `${s.name}-1`
      const secId = (await one<{ id: number }>('INSERT INTO sections (subdivision_id, name) VALUES ($1,$2) RETURNING id', [sid, secName])).id
      const jee = await user(`jee@${slug(secName)}`, s.jee, 'Junior Electrical Engineer (JEE)', 'ENGINEER', { section_id: secId })
      sec[secName] = { id: secId, jee, aee }
    }
  }
}

// ---------- schemes & agencies ----------
const scheme: Record<string, number> = {}
for (const s of [
  ['RDSS', 'RDSS', 'RDSS', 'Revamped Distribution Sector Scheme', 'CENTRAL', 'REC / PFC', 2021, 2026],
  ['MKVSY', 'MKVSY', 'MKVSY', 'Mukhyamantri Krishi Vidyut Sambandh Yojana', 'STATE', 'Energy Dept, GoB', 2019, null],
  ['NEW_PSS', 'New PSS', 'PSS', 'New 33/11 kV Power Sub-Stations', 'STATE', 'BSPHCL', 2022, null],
] as const) {
  scheme[s[0]] = (await one<{ id: number }>(
    `INSERT INTO schemes (code, short_name, project_prefix, name, funding, nodal_agency, start_year, end_year) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [...s])).id
}
const agency: Record<string, { id: string; user: string }> = {}
for (const [name, person, s, gstin] of [
  ['Shakti Infra Services', 'Amit Kumar', 'shaktiinfra', '10AABCS1234F1Z5'],
  ['Maa Electrical Contractors', 'Ravi Shankar', 'maaelectrical', '10AABCM5678G1Z2'],
  ['Eastern Electrical EPC', 'Vikash Raj', 'easternepc', '10AABCE9012H1Z8'],
] as const) {
  const a = await one<{ id: string }>(`INSERT INTO agencies (name, gstin, contact_person, email, phone, address) VALUES ($1,$2,$3,$4,$5,'Patna, Bihar') RETURNING id`,
    [name, gstin, person, `projects@${s}.example.in`, String(mob++)])
  const first = person.split(' ')[0].toLowerCase()
  agency[name] = { id: a.id, user: await user(`${first}@${s}`, person, 'Site Engineer', 'AGENCY', { agency_id: a.id, email: `${first}@${s}.example.in` }) }
}

// ---------- projects ----------
interface SiteSpec { name: string; section: string; district: string; lat: number; lng: number; weight: number; progress: number[] }
interface Pending { site: number; milestone: number; to: number; status: 'SUBMITTED' | 'VERIFIED' | 'RETURNED' | 'REJECTED'; daysAgo: number; offsite?: boolean; remark: string; reviewRemark?: string }
interface BillSpec { no: string; share: number; status: 'SUBMITTED' | 'VERIFIED' | 'APPROVED' | 'PAID'; daysAgo: number }
const PROJECTS: { scheme: string; name: string; category: string; division: string; agency: string; sanctioned: number; awarded: number; startAgo: number; days: number; loa: string; sites: SiteSpec[]; pending: Pending[]; bills: BillSpec[]; eot?: number }[] = [
  {
    scheme: 'RDSS', name: '11 kV line – Sherghati to Dobhi', category: '11 kV Line', division: 'Sherghati', agency: 'Shakti Infra Services',
    sanctioned: 3.6, awarded: 3.24, startAgo: 210, days: 420, loa: 'SBPDCL/RDSS/LOA/2026/014',
    sites: [
      { name: 'Kesari', section: 'Sherghati-1', district: 'Gaya', lat: 24.5562, lng: 84.7924, weight: 1, progress: [100, 80, 35, 0, 0] },
      { name: 'Dobhi Bazar', section: 'Dobhi-1', district: 'Gaya', lat: 24.4321, lng: 84.9015, weight: 1, progress: [100, 60, 10, 0, 0] },
    ],
    pending: [
      { site: 0, milestone: 2, to: 50, status: 'SUBMITTED', daysAgo: 2, remark: '2.4 km of ACSR Dog conductor strung between P-21 and P-48; sag checked.' },
      { site: 1, milestone: 1, to: 75, status: 'VERIFIED', daysAgo: 3, remark: '18 PCC poles erected and concreted on Dobhi–Barachatti road stretch.' },
    ],
    bills: [{ no: 'RA-01/2026', share: 0.5, status: 'PAID', daysAgo: 70 }, { no: 'RA-02/2026', share: 0.35, status: 'SUBMITTED', daysAgo: 3 }],
  },
  {
    scheme: 'MKVSY', name: 'DTR installation (25 & 63 kVA) – Makhdumpur', category: 'DTR Installation', division: 'Jehanabad', agency: 'Maa Electrical Contractors',
    sanctioned: 1.8, awarded: 1.62, startAgo: 120, days: 300, loa: 'SBPDCL/MKVSY/LOA/2026/037',
    sites: [
      { name: 'Makhdumpur', section: 'Jehanabad-1', district: 'Jehanabad', lat: 25.0712, lng: 84.9742, weight: 2, progress: [100, 80, 40, 0, 0] },
      { name: 'Ghoshi', section: 'Jehanabad-1', district: 'Jehanabad', lat: 25.0989, lng: 85.0371, weight: 1, progress: [100, 60, 0, 0, 0] },
      { name: 'Kako', section: 'Jehanabad-1', district: 'Jehanabad', lat: 25.2203, lng: 85.0614, weight: 1, progress: [80, 40, 0, 0, 0] },
    ],
    pending: [
      { site: 1, milestone: 1, to: 80, status: 'RETURNED', daysAgo: 6, offsite: true, remark: '3 nos. 63 kVA DTRs received at Ghoshi store.', reviewRemark: 'Photo GPS is 1.6 km from site and the challan is not attached. Re-upload at site with delivery challan.' },
      { site: 0, milestone: 2, to: 60, status: 'REJECTED', daysAgo: 20, remark: 'Erected 4 nos. 25 kVA DTRs at Makhdumpur.', reviewRemark: 'Site visit found only 1 DTR mounted; others still on ground.' },
    ],
    bills: [{ no: 'MEC/26/118', share: 0.55, status: 'VERIFIED', daysAgo: 9 }],
  },
  {
    scheme: 'NEW_PSS', name: 'New 33/11 kV PSS – Sonhan', category: '33/11 kV Substation', division: 'Bhabhua', agency: 'Eastern Electrical EPC',
    sanctioned: 7.5, awarded: 6.9, startAgo: 300, days: 540, loa: 'SBPDCL/PSS/LOA/2025/009', eot: 60,
    sites: [{ name: 'Sonhan', section: 'Bhabhua-1', district: 'Kaimur', lat: 25.0414, lng: 83.6088, weight: 1, progress: [100, 100, 80, 25, 0, 0] }],
    pending: [{ site: 0, milestone: 3, to: 35, status: 'SUBMITTED', daysAgo: 1, remark: '5 MVA PTR placed on plinth; radiators and conservator fitted.' }],
    bills: [{ no: 'EEE-BHB-03', share: 0.45, status: 'PAID', daysAgo: 95 }, { no: 'EEE-BHB-04', share: 0.4, status: 'APPROVED', daysAgo: 12 }],
  },
]

let photoN = 0
const counts = { submissions: 0, bills: 0 }
for (const P of PROJECTS) {
  const start = ago(P.startAgo)
  const target = new Date(start.getTime() + P.days * DAY)
  const div = eee[P.division]
  const ag = agency[P.agency]
  const code = await nextProjectCode(client, scheme[P.scheme], start)
  const project = (await one<{ id: string }>(
    `INSERT INTO projects (code, name, category, scheme_id, division_id, agency_id, loa_number, loa_date, sanctioned_cr, awarded_cr, start_date, target_date, created_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [code, P.name, P.category, scheme[P.scheme], div.divId, ag.id, P.loa, iso(ago(P.startAgo + 20)), P.sanctioned, P.awarded, iso(start), iso(target), adminId, ago(P.startAgo + 15)])).id

  // LOA copy
  const loaKey = `projects/${project}/loa.pdf`
  const loa = await saveFile('documents', loaKey, pdf(['Letter of Award', `No. ${P.loa}`, `Work: ${P.name}`, `Agency: ${P.agency}`, `Contract value: Rs ${(P.awarded * 1e7).toLocaleString('en-IN')}`]), 'application/pdf')
  const loaMedia = (await one<{ id: string }>(`INSERT INTO media (project_id, kind, storage_key, sha256, bytes, mime, original_name, caption, uploaded_by, uploaded_at)
    VALUES ($1,'DOCUMENT',$2,$3,$4,'application/pdf','LOA.pdf',$5,$6,$7) RETURNING id`, [project, loaKey, loa.sha, loa.bytes, `LOA ${P.loa}`, adminId, ago(P.startAgo + 15)])).id
  await exec(`UPDATE projects SET loa_media_id = $2 WHERE id = $1`, [project, loaMedia])

  // Milestone plan from the template
  const template = (await one<{ milestones: { name: string; weight: number }[] }>('SELECT milestones FROM project_categories WHERE name = $1', [P.category])).milestones
  const plan = planMilestones(template, start, target)
  const ms: { id: string; name: string; weight: number; start: Date; end: Date }[] = []
  for (const [i, m] of plan.entries()) {
    ms.push({ id: (await one<{ id: string }>(`INSERT INTO milestones (project_id, seq, name, weight, planned_start, planned_end, criteria) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [project, i + 1, m.name, m.weight, m.start, m.end, m.criteria])).id, name: m.name, weight: m.weight, start: new Date(m.start), end: new Date(m.end) })
  }

  // Sites with approved history
  const sites: { id: string; spec: SiteSpec }[] = []
  for (const [k, S] of P.sites.entries()) {
    const sid = (await one<{ id: string }>(`INSERT INTO project_sites (project_id, seq, name, section_id, district_id, lat, lng, weight) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [project, k + 1, S.name, sec[S.section].id, district[S.district], S.lat, S.lng, S.weight])).id
    sites.push({ id: sid, spec: S })
    for (const [i, m] of ms.entries()) {
      const final = S.progress[i] ?? 0
      await exec(`INSERT INTO site_progress (site_id, milestone_id, progress, actual_end) VALUES ($1,$2,$3,$4)`, [sid, m.id, final, final >= 100 ? iso(new Date(Math.min(m.end.getTime(), NOW.getTime() - 8 * DAY))) : null])
      // one approved update for small progress, two for larger
      const steps = final >= 50 ? [Math.round(final / 2), final] : final > 0 ? [final] : []
      let prev = 0
      for (const [n, val] of steps.entries()) {
        const span = Math.min(m.end.getTime(), NOW.getTime() - 6 * DAY) - m.start.getTime()
        const at = new Date(m.start.getTime() + span * ((n + 1) / (steps.length + 0.5)))
        await addSubmission(project, sid, S, m, ag.user, prev, val, 'APPROVED', at, n % 2 === 0 ? sec[S.section].jee : sec[S.section].aee, div.id, n % 2 === 0 ? 'SITE_VISIT' : 'DESK', `Work done as per plan — ${m.name.toLowerCase()} at ${S.name}.`)
        prev = val
      }
    }
  }

  // Open / closed examples
  for (const x of P.pending) {
    const site = sites[x.site]
    const m = ms[x.milestone]
    const current = site.spec.progress[x.milestone]
    await addSubmission(project, site.id, site.spec, m, ag.user, current, x.to, x.status, ago(x.daysAgo, 10), sec[site.spec.section].jee, div.id, 'SITE_VISIT', x.remark, x.reviewRemark, x.offsite)
  }

  // Bills (₹) against the value of approved work
  const totalW = P.sites.reduce((a, s) => a + s.weight, 0)
  const physical = ms.reduce((a, m, i) => a + m.weight * P.sites.reduce((b, s) => b + s.weight * (s.progress[i] ?? 0), 0) / totalW, 0) / 10000
  const workDone = P.awarded * 1e7 * physical
  for (const B of P.bills) {
    const claim = Math.round(workDone * B.share)
    const verified = Math.round(claim * 0.98)
    const at = ago(B.daysAgo, 12)
    const vAt = new Date(at.getTime() + 3 * DAY), aAt = new Date(at.getTime() + 6 * DAY), pAt = new Date(at.getTime() + 10 * DAY)
    const verifier = sec[P.sites[0].section].aee
    const passed = (s: string) => ['VERIFIED', 'APPROVED', 'PAID'].includes(s)
    const bill = (await one<{ id: string }>(
      `INSERT INTO bills (project_id, agency_bill_no, bill_date, period_from, period_to, description, amount_claimed, amount_verified, verified_by, verified_at,
         amount_approved, approved_by, approved_at, amount_paid, paid_by, paid_at, paid_on, payment_ref, status, submitted_by, submitted_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
      [project, B.no, iso(at), iso(ago(B.daysAgo + 45)), iso(ago(B.daysAgo + 2)), `Running account bill for work done up to ${iso(ago(B.daysAgo + 2))}.`, claim,
       passed(B.status) ? verified : null, passed(B.status) ? verifier : null, passed(B.status) ? vAt : null,
       ['APPROVED', 'PAID'].includes(B.status) ? verified : null, ['APPROVED', 'PAID'].includes(B.status) ? div.id : null, ['APPROVED', 'PAID'].includes(B.status) ? aAt : null,
       B.status === 'PAID' ? verified : null, B.status === 'PAID' ? adminId : null, B.status === 'PAID' ? pAt : null, B.status === 'PAID' ? iso(pAt) : null,
       B.status === 'PAID' ? `UTR${String(400000000 + counts.bills * 7919)}` : null, B.status, ag.user, at, at])).id
    counts.bills++
    const ev = async (from: string | null, to: string, actor: string, when: Date, amount: number, remark: string | null = null) => {
      await exec(`INSERT INTO bill_events (bill_id, from_status, to_status, actor_id, actor_name, amount, remark, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [bill, from, to, actor, names.get(actor), amount, remark, when])
      await audit(when, actor, `bill.${to.toLowerCase()}`, 'bill', bill, { status: to, amount })
    }
    await ev(null, 'SUBMITTED', ag.user, at, claim)
    if (passed(B.status)) await ev('SUBMITTED', 'VERIFIED', verifier, vAt, verified, 'Quantities checked against measurement book.')
    if (['APPROVED', 'PAID'].includes(B.status)) await ev('VERIFIED', 'APPROVED', div.id, aAt, verified)
    if (B.status === 'PAID') await ev('APPROVED', 'PAID', adminId, pAt, verified)
    const doc = pdf([P.agency, `Running Account Bill ${B.no}`, `Project: ${code} – ${P.name}`, `Amount claimed: Rs ${claim.toLocaleString('en-IN')}`])
    const key = `projects/${project}/bill-${counts.bills}.pdf`
    const f = await saveFile('documents', key, doc, 'application/pdf')
    await exec(`INSERT INTO media (project_id, bill_id, kind, storage_key, sha256, bytes, mime, original_name, caption, uploaded_by, uploaded_at)
      VALUES ($1,$2,'DOCUMENT',$3,$4,$5,'application/pdf',$6,$7,$8,$9)`, [project, bill, key, f.sha, f.bytes, `${B.no.replace(/\//g, '-')}.pdf`, `Invoice ${B.no}`, ag.user, at])
  }

  // One inspection, and one plan revision (EOT) where specified
  await exec(`INSERT INTO inspections (project_id, site_id, inspector_id, inspected_on, outcome, notes) VALUES ($1,$2,$3,$4,$5,$6)`,
    [project, sites[0].id, sec[P.sites[0].section].aee, iso(ago(15)), 'SATISFACTORY', 'Danger boards missing on 3 poles; agency told to fix within 7 days.'])
  if (P.eot) {
    const oldTarget = new Date(target.getTime() - P.eot * DAY)
    const after = plan.map((m, i) => ({ id: ms[i].id, name: m.name, weight: m.weight, plannedStart: m.start, plannedEnd: m.end, criteria: m.criteria }))
    const before = after.map((m, i) => (i === after.length - 1 ? { ...m, plannedEnd: iso(oldTarget) } : m))
    await exec(`INSERT INTO plan_revisions (project_id, revised_by, actor_name, reason, before, after, target_before, target_after, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [project, div.id, names.get(div.id), `EOT of ${P.eot} days approved due to delayed land handover (letter no. BHB/EOT/112).`, JSON.stringify(before), JSON.stringify(after), iso(oldTarget), iso(target), ago(40)])
  }
}

async function addSubmission(project: string, siteId: string, S: SiteSpec, m: { id: string; name: string }, agencyUser: string, from: number, to: number,
  status: 'APPROVED' | 'VERIFIED' | 'SUBMITTED' | 'RETURNED' | 'REJECTED', at: Date, reviewer: string, approver: string, mode: string, remarks: string, reviewRemark?: string, offsite = false) {
  // engineer verifies, then the officer approves (only approval counts as progress)
  const reviewed = status !== 'SUBMITTED'
  const approved = status === 'APPROVED'
  const rAt = new Date(Math.min(at.getTime() + 2 * DAY, NOW.getTime() - 7200000))
  const aAt = new Date(Math.min(rAt.getTime() + DAY, NOW.getTime() - 3600000))
  const s = (await one<{ id: string }>(
    `INSERT INTO submissions (project_id, site_id, milestone_id, submitted_by, previous_progress, reported_progress, remarks, status, geo_match, reviewed_by, reviewed_at, review_mode, approved_by, approved_at, submitted_at, updated_at, quality)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [project, siteId, m.id, agencyUser, from, to, remarks, status, !offsite, reviewed ? reviewer : null, reviewed ? rAt : null, reviewed ? mode : null,
     approved ? approver : null, approved ? aAt : null, at, approved ? aAt : reviewed ? rAt : at,
     approved || status === 'VERIFIED' ? (counts.submissions % 5 === 3 ? 'SATISFACTORY' : 'GOOD') : null])).id
  counts.submissions++
  const ev = async (fromS: string | null, toS: string, actor: string, when: Date, remark: string | null = null) => {
    await exec(`INSERT INTO submission_events (submission_id, from_status, to_status, actor_id, actor_name, remark, at) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [s, fromS, toS, actor, names.get(actor), remark, when])
    await audit(when, actor, `submission.${toS.toLowerCase()}`, 'submission', s, { status: toS, remark })
  }
  await ev(null, 'SUBMITTED', agencyUser, at)
  const engineerRemark = reviewRemark ?? (mode === 'SITE_VISIT' ? 'Checked on site.' : null)
  if (approved || status === 'VERIFIED') await ev('SUBMITTED', 'VERIFIED', reviewer, rAt, engineerRemark)
  else if (reviewed) await ev('SUBMITTED', status, reviewer, rAt, engineerRemark)
  if (approved) await ev('VERIFIED', 'APPROVED', approver, aAt)
  const lat = offsite ? S.lat + 0.014 : S.lat + 0.0006, lng = offsite ? S.lng + 0.009 : S.lng - 0.0004
  const caption = `${S.name} · ${m.name}`
  const svg = photoSvg(caption, lat, lng, at, 190 + (photoN * 23) % 60)
  const key = `projects/${project}/photo-${++photoN}.svg`
  const f = await saveFile('media', key, svg, 'image/svg+xml')
  await exec(`INSERT INTO media (project_id, site_id, milestone_id, submission_id, kind, storage_key, sha256, bytes, mime, original_name, caption, taken_at, lat, lng, gps_accuracy_m, uploaded_by, uploaded_at)
    VALUES ($1,$2,$3,$4,'PHOTO',$5,$6,$7,'image/svg+xml',$8,$9,$10,$11,$12,8,$13,$14)`, [project, siteId, m.id, s, key, f.sha, f.bytes, `IMG_${photoN}.jpg`, caption, at, lat, lng, agencyUser, at])
}

await audit(NOW, adminId, 'system.seed', 'database', 'seed', { kind: 'small demo' })
await exec('COMMIT')
const n = await one<{ users: number; sites: number }>(`SELECT (SELECT COUNT(*) FROM users)::int AS users, (SELECT COUNT(*) FROM project_sites)::int AS sites`)
await client.end()
console.log(`✔ Demo seed: ${PROJECTS.length} projects at ${n.sites} sites, ${counts.submissions} progress updates, ${counts.bills} bills, ${n.users} users`)
console.log(`  Password for all: ${PASSWORD}`)
console.table([
  { role: 'Admin (IT Cell)', login: 'admin' },
  { role: 'Officer · HQ', login: 'gm.projects' },
  { role: 'Officer · ESE', login: 'ese@gaya, ese@bhabhua' },
  { role: 'Officer · EEE', login: 'eee@sherghati, eee@jehanabad, eee@bhabhua' },
  { role: 'Engineer · AEE', login: 'aee@sherghati, aee@dobhi, aee@jehanabad, aee@bhabhua' },
  { role: 'Engineer · JEE', login: 'jee@sherghati-1, jee@dobhi-1, jee@jehanabad-1, jee@bhabhua-1' },
  { role: 'Agency', login: 'amit@shaktiinfra, ravi@maaelectrical, vikash@easternepc' },
])
