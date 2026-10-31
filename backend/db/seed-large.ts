// Development seed. Builds the office hierarchy, post-based logins, agencies and
// ~45 multi-site projects, then simulates each project's history through the
// real workflows (progress: agency → engineer; bills: agency → officer → admin).
//
//   npm run db:reset
//
// NOTE: Gaya circle follows SBPDCL's actual divisions/subdivisions as shared by the
// project team. Other circles' subdivisions and all section names are placeholders
// until the official list is loaded.
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import pg from 'pg'
import { hashPassword } from '../src/lib/password.js'
import { planMilestones } from '../src/services/milestones.js'
import { nextProjectCode } from '../src/services/projects.js'
import { storage, type Bucket } from '../src/services/storage.js'

const PASSWORD = process.env.SEED_PASSWORD ?? 'Sbpdcl@2026'

// ---------- deterministic randomness ----------
let seed = 20261031
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const between = (a: number, b: number) => a + rnd() * (b - a)
const int = (a: number, b: number) => Math.floor(between(a, b + 1))
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]
const DAY = 86400000
const TODAY = new Date()
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY)
const iso = (d: Date) => d.toISOString().slice(0, 10)
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const minDate = (a: Date, b: Date) => (a < b ? a : b)

// ---------- office hierarchy: circle → division → subdivision (sections generated) ----------
type Div = { name: string; district: string; subs: string[] }
const CIRCLES: { code: string; name: string; lat: number; lng: number; divisions: Div[] }[] = [
  { code: 'GAYA', name: 'Gaya', lat: 24.79, lng: 85.0, divisions: [
    { name: 'Gaya Urban', district: 'Gaya', subs: ['Gaya Town', 'Bodh Gaya'] },
    { name: 'Gaya Rural', district: 'Gaya', subs: ['Belaganj', 'Tekari'] },
    { name: 'Manpur', district: 'Gaya', subs: ['Manpur', 'Wazirganj'] },
    { name: 'Jehanabad', district: 'Jehanabad', subs: ['Jehanabad', 'Makhdumpur'] },
    { name: 'Sherghati', district: 'Gaya', subs: ['Dobhi', 'Imamganj', 'Sherghati'] },
  ] },
  { code: 'PESU-E', name: 'PESU East', lat: 25.6, lng: 85.2, divisions: [
    { name: 'Kankarbagh', district: 'Patna', subs: ['Kankarbagh', 'Patna City'] },
    { name: 'Rajendra Nagar', district: 'Patna', subs: ['Rajendra Nagar', 'Gulzarbagh'] },
  ] },
  { code: 'PESU-W', name: 'PESU West', lat: 25.6, lng: 85.07, divisions: [
    { name: 'Danapur', district: 'Patna', subs: ['Danapur', 'Bihta'] },
    { name: 'Bankipur', district: 'Patna', subs: ['Bankipur', 'Phulwari'] },
  ] },
  { code: 'BHB', name: 'Bhabhua', lat: 25.04, lng: 83.61, divisions: [
    { name: 'Bhabhua', district: 'Kaimur', subs: ['Bhabhua', 'Chainpur'] },
    { name: 'Mohania', district: 'Kaimur', subs: ['Mohania', 'Ramgarh'] },
  ] },
  { code: 'SSM', name: 'Sasaram', lat: 24.95, lng: 84.03, divisions: [
    { name: 'Sasaram', district: 'Rohtas', subs: ['Sasaram', 'Nokha'] },
    { name: 'Dehri', district: 'Rohtas', subs: ['Dehri', 'Nasriganj'] },
  ] },
  { code: 'ARA', name: 'Arrah', lat: 25.56, lng: 84.66, divisions: [
    { name: 'Arrah', district: 'Bhojpur', subs: ['Arrah', 'Koilwar'] },
    { name: 'Jagdishpur', district: 'Bhojpur', subs: ['Jagdishpur', 'Piro'] },
  ] },
  { code: 'AUR', name: 'Aurangabad', lat: 24.75, lng: 84.37, divisions: [
    { name: 'Aurangabad', district: 'Aurangabad', subs: ['Aurangabad', 'Rafiganj'] },
    { name: 'Daudnagar', district: 'Aurangabad', subs: ['Daudnagar', 'Obra'] },
  ] },
  { code: 'NLD', name: 'Nalanda', lat: 25.2, lng: 85.52, divisions: [
    { name: 'Biharsharif', district: 'Nalanda', subs: ['Biharsharif', 'Asthawan'] },
    { name: 'Rajgir', district: 'Nalanda', subs: ['Rajgir', 'Islampur'] },
  ] },
  { code: 'NWD', name: 'Nawada', lat: 24.88, lng: 85.54, divisions: [
    { name: 'Nawada', district: 'Nawada', subs: ['Nawada', 'Warisaliganj'] },
  ] },
  { code: 'MGR', name: 'Munger', lat: 25.37, lng: 86.47, divisions: [
    { name: 'Munger', district: 'Munger', subs: ['Munger', 'Tarapur'] },
    { name: 'Lakhisarai', district: 'Lakhisarai', subs: ['Lakhisarai', 'Barahiya'] },
  ] },
  { code: 'BGP', name: 'Bhagalpur', lat: 25.24, lng: 86.97, divisions: [
    { name: 'Bhagalpur Urban', district: 'Bhagalpur', subs: ['Bhagalpur Town', 'Nathnagar'] },
    { name: 'Kahalgaon', district: 'Bhagalpur', subs: ['Kahalgaon', 'Sultanganj'] },
  ] },
]
const DISTRICTS = ['Patna', 'Nalanda', 'Bhojpur', 'Buxar', 'Rohtas', 'Kaimur', 'Gaya', 'Jehanabad', 'Arwal', 'Aurangabad', 'Nawada', 'Sheikhpura', 'Lakhisarai', 'Munger', 'Jamui', 'Banka', 'Bhagalpur']
const VILLAGES = ['Amra', 'Barki', 'Chandpura', 'Dumri', 'Fatehpur', 'Ghoshi', 'Hasanpur', 'Jamuawan', 'Kharant', 'Lodipur', 'Madhopur', 'Nawadih', 'Paharpur', 'Rampur', 'Sonbarsa', 'Tilaiya', 'Udaipur', 'Bishunpur', 'Kurtha', 'Mahua', 'Pipra', 'Kesari', 'Bhaluahi', 'Sarthua', 'Dharhara', 'Bairia', 'Koncha', 'Mananpur', 'Rasalpur', 'Sikandarpur', 'Bela', 'Dariyapur', 'Gopalpur', 'Itwan', 'Karma', 'Larui']
const PEOPLE = ['Priya Sinha', 'Manoj Paswan', 'Neha Bharti', 'Rajeev Ranjan', 'Kavita Kumari', 'Suresh Yadav', 'Anjali Gupta', 'Vivek Anand', 'Nitish Choudhary', 'Pooja Rani', 'Arvind Mandal', 'Shweta Jha', 'Rakesh Thakur', 'Sunita Devi', 'Ajay Kumar', 'Ritu Raj', 'Dinesh Prasad', 'Sanjeev Singh', 'Meena Kumari', 'Pankaj Verma', 'Abhishek Anand', 'Kumari Nisha', 'Rohit Raj', 'Sapna Sinha', 'Umesh Mahto', 'Vandana Mishra', 'Gaurav Kumar', 'Archana Devi', 'Mukesh Ram', 'Anil Prasad']

