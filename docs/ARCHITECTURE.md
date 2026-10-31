# Architecture

**Core idea:** a **project** is one Letter of Award (LOA): one agency, one scheme, one budget, carried out at one or more **sites** (villages). Physical progress and quality of work are the main measures. Money is tracked alongside them, against the value of approved work.

- **Progress:** agency submits (per site and milestone) → **engineer** (JEE/AEE) checks it and rates quality → **officer** (EEE/ESE) approves. Only approved progress counts.
- **Bills:** agency raises → **engineer** verifies → **officer** approves → **IT Cell** disburses. "Spent" is what has actually been disbursed.

Every photo and document is tied to a project, site and milestone, bill or inspection, so every figure can be traced back to its evidence.

## 1. System overview (demo deployment)

```mermaid
flowchart LR
  U[Agency, engineers, officers, IT Cell<br/>phone or desktop browser] -->|HTTPS| CF[CloudFront]
  CF -->|"/*"| S3W[(S3 · website)]
  CF -->|"/api/* + secret header"| API
  CF -->|"/pgadmin*"| PGA
  subgraph EC2 [EC2 t4g.micro · ARM64 · Docker]
    API[API container<br/>Node.js 22 · Fastify]
    PGA[pgAdmin container<br/>read-only viewer]
    DB[(PostgreSQL 16 container)]
    API --> DB
    PGA --> DB
  end
  API --> S3M[(S3 · media<br/>photos, videos)]
  API --> S3D[(S3 · documents<br/>bills, LOA, backups)]
  API --> CW[CloudWatch Logs]
  API --> SSM[SSM Parameter Store<br/>secrets]
  ECR[(ECR · API image)] -.pull.-> API
```

Region: Sydney (`ap-southeast-2`), because of the demo account's limits. Production goes to Mumbai with ECS Fargate and RDS; see [DEPLOY.md](DEPLOY.md#moving-to-production). Infrastructure is AWS CDK in `infra/`.

| Layer | Choice | Why |
|---|---|---|
| Website | React 18, Vite, TypeScript, Tailwind, Recharts, Leaflet (OpenStreetMap tiles) | Static files served from S3/CloudFront; works on low-end Android phones |
| API | Node.js 22, **Fastify 5**, Zod, `pg` with plain SQL | Fast and simple; hand-written SQL keeps access rules and reports explicit |
| Database | **PostgreSQL 16** | Strict constraints for the workflow; views compute progress and money |
| Files | S3 (local disk when developing) through one storage interface | Files are never public; the app gives out 15-minute links that redirect to a 5-minute S3 link |
| Login | Built in: `users` table with roles, scrypt password hashes, 6-digit code as a second step, short-lived token plus a refresh cookie | No extra service or cost |
| Data viewer | pgAdmin 9 behind CloudFront, using a read-only database role | Lets non-technical staff look at the data safely |

## 2. Offices, roles and logins

**Office hierarchy:** Circle → Division → Subdivision → Section. Each SBPDCL login belongs to one office, which decides what it can see.

| Role | Posts (examples) | Sees | Does |
|---|---|---|---|
| AGENCY | `amit@shaktiinfra` | Its agency's projects (IT Cell can narrow this to selected projects) | Submits progress with geo-tagged photos; raises bills |
| ENGINEER | JEE `jee@dobhi-1` (section), AEE `aee@sherghati` (subdivision) | Projects with a site in their area | Checks progress for their sites (site visit or desk), **rates quality**, forwards or returns; verifies bills; records inspections |
| OFFICER | EEE `eee@sherghati` (division), ESE `ese@gaya` (circle), HQ `gm.projects` | Projects their division/circle executes; HQ sees all | **Final approval** of progress and bills for projects they execute; revises plans and deletes unused milestones; records inspections; HQ edits milestone templates |
| ADMIN | `admin` (IT Cell) | Everything | Registers and edits projects from the LOA (or Excel import); users, agencies, schemes, templates, audit; **disburses** approved bills |

**Logins belong to posts, not people.** When an officer is transferred, IT Cell *hands over* the login: new holder's name and mobile, and old sessions end. Every event stores the holder's name at that moment, so history still shows who actually acted.

Anything outside a login's area returns *404 Not found*, so the API never confirms it exists.

## 3. Approval flows

