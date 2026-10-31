# SBPDCL Project Monitoring System

A web app for South Bihar Power Distribution Company Ltd to track capital works. Agencies submit geo-tagged progress, SBPDCL engineers verify it, and officers approve it. Every project is funded under a scheme (RDSS, DDUGJY, IPDS, MKVSY, New PSS …).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the AWS design, data model, API and roadmap.

## Run locally

You need Node 22+ and Docker Desktop running.

```bash
# 1. Database (PostgreSQL 16 on port 5433)
docker compose up -d

# 2. API — http://localhost:3000
cd backend
cp .env.example .env          # then set JWT_SECRET to a long random string
npm install
npm run db:reset              # create tables + load demo data
npm run dev

# 3. UI — http://localhost:5173 (in a second terminal)
cd frontend
npm install
npm run dev
```

## Demo accounts

All accounts use the password `Sbpdcl@2026`. In development the 6-digit login code appears on screen, because SMS isn't connected yet.

| Role | Login ID | Sees / does |
|---|---|---|
| Officer · HQ | `gm.projects` (or `santhosh.kumar@sbpdcl.co.in`, `SB1002`) | Everything; edits milestone templates |
| Officer · ESE | `ese@gaya` | Gaya circle; approves bills |
| Officer · EEE | `eee@sherghati` | Sherghati division; approves verified bills, revises plans |
| Engineer · AEE | `aee@sherghati` | Sherghati subdivision; reviews progress, verifies bills |
| Engineer · JEE | `jee@dobhi-1` | Dobhi-1 section; reviews progress |
| Agency | `amit@shaktiinfra` | Shakti Infra Services; submits progress and bills |
| Admin (IT Cell) | `admin` | Registers projects from LOAs; users, agencies, schemes, templates, audit; disburses approved bills |

Every office has a post login: `ese@<circle>`, `eee@<division>`, `aee@<subdivision>`, `jee@<section>`. The full list is under **Users & Audit**.

> Gaya circle follows SBPDCL's real divisions and subdivisions. The other circles' subdivisions and **all section names are placeholders** until the official list is loaded.

## How work flows

1. **IT Cell (Admin)** registers each project from the **LOA** it receives: LOA number, date and copy, plus agency, budget and **sites**. Projects can also be imported in bulk from Excel. Only Admin creates or edits projects.
2. The **agency** submits progress per site and milestone, with geo-tagged photos.
3. The **JEE/AEE** of that site's section reviews it, by **site visit** or **desk review**, and approves, returns or rejects it. Only approved progress counts.
4. The **agency** raises a bill with its invoice. Bills can't exceed the awarded value.
5. The **JEE/AEE** of the project's sites **verifies** the bill against work done and the measurement book (may reduce the amount), or returns it.
6. The **EEE/ESE** approves the verified bill, up to the verified amount. Going beyond the value of approved work needs a written justification at both steps.
7. **Admin** disburses the approved bill and records the payment reference. "Spent" is the total disbursed.

**Milestones & points:**
- Each project's milestones share **100 points**. Physical % = Σ points × approved %.
- **HQ (`gm.projects`) or IT Cell** maintain one standard plan per type of work under **Milestone Templates**: milestones, points, usual timeline window, and what counts as done.
- When an officer creates a project, the template is copied and placed on the project's dates, and the officer can adjust it.
- Later changes go through **Revise plan** on the project's Milestones tab: points must total 100, a reason is mandatory, milestones with progress history can't be removed, and every revision is kept.
- Editing a template never changes existing projects.

**Transfers:** under **Users & Audit → Hand over**, change the holder of a post login. History keeps the previous holder's name.

**Visibility:** agency users see all of their agency's projects, and engineers see their area. **Projects visible → Change** narrows a user to specific projects.

## Useful commands

| Command (in `backend/`) | What it does |
|---|---|
| `npm run db:reset` | Drop everything, re-run migrations, reload demo data (dev only) |
| `npm run db:migrate` | Apply new migrations only |
| `npm test` | API tests: auth, office scoping, progress review, bills, project creation and import. Run after `db:reset` |
| `npm run typecheck` | TypeScript check |
