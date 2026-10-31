# SBPDCL Project Monitoring System

A web app for South Bihar Power Distribution Company Ltd (SBPDCL) to track capital works such as 11 kV / 33 kV lines, DTR installation, LT lines and new 33/11 kV substations. Projects are funded under schemes like RDSS, MKVSY and New PSS. The app tracks **physical progress and quality of work**; money is tracked too, but kept to the Bills and Reports pages.

- Agencies submit geo-tagged progress from site.
- SBPDCL engineers (JEE/AEE) check it and rate the quality.
- Officers (EEE/ESE) give final approval.
- Bills follow the same check-then-approve path, and IT Cell records the payment.

**Live demo:** https://dxd3zq7x6yigu.cloudfront.net (AWS, Sydney region). See [demo accounts](#demo-accounts) below.

| Document | What it covers |
|---|---|
| [docs/LOCAL.md](docs/LOCAL.md) | Running on your own machine (macOS, Windows, Linux): what to install, step by step |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Deploying to AWS, including from Windows and building the ARM image the server needs |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How it is built: AWS layout, roles and approval flows, data model, API, security |

## Quick start (local)

You need **Node.js 22**, **Docker Desktop** (running) and **Git**. Full instructions, including Windows, are in [docs/LOCAL.md](docs/LOCAL.md).

```bash
docker compose up -d                 # PostgreSQL 16 on port 5433

cd backend
cp .env.example .env                 # Windows PowerShell: Copy-Item .env.example .env
npm install
npm run db:reset                     # create tables + load demo data
npm run dev                          # API on http://localhost:3000

cd ../frontend                       # in a second terminal
npm install
npm run dev                          # open http://localhost:5173
```

## Demo accounts

All demo accounts use the password **`Sbpdcl@2026`**. The 6-digit login code (OTP) is shown on screen, because no SMS gateway is connected yet. The login page has one-click buttons for the first four.

| Who | Login ID | Can do |
|---|---|---|
| Officer, EEE Sherghati | `eee@sherghati` | Approves progress and bills for Sherghati division; revises plans, deletes unused milestones, records inspections |
| Engineer, AEE Sherghati | `aee@sherghati` | Checks progress and bills for sites in Sherghati subdivision; rates quality; records inspections |
| Agency | `amit@shaktiinfra` | Submits progress and raises bills for Shakti Infra's project |
| IT Cell (Admin) | `admin` | Registers projects from the LOA; users, agencies, schemes, templates, audit; disburses approved bills |
| Engineer, JEE | `jee@sherghati-1`, `jee@dobhi-1` | Checks progress for sites in their section |
| Officer, ESE / HQ | `ese@gaya`, `gm.projects` | Circle-wide / all projects; HQ also maintains milestone templates |
| Other agencies | `ravi@maaelectrical`, `vikash@easternepc` | DTR project and PSS project |

The demo has **3 projects, all in Sherghati division** (Gaya circle), with sites in the Sherghati-1 and Dobhi-1 sections. That way the EEE, the engineers and IT Cell all see the same projects. Officers of other divisions (for example `eee@bhabhua`) see none, because each login only sees its own area.

Every office has a post login, `ese@<circle>`, `eee@<division>`, `aee@<subdivision>` or `jee@<section>`, so the login stays with the post when people are transferred. The full list is under **Users & Audit**.

## How work flows

```
Progress:  Agency submits ──► Engineer (JEE/AEE) checks + rates quality ──► Officer (EEE/ESE) approves ──► counts in progress %
Bills:     Agency raises  ──► Engineer verifies (may reduce)            ──► Officer approves           ──► IT Cell disburses (UTR)
```

1. **IT Cell** registers each project from the **LOA** it receives: LOA number, date and copy, agency, budget, and the sites (villages). Projects can also be imported from Excel.
2. Each project's work is split into **milestones that share 100 points**. They come from a standard template for the type of work. The admin or executing officer can **revise** the plan (a reason is required) or **delete** a milestone that has no progress yet; its points are shared among the others.
3. The **agency** submits progress for one site and one milestone, with geo-tagged photos.
4. The **engineer** of that site's area checks it by site visit or at the desk, rates the **quality of work** (Good / Satisfactory / Unsatisfactory), and forwards it to the officer or returns it.
5. The **officer** approves it. Only officer-approved progress counts towards physical %.
6. Engineers and officers can also **record inspections** (site, date, quality rating, findings, photos) at any time.
7. **Bills:** the agency raises a bill with its invoice; the engineer verifies it (may reduce the amount); the officer approves it; IT Cell disburses it and records the payment reference. Total claims can never exceed the awarded value. "Billable now" in the Raise bill form is the value of approved work minus everything already billed.

## Status

**Built:**
- Every screen and role above
- Reports with scheme, division, section and project filters
- Excel import
- Audit log
- AWS deployment
- Read-only pgAdmin at `/pgadmin` for looking at the data ([details](docs/DEPLOY.md#looking-at-the-data-pgadmin))

**Not done yet:**
- **SMS gateway** for the login code (it is shown on screen in the demo).
- **SBPDCL's real office list.** Gaya circle follows the real divisions, but section names are placeholders.
- **Automated tests.** `npm test` has 9 API tests, and 5 of them were written for earlier rules (officers creating projects, engineers giving final approval). They fail until they are updated.
- **Production hosting** in SBPDCL's own AWS account in Mumbai ([plan](docs/DEPLOY.md#moving-to-production)).