```mermaid
stateDiagram-v2
  direction LR
  state "Progress (one site + one milestone)" as P {
    [*] --> SUBMITTED: Agency + photos
    SUBMITTED --> VERIFIED: Engineer · site visit/desk · quality rating
    SUBMITTED --> RETURNED: Engineer (remark)
    SUBMITTED --> REJECTED: Engineer (remark)
    VERIFIED --> APPROVED: Officer
    VERIFIED --> RETURNED: Officer (remark)
    VERIFIED --> REJECTED: Officer (remark)
    RETURNED --> SUBMITTED: Agency corrects
  }
```

```mermaid
stateDiagram-v2
  direction LR
  state "Bill" as B {
    [*] --> SUBMITTED: Agency + invoice
    SUBMITTED --> VERIFIED: Engineer (may reduce amount)
    SUBMITTED --> RETURNED: Engineer
    VERIFIED --> APPROVED: Officer (≤ verified amount)
    VERIFIED --> RETURNED: Officer
    VERIFIED --> REJECTED: Officer
    RETURNED --> SUBMITTED: Agency
    APPROVED --> PAID: IT Cell records UTR + date
  }
```

**Rules enforced by the API:**
- Only one open progress update per site and milestone at a time. Reported % must be higher than the approved %.
- The engineer must choose *site visit* or *desk review* and a **quality rating** before forwarding.
- An officer can only decide for projects their division or circle executes (HQ: all).
- **Bills:** new and resubmitted claims must fit within the awarded value, counting bills still under review. Going beyond the value of approved work needs a written reason at verify/approve. Disbursement can't exceed the approved amount.
- A photo already attached as evidence can't be uploaded again for other work. A photo from an abandoned form can be reused.

## 4. Progress, plans and quality

**Milestones and points:** each project's milestones share **100 points**.
- They're copied from a **template** for the type of work: 11 kV line, 33 kV line, DTR installation, LT line / AB cable, new 33/11 kV PSS.
- Templates are maintained by IT Cell or HQ. Each one sets the points, the usual timeline window and what counts as done.
- On a project, the admin or executing officer can **revise the plan** (a reason is required and every revision is kept), or **delete a milestone that has no progress updates**. Its points are then shared among the others in proportion.

**Calculations** (database views `site_metrics`, `project_metrics`, `project_finance`):
- **Site physical %** = Σ (milestone points × approved % at that site) ÷ 100.
- **Project physical %** = the same, with each milestone's % averaged across sites by site share.
- **Planned %** = how much of each milestone's planned window has passed today, weighted the same way.
- **Status:** *Not started* (nothing done, under 5% planned), *At risk* (more than 6 points behind plan), *Delayed* (more than 15 behind), or *On hold* / *Completed*.
- **Value of work done** = awarded value × physical %. **Billable now** = work done − (bills approved + bills under review).

**Quality of work** is one scale: **Good / Satisfactory / Unsatisfactory**.
- Engineers give it on every progress check, and engineers or officers give it when they record an **inspection** (site, date, findings, photos).
- Each project shows its **latest** rating on the dashboard and project page; the details are in its Inspections and Progress updates tabs.

## 5. Data model

The schema is built by the migrations in [`backend/db/migrations/`](../backend/db/migrations/) (`001_init.sql` → `007_work_quality.sql`). They run automatically when the API starts.

| Area | Tables / views |
|---|---|
| Offices | `circles → divisions → subdivisions → sections`, view `section_tree`; `districts` |
| Masters | `schemes` (with project-code prefix), `project_categories` (milestone templates), `agencies` |
| People | `users` (post `login_id`, role, office or agency, current holder), `sessions`, `login_challenges`, `user_projects` |
| Works | `projects` (scheme, executing division, agency, sanctioned and awarded ₹ Cr, LOA number/date/copy), `project_sites` (village, section, GPS, geofence, share), `milestones`, `plan_revisions`, `site_progress` (approved % per site × milestone) |
| Progress | `submissions` (status, engineer review mode, `quality`, `approved_by`/`approved_at`), `submission_events` |
| Money | `bills` (claimed → verified → approved → paid, payment ref), `bill_events`; view `project_finance` |
| Quality | `inspections` (site, date, `outcome` = quality rating, notes), enum `work_quality` |
| Evidence | `media` (photo/video/document, SHA-256, GPS, linked to a submission, bill, inspection or LOA) |
| Audit | `audit_log`, append-only (a trigger blocks UPDATE/DELETE), with the post holder's name |

## 6. API (`/api/v1`)

