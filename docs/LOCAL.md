# Running locally

This runs the whole system on your own computer:

- **PostgreSQL** in Docker, on port 5433
- **API** (Node.js / Fastify) on http://localhost:3000
- **Website** (React / Vite) on http://localhost:5173. It forwards `/api` calls to the API, so open only this address.

Photos and documents are saved to `backend/uploads/` instead of S3.

## 1. Install these first

| Tool | Version | macOS | Windows | Linux (Ubuntu) |
|---|---|---|---|---|
| **Git** | any recent | `xcode-select --install` or `brew install git` | [git-scm.com](https://git-scm.com/download/win) (includes **Git Bash**) | `sudo apt install git` |
| **Node.js** | **22 or newer** (an LTS release) | [nodejs.org](https://nodejs.org) or `brew install node@22` | [nodejs.org](https://nodejs.org) installer (tick "Add to PATH") | [nodejs.org](https://nodejs.org) or `nvm install 22` |
| **Docker** | Docker Desktop 4.x | [Docker Desktop](https://www.docker.com/products/docker-desktop/) | [Docker Desktop](https://www.docker.com/products/docker-desktop/) with the **WSL 2** backend (the installer offers it) | Docker Engine + the Compose plugin |

Check they work:

```bash
git --version
node --version     # v22.x or later
docker version     # must show both Client and Server; if Server errors, start Docker Desktop
```

You don't need an AWS account to run locally.

## 2. Get the code

```bash
git clone https://github.com/SumeetKumar09/SBPDCL_Project_Monitoring_System.git
cd SBPDCL_Project_Monitoring_System
```

## 3. Start the database

```bash
docker compose up -d
```

This starts PostgreSQL 16 in a container named `sbpdcl-db` on port **5433**. That port is used so it doesn't clash with any PostgreSQL already on 5432. Its data is kept in a Docker volume between restarts.

## 4. Start the API

**macOS / Linux / Git Bash:**
```bash
cd backend
cp .env.example .env
npm install
npm run db:reset      # creates all tables and loads the demo data
npm run dev
```

**Windows PowerShell:**
```powershell
cd backend
Copy-Item .env.example .env
npm install
npm run db:reset
npm run dev
```

You should see `Server listening at http://127.0.0.1:3000`. Leave this terminal open; the API restarts by itself when you edit code.

`.env.example` already works for local use. To keep JWT_SECRET out of the sample file, set your own with:
`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

## 5. Start the website

In a **second** terminal:

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. Click one of the demo account buttons, then **Continue**. The 6-digit code is shown on screen; click it. The demo password is `Sbpdcl@2026`. All accounts are listed in the [README](../README.md#demo-accounts).

## Everyday commands

Run these in `backend/`:

| Command | What it does |
|---|---|
| `npm run dev` | Start the API with auto-restart |
| `npm run db:reset` | **Wipe** the local database and reload the demo data (3 projects in Sherghati division) |
| `npm run db:migrate` | Apply new database migrations only, keeping your data |
| `npm run db:reset:large` | Wipe and load a bigger dataset (45 projects across Bihar). It predates the officer-approval and quality steps, so those screens have little data |
| `npm run typecheck` | TypeScript check |
| `npm test` | API tests. Run `db:reset` first. 5 of 9 tests are out of date (see README). On Windows run it from Git Bash or WSL, because the script uses Unix-style environment variables |

In `frontend/`: `npm run dev` (development), `npm run build` (production build into `dist/`).

To stop everything: Ctrl-C in both terminals, then `docker compose down`. Your data stays. `docker compose down -v` also deletes the database.

## Settings (`backend/.env`)

| Variable | Local value | Meaning |
|---|---|---|
| `DATABASE_URL` | `postgres://sbpdcl:sbpdcl_dev@localhost:5433/sbpdcl_pms` | Database connection |
| `JWT_SECRET` | any random text, 32+ characters | Signs login tokens |
| `SEED_PASSWORD` | `Sbpdcl@2026` | Password given to every demo user |
| `UPLOAD_DIR` | `./uploads` | Where photos and documents are saved locally |
| `STORAGE_DRIVER` | `local` (default) | `s3` on AWS, with `S3_MEDIA_BUCKET` and `S3_DOCUMENTS_BUCKET` |
| `SHOW_DEV_OTP` | on by default outside production | Show the login code on screen (no SMS gateway yet) |
| `LOGIN_RATE_LIMIT` | `10` | Login attempts per minute per IP. If you see "Rate limit exceeded", wait a minute |

## Optional: work against the AWS demo database

`scripts/dev-aws-db.sh` runs your local API against the **live AWS data and S3 files**, through a private SSM tunnel; no database port is opened. It needs:

- a bash shell (macOS, Linux, or WSL on Windows)
- the AWS CLI, signed in as described in [DEPLOY.md](DEPLOY.md#2-sign-in-to-aws)
- the AWS Session Manager plugin

`npm run db:reset` is blocked in this mode, but every other change is real and visible on the live site. Start the website as usual in a second terminal.

## Troubleshooting

| Problem | Fix |
|---|---|
| `docker compose up` fails: "Cannot connect to the Docker daemon" | Start Docker Desktop and wait until it says "running" |
| Port 5433 / 3000 / 5173 already in use | Stop the other program, or change the port: `ports` in `docker-compose.yml` (and `DATABASE_URL`), `PORT` in `.env`, or `server.port` in `frontend/vite.config.ts` |
| `DATABASE_URL ... JWT_SECRET must be at least 32 characters` | `backend/.env` is missing or incomplete. Copy it again from `.env.example` |
| Login says "Rate limit exceeded" | Wait one minute |
| Website shows "Something went wrong" on every page | The API isn't running, or crashed. Check the API terminal |
| Windows: `'LOGIN_RATE_LIMIT' is not recognized` when running `npm test` | Run tests from Git Bash or WSL |
| Windows: scripts in `scripts/` fail with `$'\r': command not found` | The file got Windows line endings. Run `git rm --cached -r . && git reset --hard` after pulling (the repo's `.gitattributes` keeps `.sh` files as LF) |