// ---------- schemes, categories, agencies ----------
const SCHEMES = [
  { code: 'RDSS', short: 'RDSS', prefix: 'RDSS', name: 'Revamped Distribution Sector Scheme', funding: 'CENTRAL', nodal: 'REC / PFC', start: 2021, end: 2026, desc: 'Loss reduction, smart metering and distribution infrastructure modernisation (MoP, GoI).' },
  { code: 'DDUGJY', short: 'DDUGJY', prefix: 'DDUGJY', name: 'Deen Dayal Upadhyaya Gram Jyoti Yojana', funding: 'CENTRAL', nodal: 'REC', start: 2014, end: 2022, desc: 'Rural electrification, feeder separation and rural network strengthening.' },
  { code: 'IPDS', short: 'IPDS', prefix: 'IPDS', name: 'Integrated Power Development Scheme', funding: 'CENTRAL', nodal: 'PFC', start: 2014, end: 2022, desc: 'Urban sub-transmission and distribution strengthening.' },
  { code: 'MKVSY', short: 'MKVSY', prefix: 'MKVSY', name: 'Mukhyamantri Krishi Vidyut Sambandh Yojana', funding: 'STATE', nodal: 'Energy Dept, GoB', start: 2019, end: null, desc: 'Dedicated agricultural feeders and connections for farmers.' },
  { code: 'NEW_PSS', short: 'New PSS', prefix: 'PSS', name: 'New 33/11 kV Power Sub-Stations', funding: 'STATE', nodal: 'BSPHCL', start: 2022, end: null, desc: 'Construction of new 33/11 kV power sub-stations with associated lines.' },
  { code: 'STATE_PLAN', short: 'State Plan', prefix: 'SP', name: 'State Plan – Distribution Strengthening', funding: 'STATE', nodal: 'Energy Dept, GoB', start: 2023, end: null, desc: 'State-funded system strengthening works.' },
  { code: 'CAPEX', short: 'Capex', prefix: 'CPX', name: 'SBPDCL Internal Capex', funding: 'INTERNAL', nodal: 'SBPDCL', start: 2024, end: null, desc: 'Works funded from SBPDCL internal resources.' },
  { code: 'OTHER', short: 'Other', prefix: 'OTH', name: 'Other Works', funding: 'OTHER', nodal: null, start: null, end: null, desc: 'Deposit works and miscellaneous projects.' },
] as const

