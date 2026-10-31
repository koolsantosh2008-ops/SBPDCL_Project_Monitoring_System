# SBPDCL Project Monitoring System — Architecture (MVP)

**Principle:** a **project** is one award (LOA) to one agency under one scheme, with one budget, carried out at one or more **sites** (villages).
- **Progress:** the agency submits progress per site and milestone → the **engineer** (JEE/AEE) of that site's area approves or returns it.
- **Money:** the agency raises a bill → the **officer** (EEE/ESE) approves it → **admin** disburses it.

Only approved progress counts, and "spent" is the total actually disbursed. Every photo and document is tied to a project, a site and a milestone or bill, so any number can be traced back to its evidence.

## 1. System overview

```mermaid
flowchart LR
  subgraph Users
    A[Agency site engineer<br/>mobile browser]
    E[SBPDCL engineer<br/>mobile + desktop]
    O[Officer / GM<br/>desktop]
  end

  A & E & O -->|HTTPS| CF[CloudFront<br/>+ AWS WAF]
  CF -->|/*| S3W[(S3: web bucket<br/>React build)]
  CF -->|/api/*| API

  subgraph VPC [VPC · ap-south-1 Mumbai]
    API[Node.js 22 · Fastify<br/>Phase 0: Lambda<br/>Phase 1: ECS Fargate]
    RDS[(RDS PostgreSQL 16<br/>private subnet)]
    API --> RDS
  end

  API -->|presigned PUT/GET| S3M[(S3: media bucket<br/>private, SSE, versioned)]
  A -->|direct upload<br/>presigned URL| S3M
  API --> SES[SES / SNS<br/>email + SMS alerts]
  API --> CW[CloudWatch logs<br/>+ alarms]
```

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 18 + Vite + TypeScript + Tailwind + Recharts + Leaflet | Fast, static output → S3/CloudFront, works on low-end Android |
| API | Node.js 22 + **Fastify 5** + Zod + `pg` (plain SQL) | Fastify is fast and schema-first; hand-written SQL keeps scoping and reporting queries explicit |
| DB | **PostgreSQL 16 on RDS** | Relational workflow, strict constraints, JSONB for audit diffs, PostGIS available later |
| Media | **S3** with presigned URLs | Phones upload straight to S3; the API never streams large videos |
| Auth | **Built-in**: `users` table with roles, scrypt password hashes, SMS OTP second step, 15-min JWT access token + rotating httpOnly refresh cookie | No extra service or cost; Cognito can be added later without changing roles or scoping |
| Edge | **CloudFront** + WAF managed rules | TLS, caching, rate limiting, geo-restriction to India if desired |

## 2. Hosting: free tier versus production

> **Check the free-tier terms before relying on this table.** AWS changed its free tier for accounts created after **15 July 2025**: new accounts get a *Free plan* with up to **US$200 in credits for 6 months** instead of the old 12-month free allowances. Always-free quotas still apply to Lambda, CloudFront and Cognito, among others. Confirm the current terms at aws.amazon.com/free before relying on them.

Your proposed stack (CloudFront + S3, ECS Fargate + ECR, RDS, S3, Cognito) is the right **production** target. However, **ECS Fargate is not free**, and running it usually also needs an **Application Load Balancer**. A **NAT Gateway** costs roughly US$35–45 per month and is the most common surprise on an AWS bill. To stay within the credits while building and demoing, we use a two-phase plan with **the same Fastify code in both phases**:

| | **Phase 0 — Build & demo (≈ $0–15/mo)** | **Phase 1 — Production (≈ $60–120/mo)** |
|---|---|---|
| Web | S3 + CloudFront | S3 + CloudFront + WAF |
| API | **Lambda** (`@fastify/aws-lambda`) behind API Gateway HTTP API | **ECS Fargate** (2 tasks, 0.25 vCPU / 0.5 GB) + ALB, image in ECR |
| DB | RDS PostgreSQL `db.t4g.micro`, single-AZ, 20 GB gp3 | `db.t4g.small`, Multi-AZ, automated backups 14–35 days |
| Network | Lambda in VPC + **S3 gateway endpoint (free)**; **no NAT** | Private subnets + VPC endpoints (or a NAT) |
| Media | S3 Standard → lifecycle to S3 Standard-IA after 90 days | Same + Object Lock (WORM) for evidence |
| Auth | Built-in (users table + OTP via SMS gateway) | Same; optionally move to Cognito |

The cost figures are rough ap-south-1 estimates; price them in the AWS Pricing Calculator.

Moving from Phase 0 to Phase 1 means building the same app with a `Dockerfile` instead of the Lambda handler. Nothing else changes.

**Region:** `ap-south-1` (Mumbai), with `ap-south-2` (Hyderabad) for DR, so data stays in India.