| Area | Endpoints |
|---|---|
| Login | `POST /auth/login` → `POST /auth/otp`; `POST /auth/refresh`, `/auth/logout`, `/auth/change-password`; `GET /auth/me` |
| Reference | `GET /offices`, `/districts`, `/schemes`, `/agencies`, `/categories` · admin: `POST /schemes`, `POST/PATCH /agencies` · admin or HQ: `POST/PUT /categories` (templates) |
| Projects | `GET /projects` (filters: `schemeId`, `divisionId`, `sectionId`, `projectId`, `agencyId`, `status`, `q`), `GET /projects/:id`, `/curve`, `/media`, `/inspections`, `/plan-revisions`, `GET /sites` (map) · admin: `POST /projects`, `PATCH /projects/:id`, `POST /projects/:id/sites`, `GET /projects/import/template`, `POST /projects/import` · admin/officer: `PUT /projects/:id/milestones` (revise or delete milestones) |
| Progress | `GET /submissions`, `/submissions/counts`, `/submissions/:id` · agency: `POST /submissions` · `POST /submissions/:id/transition` `{to, version, reviewMode, quality, remark, …}` |
| Bills | `GET /bills`, `/bills/counts`, `/bills/:id` · agency: `POST /bills` · `POST /bills/:id/transition` `{to, version, amountVerified / amountApproved / amountPaid, paymentRef, paidOn}` |
| Quality | engineer/officer: `POST /inspections` `{projectId, siteId, inspectedOn, outcome, notes, mediaIds}` |
| Files | `POST /media` (multipart), `GET /media/:id/file?t=` (signed link → S3), `DELETE /media/:id` (only if not yet attached) |
| Admin | `GET/POST/PATCH /users` (PATCH = edit or hand over), `POST /users/:id/reset-password`, `GET/PUT /users/:id/projects`, `GET /audit` |
| Dashboard and reports | `GET /dashboard` (same filters as `/projects`): KPIs, monthly planned/approved/paid, breakdowns |

## 7. Security

- **Network:** the server only accepts traffic from CloudFront (AWS's managed address list). `/api` also requires a secret header that CloudFront adds. No SSH; admin access is through SSM Session Manager with the instance role.
- **Login:**
  - Passwords are hashed with scrypt, with one generic error for wrong ID or password.
  - An account locks for 15 minutes after 5 failures; logins are limited to 10 per minute per IP.
  - The 6-digit code expires in 5 minutes and allows 5 attempts. **It's shown on screen in the demo; production needs an SMS gateway.**
- **Sessions:**
  - The access token lasts 15 minutes and is held in memory.
  - The refresh token is an httpOnly, SameSite=Strict cookie, rotated on every use and stored only as a hash.
  - Deactivating a user, handing over a login or changing a password ends their sessions.
- **Requests:** every request body is validated (Zod); Helmet headers and rate limits are on.
- **Files:** S3 buckets are private and files are served through short-lived signed links. Evidence can't be reused.
- **Secrets** are in SSM Parameter Store, created by the deploy script and never printed.
- **pgAdmin** uses a read-only role that can't see password hashes or sessions.
- **Audit:** `audit_log` records logins, uploads, every workflow step and admin change, and can't be edited.

## 8. Repository layout

```
├─ README.md              Overview, demo accounts, flows, status
├─ docker-compose.yml     Local PostgreSQL 16 (port 5433)
├─ frontend/              React website (pages/, components/, layouts/AppShell, lib/api)
├─ backend/
│  ├─ src/routes/         auth, master (offices, schemes, agencies, users, audit), projects, submissions,
│  │                      bills, media (+ inspections), dashboard, import
│  ├─ src/services/       workflow (progress rules), projects, milestones, storage (disk / S3), audit
│  ├─ db/migrations/      SQL migrations 001–007
│  ├─ db/seed.ts          Demo data (3 projects, Sherghati division); seed-large.ts (45 projects)
│  ├─ test/               API tests (some out of date)
│  └─ Dockerfile          Production image (linux/arm64)
├─ infra/                 AWS CDK stack (VPC, EC2, S3, ECR, CloudFront, SSM, logs)
├─ scripts/               deploy.sh, pgadmin.sh, dev-aws-db.sh, _aws.sh (shared helpers)
└─ docs/                  LOCAL.md, DEPLOY.md, ARCHITECTURE.md
```

## 9. Next steps

1. Load SBPDCL's real office list (all sections) and post logins.
2. SMS gateway for the login code (DLT-registered template).
3. Update the API tests to the current rules.
4. Production in SBPDCL's own AWS account (Mumbai): ECS Fargate, RDS, custom domain.
5. Quantity tracking (km of line, poles, DTRs by kVA) alongside milestone %.
6. Notifications (SMS/email) on submit, return and approve; PDF/XLSX exports (MPR, RDSS formats).
7. Offline drafts on phones for sites with weak signal; Hindi interface.