// Typical cost (₹ Cr), duration (days) and number of sites per category
const CATEGORY: Record<string, { cost: [number, number]; days: [number, number]; sites: [number, number] }> = {
  '33/11 kV Substation': { cost: [5, 12], days: [420, 720], sites: [1, 1] },
  'Feeder Separation': { cost: [2, 7], days: [300, 540], sites: [2, 5] },
  'Smart Metering': { cost: [15, 45], days: [360, 640], sites: [3, 6] },
  'Network Strengthening': { cost: [3, 9], days: [300, 600], sites: [2, 6] },
  'Transformer Augmentation': { cost: [1.5, 5], days: [240, 420], sites: [3, 6] },
  'Line Refurbishment': { cost: [1.5, 6], days: [240, 480], sites: [1, 3] },
  'Underground Cabling': { cost: [6, 20], days: [360, 660], sites: [1, 3] },
  'Agricultural Feeder': { cost: [2, 6], days: [270, 480], sites: [2, 4] },
  'Agricultural Connections': { cost: [1, 4], days: [200, 400], sites: [3, 6] },
  'SCADA / Automation': { cost: [2, 6], days: [240, 420], sites: [1, 4] },
}
const TEMPLATES: Record<string, [string, string][]> = {
  RDSS: [['11 kV feeder separation – Cluster {c}', 'Feeder Separation'], ['Smart prepaid meter rollout – {p}', 'Smart Metering'], ['LT AB cable & loss reduction – {p}', 'Network Strengthening']],
  DDUGJY: [['Rural distribution network strengthening – {p}', 'Network Strengthening'], ['Rural feeder separation – {p}', 'Feeder Separation']],
  IPDS: [['Underground cabling – {p}', 'Underground Cabling'], ['Urban network strengthening – {p}', 'Network Strengthening']],
  MKVSY: [['Agricultural connections – {p} block', 'Agricultural Connections'], ['Agricultural feeder – {p}', 'Agricultural Feeder']],
  NEW_PSS: [['New 33/11 kV PSS – {p}', '33/11 kV Substation']],
  STATE_PLAN: [['33 kV line refurbishment – {p}', 'Line Refurbishment'], ['Distribution transformer augmentation – {p}', 'Transformer Augmentation']],
  CAPEX: [['SCADA & RTU for PSS – {p}', 'SCADA / Automation'], ['11 kV line refurbishment – {p}', 'Line Refurbishment']],
  OTHER: [['Deposit work: HT connections – {p}', 'Line Refurbishment']],
}
const SCHEME_COUNT: Record<string, number> = { RDSS: 11, DDUGJY: 5, IPDS: 4, MKVSY: 8, NEW_PSS: 5, STATE_PLAN: 6, CAPEX: 3, OTHER: 3 }

const AGENCIES = [
  ['Shakti Infra Services', 'Amit Kumar', 'shaktiinfra'],
  ['Maa Electrical Contractors', 'Ravi Shankar', 'maaelectrical'],
  ['Powerline Projects', 'Deepak Singh', 'powerline'],
  ['Bihar Grid Works Pvt. Ltd.', 'Sanjay Mehta', 'bihargrid'],
  ['Eastern Electrical EPC', 'Vikash Raj', 'easternepc'],
  ['Magadh Infra Builders', 'Rohit Verma', 'magadhinfra'],
  ['Sone Valley Electricals', 'Pankaj Mishra', 'sonevalley'],
  ['Ganga Power Constructions', 'Alok Ranjan', 'gangapower'],
] as const

const REMARKS = [
  'Foundation work completed at {n} locations; curing in progress.',
  'Conductor stringing done for {n}.{n} km stretch. Shutdown taken 10:00–14:00.',
  '{n}40 meters installed this fortnight across Wards {n}–{n}.',
  'Cable laying completed between RMU-{n} and RMU-{m}; HDD crossing done.',
  '{n}8 poles erected and concreted. DT plinths cast at {n} locations.',
  'Transformer received at site, placed on plinth and oil filtration started.',
  '{n}2 agricultural connections released; service lines and meters fixed.',
]
const RETURN_REMARKS = ['Photos do not show the DT plinth. Please re-upload with a wide-angle shot.', 'Claimed km does not match patrolling register. Attach measurement sheet.', 'Earthing not visible in evidence. Re-submit after rectification.']
const REJECT_REMARKS = ['Site visit found work not as claimed.', 'Evidence photos are from a different location.']
const BILL_RETURN = ['Measurement book copy not attached.', 'GST invoice amount does not match the claim. Please correct.']
const INSPECTION_NOTES: [string, string][] = [
  ['SATISFACTORY', 'Work quality satisfactory. Labour PPE compliance good.'],
  ['SATISFACTORY', 'Danger boards missing on 3 poles. Agency instructed to install within 7 days.'],
  ['SATISFACTORY', 'Earthing pit covers missing at two DT locations.'],
  ['UNSATISFACTORY', 'Conductor sag exceeds permissible limit between P-14 and P-17. Re-stringing required.'],
]
const fill = (s: string) => s.replace(/\{n\}/g, () => String(int(1, 9))).replace('{m}', String(int(10, 19)))