**Compliance to raise with SBPDCL IT early:**
- The brief says the system is "hosted on an SBPDCL-controlled server". Confirm that an **SBPDCL-owned AWS account** satisfies this. AWS is a MeitY-empanelled cloud provider, but some state utilities still require on-premises hosting or a State Data Centre.
- CERT-In directions (2022) require reporting incidents within 6 hours and keeping logs for 180 days in India. CloudWatch log retention is therefore set to at least 180 days.
- A GIGW / accessibility review before go-live is normal for Indian Government websites.

## 3. Offices, roles & workflows

**Office hierarchy:** Circle → Division → Subdivision → Section. Each SBPDCL login belongs to one office, and that office decides what the login can see.

| Role | Posts (login examples) | Sees | Does |
|---|---|---|---|
| ENGINEER | JEE (`jee@dobhi-1`, section), AEE (`aee@sherghati`, subdivision) | Projects with a site in their area | Reviews progress for sites in their area: approve, return or reject, recording a **site visit** (with their own photos) or a **desk review** |
| OFFICER | EEE (`eee@sherghati`, division), ESE (`ese@gaya`, circle), HQ (`gm.projects`) | Projects their division/circle executes or has sites in; HQ sees everything | Creates and edits projects and sites; **approves bills** for projects their division/circle executes |
| AGENCY | `amit@shaktiinfra` | Their agency's projects (optionally narrowed to selected projects) | Submits progress with geo-tagged photos; raises bills with invoices |
| ADMIN | `admin` (IT Cell) | Everything | Users, posts, agencies, schemes, audit; **disburses** officer-approved bills |

**Post-based logins:** the login belongs to the post, not the person. When an officer is transferred, IT Cell **hands over** the login (new holder's name and mobile), and old sessions end. Every event stores the holder's name at that moment, so history still shows who actually acted.

```mermaid
stateDiagram-v2
  direction LR
  state "Progress (per site & milestone)" as P {
    [*] --> SUBMITTED: Agency
    SUBMITTED --> APPROVED: Engineer (site visit / desk)
    SUBMITTED --> RETURNED: Engineer (remark)
    SUBMITTED --> REJECTED: Engineer (remark)
    RETURNED --> SUBMITTED: Agency corrects
  }
  state "Bill" as B {
    [*] --> B_SUBMITTED: Agency + invoice
    B_SUBMITTED --> B_APPROVED: Officer (may approve less)
    B_SUBMITTED --> B_RETURNED: Officer
    B_RETURNED --> B_SUBMITTED: Agency
    B_APPROVED --> PAID: Admin records UTR/date
  }
```

**Money rules:**
- Total bills can never exceed the **awarded value**.
- An officer approving more than the value of approved work (awarded × physical %) must record a justification, for example a mobilisation advance.
- Admin can only disburse up to the approved amount.

## 4. Data model

The schema is in [`backend/db/migrations/001_init.sql`](../backend/db/migrations/001_init.sql).

| Area | Tables |
|---|---|
| Offices | `circles → divisions → subdivisions → sections`, view `section_tree`; `districts` |
| Masters | `schemes` (code, short name, project-code prefix, funding), `project_categories` (standard milestone templates), `agencies` |
| People | `users` (post `login_id`, role, office or agency, current holder), `sessions`, `login_challenges`, `user_projects` (optional narrowing) |
| Works | `projects` (scheme, executing division, agency, sanctioned & awarded ₹ Cr), `project_sites` (village, section, GPS, geofence, share), `milestones` (one plan per project), `site_progress` (approved % per site × milestone) |
| Progress | `submissions` (per site & milestone; one open at a time), `submission_events` |
| Money | `bills` (claimed → approved → paid, payment ref), `bill_events`; view `project_finance` |
| Evidence | `media` (photos/videos/documents with SHA-256 and GPS, linked to a submission, bill or inspection), `inspections` |
| Audit | `audit_log`, append-only (enforced by a trigger), with the post holder's name |

**Calculations** (database views):
- **Site physical %** = Σ(milestone weight × site progress).
- **Project physical %** = Σ(milestone weight × milestone progress), where a milestone's progress is averaged across sites by site share.
- **Planned %** = how much of each milestone's planned window has elapsed today, weighted the same way.
- **Status:** more than 6 points behind plan is *At risk*; more than 15 is *Delayed*. These thresholds need confirming with SBPDCL.
- **Spent** = Σ disbursed bills.

## 5. API (`/api/v1`)

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login` (login ID / email / employee ID) → `POST /auth/otp`; `POST /auth/refresh`, `/auth/logout`, `GET /auth/me`, `POST /auth/change-password` |
| Reference | `GET /offices` (full tree), `/districts`, `/categories`, `/schemes`, `/agencies` · admin: `POST /schemes`, `POST/PATCH /agencies` |
| Projects | `GET /projects`, `GET /projects/:id` (sites, milestones), `/curve`, `/media`, `/inspections`, `GET /sites` (map) · officer: `POST /projects`, `PATCH /projects/:id`, `POST /projects/:id/sites`, Excel `GET /projects/import/template`, `POST /projects/import?commit=` |
| Progress | `GET /submissions`, `/submissions/counts`, `/submissions/:id` · agency: `POST /submissions` · `POST /submissions/:id/transition {to, version, reviewMode, remark, reviewMediaIds}` |
| Bills | `GET /bills`, `/bills/counts`, `/bills/:id` (with money position) · agency: `POST /bills` · `POST /bills/:id/transition {to, version, amountApproved / amountPaid, paymentRef, paidOn}` |
| Files | `POST /media` (multipart; photos, videos, PDFs), `GET /media/:id/file?t=` (15-minute signed link), `DELETE /media/:id` |
| Admin | `GET/POST/PATCH /users` (PATCH = edit or hand over), `POST /users/:id/reset-password`, `GET/PUT /users/:id/projects`, `GET /audit` |
| Dashboard | `GET /dashboard` (KPIs, funds flow, S-curve with disbursements, breakdowns) |

Anything outside the caller's scope returns 404, so the API never confirms it exists. Engineers can additionally act only on sites in their own area.

## 6. Security (implemented)

- Passwords are hashed with scrypt. Login gives one generic error for unknown accounts and wrong passwords, and locks the account for 15 minutes after 5 failures. Login and OTP are rate-limited to 10 per minute per IP.
- The OTP is a 6-digit code that expires after 5 minutes and allows 5 attempts. **In dev the code is shown on screen; in production it must go through a DLT-registered SMS gateway.**
- The access JWT lasts 15 minutes and is held in memory only. The refresh token is an httpOnly, SameSite=Strict cookie, rotated on every use and stored only as a SHA-256 hash. Deactivating a user or changing a password revokes their sessions.
- Every request body is validated with Zod. `@fastify/helmet` and a global rate limit are on.
- Evidence files are reached only through 15-minute signed links. Uploaded files can't be reused across submissions.
- `audit_log` covers logins, uploads, workflow steps and admin changes, and a trigger blocks UPDATE and DELETE on it.

## 7. Recommended additions to the brief

1. **Geo-fence and EXIF checks** on every photo, as built in the UI.
2. **Offline drafts (PWA)** for sites with weak 2G/3G signal; drafts sync when the device is back online.
3. **SMS/email notifications** on submit, return and approve, through SNS/SES. A DLT-registered SMS template is required in India.
4. **S-curve and slippage alerts**: weekly email to the GM listing projects more than 15 points behind plan.
5. **Inspection module** with a checklist per project category (substation, feeder, smart meter).
6. **Hindi UI** (i18n is already isolated) for agency field staff, in phase 2.
7. **Bill linkage**: tie RA bills to approved progress so payments cannot exceed verified work.
8. **Standard report exports**: MPR and RDSS formats as PDF/XLSX.

## 8. Repository layout

```
SBPDCL/
├─ docker-compose.yml   Local PostgreSQL 16 (port 5433)
├─ frontend/            React + Vite UI
├─ backend/             Fastify API
│  ├─ src/routes/       auth, master (schemes/agencies/users/audit), projects, submissions, media, dashboard
│  ├─ src/services/     workflow (state machine), audit, storage (local disk → S3), media links
│  ├─ db/migrations/    SQL migrations
│  ├─ db/seed.ts        Demo data built by simulating the real workflow
│  └─ test/             API tests (node:test)
├─ infra/               AWS CDK (next)
└─ docs/ARCHITECTURE.md
```

## 9. Delivery plan

| Step | Output |
|---|---|
| 1 ✅ | UI for every screen and role |
| 2 ✅ | Fastify API + PostgreSQL, built-in auth with roles, schemes, workflow, evidence uploads, audit, seed data, tests; UI on the live API |
| 3 ✅ | Project creation form, Excel bulk import, edit project, per-user project mapping |
| 4 ✅ | Office hierarchy & post-based logins, multi-site projects, engineer review (site visit / desk), bills → approval → disbursement, awarded value |
| 5 | Load SBPDCL's real office list (sections) and posts; SMS gateway for OTP; PDF/XLSX exports (MPR, RDSS) |
| 6 | S3 storage implementation + AWS CDK stacks → Phase 0 deployment |
| 5 | Notifications, PWA offline drafts, server-side EXIF checks |
| 6 | Security review, UAT with one circle, then Phase 1 hardening |