function evidenceSvg(caption: string, lat: number, lng: number, at: Date, hue: number) {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,30%)"/><stop offset="1" stop-color="hsl(${hue + 35},55%,58%)"/></linearGradient></defs>
<rect width="800" height="600" fill="url(#g)"/>
<path d="M0 470 L160 360 L280 420 L440 250 L600 340 L800 220 L800 600 L0 600Z" fill="rgba(0,0,0,.28)"/>
<g stroke="rgba(255,255,255,.75)" stroke-width="5" fill="none"><path d="M520 90 v330"/><path d="M480 130 h80 M465 165 h110"/><path d="M300 150 v280"/><path d="M270 185 h60 M258 215 h84"/></g>
<path d="M300 185 Q410 230 520 130 M300 215 Q410 260 520 165" stroke="rgba(255,255,255,.45)" stroke-width="2" fill="none"/>
<rect y="500" width="800" height="100" fill="rgba(0,0,0,.55)"/>
<text x="24" y="538" font-family="Arial,sans-serif" font-size="24" font-weight="bold" fill="#fff">${esc(caption)}</text>
<text x="24" y="574" font-family="Arial,sans-serif" font-size="18" fill="#ffcb47">Lat ${lat.toFixed(5)}  Long ${lng.toFixed(5)}  ·  ${at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</text>
</svg>`
}

// Minimal one-page PDF used as a placeholder bill document
function billPdf(lines: string[]) {
  const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 60 ${760 - i * 22} Td (${l.replace(/[()\\]/g, '')}) Tj ET`).join('\n')
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return out
}

// ---------- main ----------
const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
const one = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await client.query(sql, p)).rows[0] as T
const exec = (sql: string, p: unknown[] = []) => client.query(sql, p)

if ((await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM users')).n > 0) {
  console.error('Database already has data. Run `npm run db:reset` to wipe and reseed.')
  process.exit(1)
}

await exec('BEGIN')
const pwHash = await hashPassword(PASSWORD)
let people = 0
const nextPerson = () => PEOPLE[people++ % PEOPLE.length]
const mobile = () => `9${int(100000000, 999999999)}`

const districtId: Record<string, number> = {}
for (const d of DISTRICTS) districtId[d] = (await one<{ id: number }>('INSERT INTO districts (name) VALUES ($1) RETURNING id', [d])).id

const user = async (loginId: string, name: string, designation: string, role: string, extra: Record<string, unknown> = {}) => {
  const cols = ['login_id', 'name', 'designation', 'role', 'mobile', 'password_hash', ...Object.keys(extra)]
  const vals = [loginId, name, designation, role, mobile(), pwHash, ...Object.values(extra)]
  return (await one<{ id: string }>(`INSERT INTO users (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, vals)).id
}

const adminId = await user('admin', 'System Administrator', 'IT Cell', 'ADMIN', { email: 'admin@sbpdcl.co.in' })
const gmId = await user('gm.projects', 'Santhosh Kumar', 'General Manager (Projects)', 'OFFICER', { email: 'santhosh.kumar@sbpdcl.co.in', employee_id: 'SB1002' })

interface Section { id: number; name: string; jee: string; aee: string }
interface Division { id: number; name: string; district: string; eee: string; sections: Section[]; circle: (typeof circles)[number] }
const circles: { code: string; name: string; lat: number; lng: number; id: number; ese: string; divisions: Division[] }[] = []
for (const c of CIRCLES) {
  const id = (await one<{ id: number }>('INSERT INTO circles (code, name) VALUES ($1,$2) RETURNING id', [c.code, c.name])).id
  const circle = { ...c, id, ese: await user(`ese@${slug(c.name)}`, c.code === 'GAYA' ? 'Anil Prasad' : nextPerson(), 'Electrical Superintending Engineer (ESE)', 'OFFICER', { circle_id: id }), divisions: [] as Division[] }
  for (const d of c.divisions) {
    const did = (await one<{ id: number }>('INSERT INTO divisions (circle_id, name) VALUES ($1,$2) RETURNING id', [id, d.name])).id
    const div: Division = { id: did, name: d.name, district: d.district, eee: await user(`eee@${slug(d.name)}`, nextPerson(), 'Executive Electrical Engineer (EEE)', 'OFFICER', { division_id: did }), sections: [], circle }
    for (const sd of d.subs) {
      const sid = (await one<{ id: number }>('INSERT INTO subdivisions (division_id, name) VALUES ($1,$2) RETURNING id', [did, sd])).id
      const aee = await user(`aee@${slug(sd)}`, sd === 'Sherghati' ? 'Priya Sinha' : nextPerson(), 'Assistant Electrical Engineer (AEE)', 'ENGINEER', { subdivision_id: sid })
      for (const k of [1, 2]) {
        const secName = `${sd}-${k}`
        const secId = (await one<{ id: number }>('INSERT INTO sections (subdivision_id, name) VALUES ($1,$2) RETURNING id', [sid, secName])).id
        const jee = await user(`jee@${slug(secName)}`, nextPerson(), 'Junior Electrical Engineer (JEE)', 'ENGINEER', { section_id: secId })
        div.sections.push({ id: secId, name: secName, jee, aee })
      }
    }
    circle.divisions.push(div)
  }
  circles.push(circle)
}

const schemeId: Record<string, number> = {}
for (const s of SCHEMES) {
  schemeId[s.code] = (await one<{ id: number }>(
    `INSERT INTO schemes (code, short_name, project_prefix, name, funding, nodal_agency, description, start_year, end_year)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [s.code, s.short, s.prefix, s.name, s.funding, s.nodal, s.desc, s.start, s.end],
  )).id
}

const agencies: { id: string; name: string; userId: string; userName: string }[] = []
for (const [i, [name, person, s]] of AGENCIES.entries()) {
  const gstin = `10AAB${'CDEFGHJK'[i]}${String(1000 + i * 137).slice(0, 4)}${'PQRSTUVW'[i]}1Z${i}`
  const a = await one<{ id: string }>(
    `INSERT INTO agencies (name, gstin, contact_person, email, phone, address) VALUES ($1,$2,$3,$4,$5,'Patna, Bihar') RETURNING id`,
    [name, gstin, person, `projects@${s}.example.in`, mobile()],
  )
  const first = person.split(' ')[0].toLowerCase()
  const uid = await user(`${first}@${s}`, person, 'Site Engineer', 'AGENCY', { agency_id: a.id, email: `${first}@${s}.example.in` })
  agencies.push({ id: a.id, name, userId: uid, userName: person })
}

// ---------- projects ----------
const allDivisions = circles.flatMap((c) => c.divisions)
const divByName = (n: string) => allDivisions.find((d) => d.name === n)!
const FIXED = [ // matches the reference screenshot
  { scheme: 'DDUGJY', name: 'Rural distribution network strengthening', category: 'Network Strengthening', div: 'Gaya Rural', agency: 0, perf: 0.96, age: 520 },
  { scheme: 'MKVSY', name: 'Distribution transformer augmentation', category: 'Transformer Augmentation', div: 'Daudnagar', agency: 1, perf: 0.92, age: 240 },
  { scheme: 'OTHER', name: '33 kV line refurbishment', category: 'Line Refurbishment', div: 'Kankarbagh', agency: 2, perf: 0.85, age: 200 },
  { scheme: 'RDSS', name: '11 kV feeder separation – Cluster A', category: 'Feeder Separation', div: 'Bhabhua', agency: 3, perf: 0.8, age: 260 },
  { scheme: 'NEW_PSS', name: 'New 33/11 kV PSS – Sonhan', category: '33/11 kV Substation', div: 'Bhabhua', agency: 4, perf: 0.75, age: 330 },
  { scheme: 'MKVSY', name: 'Agricultural connections – Sherghati block', category: 'Agricultural Connections', div: 'Sherghati', agency: 0, perf: 0.93, age: 180 },
]
type Plan = { scheme: string; name: string; category: string; div: Division; agency: (typeof agencies)[number]; perf: number; age: number }
const plans: Plan[] = FIXED.map((f) => ({ ...f, div: divByName(f.div), agency: agencies[f.agency] }))
let cluster = 0
for (const [scheme, n] of Object.entries(SCHEME_COUNT)) {
  for (let k = plans.filter((p) => p.scheme === scheme).length; k < n; k++) {
    const div = rnd() < 0.3 ? pick(circles[0].divisions) : pick(allDivisions) // Gaya gets extra work for the demo
    const [tpl, category] = pick(TEMPLATES[scheme])
    const name = tpl.replace('{p}', pick(div.sections).name.replace(/-\d$/, '')).replace('{c}', String.fromCharCode(66 + cluster++ % 25))
    const roll = rnd()
    plans.push({
      scheme, name, category, div, agency: pick(agencies),
      perf: roll < 0.3 ? between(1.02, 1.12) : roll < 0.7 ? between(0.95, 1.03) : roll < 0.88 ? between(0.84, 0.95) : between(0.6, 0.84),
      age: roll > 0.94 ? int(5, 25) : int(80, 560),
    })
  }
}

let subCount = 0, mediaCount = 0, billCount = 0
const writeFileAt = async (bucket: Bucket, key: string, body: string, mime: string) => { await storage.put(bucket, key, Readable.from([Buffer.from(body)]), 50 * 1024 * 1024, mime) }
const audit = (at: Date, actor: string, name: string, action: string, entity: string, id: string, after: unknown) =>
  exec(`INSERT INTO audit_log (at, actor_id, actor_role, actor_name, action, entity, entity_id, after) VALUES ($1,$2,(SELECT role FROM users WHERE id=$2),$3,$4,$5,$6,$7)`,
    [at, actor, name, action, entity, id, JSON.stringify(after)])
const nameOf = new Map<string, string>()
for (const r of (await client.query<{ id: string; name: string }>('SELECT id, name FROM users')).rows) nameOf.set(r.id, r.name)

for (const plan of plans) {
  const cat = CATEGORY[plan.category]
  const start = addDays(TODAY, -plan.age)
  start.setHours(10, 0, 0, 0)
  const duration = int(cat.days[0], cat.days[1])
  const target = addDays(start, duration)
  const sanctioned = +between(cat.cost[0], cat.cost[1]).toFixed(2)
  const awarded = +(sanctioned * between(0.86, 0.98)).toFixed(4)
  const code = await nextProjectCode(client, schemeId[plan.scheme], start)
  const project = await one<{ id: string }>(
    `INSERT INTO projects (code, name, category, scheme_id, division_id, agency_id, loa_number, loa_date, sanctioned_cr, awarded_cr,
       start_date, target_date, created_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [code, plan.name, plan.category, schemeId[plan.scheme], plan.div.id, plan.agency.id, `SBPDCL/LOA/${code}`, iso(addDays(start, -int(10, 40))),
     sanctioned, awarded, iso(start), iso(target), adminId, addDays(start, -30)],
  )

  const template = (await one<{ milestones: { name: string; weight: number }[] }>('SELECT milestones FROM project_categories WHERE name = $1', [plan.category])).milestones
  const ms: { id: string; name: string; weight: number; ps: Date; pe: Date }[] = []
  for (const [i, m] of planMilestones(template, start, target).entries()) {
    const r = await one<{ id: string }>(
      `INSERT INTO milestones (project_id, seq, name, weight, planned_start, planned_end, criteria) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [project.id, i + 1, m.name, m.weight, m.start, m.end, m.criteria])
    ms.push({ id: r.id, name: m.name, weight: m.weight, ps: new Date(m.start), pe: new Date(m.end) })
  }

  // Sites: villages in sections of the executing division
  const nSites = int(cat.sites[0], cat.sites[1])
  const used = new Set<string>()
  const sites: { id: string; name: string; lat: number; lng: number; weight: number; perf: number; sec: Section; progress: number[]; open: boolean[] }[] = []
  const divCenter = { lat: plan.div.circle.lat + between(-0.15, 0.15), lng: plan.div.circle.lng + between(-0.15, 0.15) }
  for (let k = 0; k < nSites; k++) {
    let v = nSites === 1 ? plan.name.split('– ').pop()!.replace(' block', '') : pick(VILLAGES)
    while (used.has(v)) v = pick(VILLAGES)
    used.add(v)
    const sec = pick(plan.div.sections)
    const lat = divCenter.lat + between(-0.08, 0.08), lng = divCenter.lng + between(-0.08, 0.08)
    const weight = nSites === 1 ? 1 : int(1, 3)
    const s = await one<{ id: string }>(
      `INSERT INTO project_sites (project_id, seq, name, section_id, district_id, lat, lng, weight) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [project.id, k + 1, v, sec.id, districtId[plan.div.district], lat, lng, weight])
    sites.push({ id: s.id, name: v, lat, lng, weight, perf: plan.perf * between(0.95, 1.06), sec, progress: ms.map(() => 0), open: ms.map(() => false) })
    await exec(`INSERT INTO site_progress (site_id, milestone_id) SELECT $1, id FROM milestones WHERE project_id = $2`, [s.id, project.id])
  }
  const totalW = sites.reduce((a, s) => a + s.weight, 0)
  // Physical progress as a fraction 0–1 (weights and progress are both 0–100)
  const physicalNow = () => ms.reduce((a, m, i) => a + m.weight * sites.reduce((b, s) => b + s.weight * s.progress[i], 0) / totalW, 0) / 10000

  // Bills state
  let billed = 0 // rupees claimed in non-rejected bills
  let nextBill = addDays(start, int(45, 70))
  let lastApproval: Date | null = null

  for (let t = addDays(start, int(20, 40)); t < TODAY; t = addDays(t, int(21, 38))) {
    // ---- progress ----
    for (const site of sites) {
      for (const [i, m] of ms.entries()) {
        if (site.open[i] || site.progress[i] >= 100) continue
        // Agencies report work done up to roughly when the engineer will look at it.
        const window = (t.getTime() + 12 * DAY - m.ps.getTime()) / (m.pe.getTime() - m.ps.getTime())
        if (window <= 0) continue
        let goal = Math.min(100, Math.round(100 * Math.min(1, window) * site.perf + between(-3, 5)))
        if (window > 1.25 && site.perf > 0.8) goal = 100
        if (goal <= site.progress[i] || (goal - site.progress[i] < 6 && goal < 100)) continue

        const submittedAt = new Date(t.getTime() + int(9, 17) * 3600000 + int(0, 3) * DAY)
        if (submittedAt > TODAY) continue
        const recent = addDays(t, 40) > TODAY
        const reviewAt = recent && rnd() < 0.5 ? addDays(TODAY, between(0.3, 6)) : addDays(submittedAt, between(0.8, 5))
        const reviewer = rnd() < 0.7 ? site.sec.jee : site.sec.aee
        const geoOff = rnd() < 0.08
        let status = 'APPROVED'
        if (reviewAt > TODAY) status = (TODAY.getTime() - submittedAt.getTime()) / DAY > 2 && rnd() < 0.2 ? 'RETURNED' : 'SUBMITTED'
        else if (rnd() < 0.04) status = 'REJECTED'
        const reviewedAt = status === 'SUBMITTED' ? null : minDate(reviewAt, addDays(TODAY, -0.05))
        const mode = rnd() < 0.6 ? 'SITE_VISIT' : 'DESK'

        const sub = await one<{ id: string }>(
          `INSERT INTO submissions (project_id, site_id, milestone_id, submitted_by, previous_progress, reported_progress, remarks, status, geo_match,
             reviewed_by, reviewed_at, review_mode, submitted_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
          [project.id, site.id, m.id, plan.agency.userId, site.progress[i], goal, fill(pick(REMARKS)), status, !geoOff,
           reviewedAt ? reviewer : null, reviewedAt, reviewedAt ? mode : null, submittedAt, reviewedAt ?? submittedAt])
        subCount++
        const ev = async (from: string | null, to: string, actor: string, at: Date, remark: string | null = null) => {
          await exec(`INSERT INTO submission_events (submission_id, from_status, to_status, actor_id, actor_name, remark, at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [sub.id, from, to, actor, nameOf.get(actor), remark, at])
          await audit(at, actor, nameOf.get(actor)!, `submission.${to.toLowerCase()}`, 'submission', sub.id, { status: to, remark })
        }
        await ev(null, 'SUBMITTED', plan.agency.userId, submittedAt)
        if (status === 'APPROVED') await ev('SUBMITTED', 'APPROVED', reviewer, reviewedAt!, mode === 'SITE_VISIT' ? 'Checked on site.' : null)
        if (status === 'RETURNED') await ev('SUBMITTED', 'RETURNED', reviewer, reviewedAt!, pick(RETURN_REMARKS))
        if (status === 'REJECTED') await ev('SUBMITTED', 'REJECTED', reviewer, reviewedAt!, pick(REJECT_REMARKS))

        const photos = addDays(submittedAt, 150) > TODAY ? int(1, 2) : 1
        for (let k = 0; k < photos; k++) {
          const off = geoOff && k === 0
          const pLat = off ? site.lat + 0.014 : site.lat + between(-0.0012, 0.0012)
          const pLng = off ? site.lng + 0.009 : site.lng + between(-0.0012, 0.0012)
          const taken = new Date(submittedAt.getTime() - int(1, 72) * 3600000)
          const caption = `${site.name} · ${m.name} – ${pick(['site overview', 'work front', 'close-up', 'material at site', 'safety check'])}`
          const svg = evidenceSvg(caption, pLat, pLng, taken, int(185, 255))
          const key = `projects/${project.id}/seed-${subCount}-${k}.svg`
          await writeFileAt('media', key, svg, 'image/svg+xml')
          await exec(
            `INSERT INTO media (project_id, site_id, milestone_id, submission_id, kind, storage_key, sha256, bytes, mime, original_name, caption, taken_at, lat, lng, gps_accuracy_m, uploaded_by, uploaded_at)
             VALUES ($1,$2,$3,$4,'PHOTO',$5,$6,$7,'image/svg+xml',$8,$9,$10,$11,$12,$13,$14,$15)`,
            [project.id, site.id, m.id, sub.id, key, createHash('sha256').update(svg).digest('hex'), Buffer.byteLength(svg), `IMG_${subCount}_${k}.jpg`,
             caption, taken, pLat, pLng, int(4, 20), plan.agency.userId, submittedAt])
          mediaCount++
        }

        if (status === 'APPROVED') {
          site.progress[i] = goal
          lastApproval = reviewedAt
          await exec(`UPDATE site_progress SET progress = $3::numeric, actual_end = CASE WHEN $3::numeric >= 100 THEN $4::date ELSE NULL END WHERE site_id = $1 AND milestone_id = $2`,
            [site.id, m.id, goal, iso(reviewedAt!)])
        } else if (status !== 'REJECTED') site.open[i] = true
      }
    }

    // ---- bills: agency claims value of approved work not yet billed ----
    if (t >= nextBill) {
      nextBill = addDays(t, int(35, 60))
      const workDone = Math.round(awarded * 1e7 * physicalNow())
      const claim = workDone - billed
      if (claim > 200000) {
        billCount++
        const submittedAt = addDays(t, between(0.5, 3))
        if (submittedAt > TODAY) continue
        const verifyAt = addDays(submittedAt, between(2, 30))
        const approveAt = addDays(verifyAt, between(2, 16))
        const payAt = addDays(approveAt, between(3, 24))
        let status = verifyAt > TODAY ? (rnd() < 0.12 ? 'RETURNED' : 'SUBMITTED') : approveAt > TODAY ? 'VERIFIED' : payAt > TODAY ? 'APPROVED' : 'PAID'
        const verifier = sites[0].sec.aee
        if (status === 'PAID' && rnd() < 0.03) status = 'REJECTED'
        const verified = Math.round(claim * between(0.96, 1) * 100) / 100
        const approved = Math.round(verified * between(0.98, 1) * 100) / 100
        const billNo = `RA-${String(billCount).padStart(3, '0')}/${start.getFullYear()}`
        const b = await one<{ id: string }>(
          `INSERT INTO bills (project_id, agency_bill_no, bill_date, period_from, period_to, description, amount_claimed, amount_approved, amount_paid, status,
             submitted_by, submitted_at, approved_by, approved_at, paid_by, paid_at, paid_on, payment_ref, updated_at, amount_verified, verified_by, verified_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
          [project.id, billNo, iso(submittedAt), iso(addDays(t, -45)), iso(t), `Running account bill for work done up to ${iso(t)} (${(physicalNow() * 100).toFixed(1)}% physical).`,
           claim, ['APPROVED', 'PAID'].includes(status) ? approved : null, status === 'PAID' ? approved : null, status,
           plan.agency.userId, submittedAt,
           ['APPROVED', 'PAID', 'REJECTED'].includes(status) ? plan.div.eee : null, ['APPROVED', 'PAID'].includes(status) ? approveAt : null,
           status === 'PAID' ? adminId : null, status === 'PAID' ? payAt : null, status === 'PAID' ? iso(payAt) : null,
           status === 'PAID' ? `UTR${int(100000000, 999999999)}` : null,
           status === 'PAID' ? payAt : status === 'APPROVED' ? approveAt : status === 'VERIFIED' ? verifyAt : submittedAt,
           ['VERIFIED', 'APPROVED', 'PAID', 'REJECTED'].includes(status) ? verified : null,
           ['VERIFIED', 'APPROVED', 'PAID', 'REJECTED'].includes(status) ? verifier : null,
           ['VERIFIED', 'APPROVED', 'PAID', 'REJECTED'].includes(status) ? verifyAt : null])
        const bev = async (from: string | null, to: string, actor: string, at: Date, amount: number | null, remark: string | null = null) => {
          await exec(`INSERT INTO bill_events (bill_id, from_status, to_status, actor_id, actor_name, amount, remark, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [b.id, from, to, actor, nameOf.get(actor), amount, remark, at])
          await audit(at, actor, nameOf.get(actor)!, `bill.${to.toLowerCase()}`, 'bill', b.id, { status: to, amount })
        }
        await bev(null, 'SUBMITTED', plan.agency.userId, submittedAt, claim)
        if (['VERIFIED', 'APPROVED', 'PAID', 'REJECTED'].includes(status)) await bev('SUBMITTED', 'VERIFIED', verifier, verifyAt, verified, 'Quantities checked against measurement book.')
        if (['APPROVED', 'PAID'].includes(status)) await bev('VERIFIED', 'APPROVED', plan.div.eee, approveAt, approved)
        if (status === 'PAID') await bev('APPROVED', 'PAID', adminId, payAt, approved)
        if (status === 'RETURNED') await bev('SUBMITTED', 'RETURNED', verifier, minDate(addDays(submittedAt, 3), addDays(TODAY, -0.1)), null, pick(BILL_RETURN))
        if (status === 'REJECTED') await bev('VERIFIED', 'REJECTED', plan.div.eee, approveAt, null, 'Duplicate of an earlier claim.')
        if (status !== 'REJECTED') billed += claim

        const pdf = billPdf([`${plan.agency.name}`, `Running Account Bill ${billNo}`, `Project: ${code} – ${plan.name}`, `Amount claimed: Rs ${claim.toLocaleString('en-IN')}`, `Bill date: ${iso(submittedAt)}`])
        const key = `projects/${project.id}/bill-${billCount}.pdf`
        await writeFileAt('documents', key, pdf, 'application/pdf')
        await exec(
          `INSERT INTO media (project_id, bill_id, kind, storage_key, sha256, bytes, mime, original_name, caption, uploaded_by, uploaded_at)
           VALUES ($1,$2,'DOCUMENT',$3,$4,$5,'application/pdf',$6,$7,$8,$9)`,
          [project.id, b.id, key, createHash('sha256').update(pdf).digest('hex'), Buffer.byteLength(pdf), `${billNo.replace('/', '-')}.pdf`, `Invoice ${billNo}`, plan.agency.userId, submittedAt])
      }
    }
  }

  // Inspections
  if (plan.age > 60) {
    for (let k = 0, nIns = int(0, 3); k < nIns; k++) {
      const [outcome, notes] = pick(INSPECTION_NOTES)
      const site = pick(sites)
      await exec(`INSERT INTO inspections (project_id, site_id, inspector_id, inspected_on, outcome, notes) VALUES ($1,$2,$3,$4,$5,$6)`,
        [project.id, site.id, site.sec.aee, iso(addDays(TODAY, -int(3, Math.min(plan.age, 150)))), outcome, notes])
    }
  }
  await exec('UPDATE projects SET updated_at = $2 WHERE id = $1', [project.id, lastApproval ?? addDays(start, -30)])
}

await exec(`INSERT INTO audit_log (actor_id, actor_role, actor_name, action, entity, entity_id) VALUES ($1, 'ADMIN', 'System Administrator', 'system.seed', 'database', 'seed')`, [adminId])
// Sanity: no project may have been paid more than its awarded value.
const over = await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM projects p JOIN project_finance f ON f.project_id = p.id WHERE f.approved_cr > p.awarded_cr + 0.0001`)
if (over.n > 0) throw new Error(`Seed bug: ${over.n} project(s) have bills approved above the awarded value`)
await exec('COMMIT')
const counts = await one<{ sites: number; users: number }>(`SELECT (SELECT COUNT(*) FROM project_sites) AS sites, (SELECT COUNT(*) FROM users) AS users`)
await client.end()
console.log(`✔ Seeded ${plans.length} projects at ${counts.sites} sites, ${subCount} progress updates, ${billCount} bills, ${mediaCount} photos, ${counts.users} users`)
console.log(`\nDemo logins (password for all: ${PASSWORD})`)
console.table([
  { role: 'OFFICER · HQ (all circles)', login: 'gm.projects  (or santhosh.kumar@sbpdcl.co.in)' },
  { role: 'OFFICER · ESE Gaya circle', login: 'ese@gaya' },
  { role: 'OFFICER · EEE Sherghati division', login: 'eee@sherghati' },
  { role: 'ENGINEER · AEE Sherghati subdivision', login: 'aee@sherghati' },
  { role: 'ENGINEER · JEE Dobhi-1 section', login: 'jee@dobhi-1' },
  { role: 'AGENCY · Shakti Infra Services', login: 'amit@shaktiinfra' },
  { role: 'ADMIN · IT Cell', login: 'admin' },
])
