-- SBPDCL Project Monitoring System — schema (PostgreSQL 16)
--
-- Business flow
--   * A PROJECT is one award (LOA) to one agency under one scheme, with one budget.
--     It is executed at one or more SITES (villages / locations), each in a section.
--   * PROGRESS: agency submits per site & milestone → engineer (JEE/AEE of that
--     area) approves or returns. Only approved progress counts.
--   * MONEY: agency submits a bill → officer (EEE/ESE) approves → admin disburses.
--     "Spent" is the sum of disbursed amounts.
--   * Every state change writes to audit_log, which is append-only.
--
-- Units: project budgets are in ₹ crore (planning figures); bills and payments
-- are in ₹ rupees (transactions).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ===================================================================
-- Office hierarchy: Circle → Division → Subdivision → Section
-- ===================================================================
CREATE TABLE districts (
  id    SMALLSERIAL PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE
);

CREATE TABLE circles (
  id    SMALLSERIAL PRIMARY KEY,
  code  TEXT NOT NULL UNIQUE,
  name  TEXT NOT NULL UNIQUE
);

CREATE TABLE divisions (
  id         SERIAL PRIMARY KEY,
  circle_id  SMALLINT NOT NULL REFERENCES circles(id),
  name       TEXT NOT NULL,
  UNIQUE (circle_id, name)
);

CREATE TABLE subdivisions (
  id           SERIAL PRIMARY KEY,
  division_id  INT NOT NULL REFERENCES divisions(id),
  name         TEXT NOT NULL,
  UNIQUE (division_id, name)
);

CREATE TABLE sections (
  id              SERIAL PRIMARY KEY,
  subdivision_id  INT NOT NULL REFERENCES subdivisions(id),
  name            TEXT NOT NULL,
  UNIQUE (subdivision_id, name)
);

-- Flattened hierarchy for joins
CREATE VIEW section_tree AS
SELECT sec.id AS section_id, sec.name AS section,
       sd.id AS subdivision_id, sd.name AS subdivision,
       dv.id AS division_id, dv.name AS division,
       c.id AS circle_id, c.name AS circle
FROM sections sec
JOIN subdivisions sd ON sd.id = sec.subdivision_id
JOIN divisions dv ON dv.id = sd.division_id
JOIN circles c ON c.id = dv.circle_id;

-- ===================================================================
-- Schemes, work categories
-- ===================================================================
CREATE TYPE funding_source AS ENUM ('CENTRAL', 'STATE', 'INTERNAL', 'OTHER');

CREATE TABLE schemes (
  id             SMALLSERIAL PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_]{2,16}$'),
  short_name     TEXT NOT NULL,
  project_prefix TEXT NOT NULL CHECK (project_prefix ~ '^[A-Z]{2,8}$'),  -- PSS → PSS-26-004
  name           TEXT NOT NULL,
  funding        funding_source NOT NULL,
  nodal_agency   TEXT,
  description    TEXT,
  start_year     SMALLINT,
  end_year       SMALLINT,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Standard milestone template per category; a new project's plan is pre-filled from it.
CREATE TABLE project_categories (
  id          SMALLSERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  milestones  JSONB NOT NULL,   -- [{ "name": "...", "weight": 20 }, …] weights sum to 100
  is_active   BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO project_categories (name, milestones) VALUES
  ('33/11 kV Substation', '[{"name":"Land handover & survey","weight":10},{"name":"Civil foundation","weight":20},{"name":"Control room building","weight":15},{"name":"Power transformer erection","weight":25},{"name":"Switchgear & protection","weight":20},{"name":"Testing & commissioning","weight":10}]'),
  ('Feeder Separation', '[{"name":"Route survey & BOQ","weight":10},{"name":"Pole erection","weight":30},{"name":"Conductor stringing","weight":30},{"name":"DT installation","weight":20},{"name":"Energisation","weight":10}]'),
  ('Smart Metering', '[{"name":"Consumer indexing","weight":15},{"name":"HES/MDM integration","weight":15},{"name":"Meter installation – Phase 1","weight":30},{"name":"Meter installation – Phase 2","weight":30},{"name":"Go-live & billing","weight":10}]'),
  ('Network Strengthening', '[{"name":"Survey & BOQ","weight":10},{"name":"Material receipt","weight":15},{"name":"Pole & conductor works","weight":40},{"name":"DT augmentation","weight":25},{"name":"Closure & handover","weight":10}]'),
  ('Transformer Augmentation', '[{"name":"Survey of overloaded DTs","weight":10},{"name":"Material receipt","weight":20},{"name":"DT replacement","weight":45},{"name":"Earthing & protection","weight":15},{"name":"Commissioning","weight":10}]'),
  ('Line Refurbishment', '[{"name":"Patrolling & survey","weight":10},{"name":"Pole replacement","weight":30},{"name":"Re-conductoring","weight":35},{"name":"Insulator & jumper works","weight":15},{"name":"Charging","weight":10}]'),
  ('Underground Cabling', '[{"name":"Trench survey","weight":10},{"name":"HDD / trenching","weight":25},{"name":"Cable laying","weight":30},{"name":"RMU installation","weight":20},{"name":"Jointing & testing","weight":15}]'),
  ('Agricultural Feeder', '[{"name":"Survey & BOQ","weight":10},{"name":"Pole erection","weight":30},{"name":"Stringing","weight":30},{"name":"DT installation","weight":20},{"name":"Charging","weight":10}]'),
  ('Agricultural Connections', '[{"name":"Applicant survey","weight":10},{"name":"Material receipt","weight":15},{"name":"Service line & pole works","weight":35},{"name":"Meter installation","weight":30},{"name":"Energisation","weight":10}]'),
  ('SCADA / Automation', '[{"name":"Design approval","weight":15},{"name":"RTU supply","weight":25},{"name":"Installation","weight":35},{"name":"Integration & SAT","weight":25}]');

-- ===================================================================
-- Agencies & users
-- ===================================================================
CREATE TABLE agencies (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL UNIQUE,
  gstin           CHAR(15) UNIQUE,
  contact_person  TEXT,
  email           TEXT,
  phone           TEXT,
  address         TEXT,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- AGENCY   contractor staff
-- ENGINEER JEE (section) / AEE (subdivision) — reviews progress
-- OFFICER  EEE (division) / ESE (circle) / HQ — approves bills
-- ADMIN    IT Cell — users & masters; disburses officer-approved bills
CREATE TYPE user_role AS ENUM ('AGENCY', 'ENGINEER', 'OFFICER', 'ADMIN');

CREATE TABLE users (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  login_id         TEXT NOT NULL UNIQUE CHECK (login_id = lower(login_id) AND login_id ~ '^[a-z0-9._@-]{3,64}$'),  -- e.g. eee@bhabhua
  email            TEXT UNIQUE CHECK (email = lower(email)),
  employee_id      TEXT UNIQUE,
  mobile           TEXT,
  name             TEXT NOT NULL,                  -- current holder of the post
  designation      TEXT,                           -- JEE, AEE, EEE, ESE, Site Engineer …
  role             user_role NOT NULL,
  agency_id        UUID REFERENCES agencies(id),
  -- Office the account belongs to; at most one is set. None = whole company (HQ/admin).
  circle_id        SMALLINT REFERENCES circles(id),
  division_id      INT REFERENCES divisions(id),
  subdivision_id   INT REFERENCES subdivisions(id),
  section_id       INT REFERENCES sections(id),
  password_hash    TEXT NOT NULL,
  mfa_enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  failed_logins    SMALLINT NOT NULL DEFAULT 0,
  locked_until     TIMESTAMPTZ,
  last_login_at    TIMESTAMPTZ,
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(circle_id, division_id, subdivision_id, section_id) <= 1),
  CHECK ((role = 'AGENCY') = (agency_id IS NOT NULL)),
  CHECK (role <> 'AGENCY' OR num_nonnulls(circle_id, division_id, subdivision_id, section_id) = 0),
  CHECK (role <> 'ENGINEER' OR num_nonnulls(subdivision_id, section_id) = 1),
  CHECK (role <> 'OFFICER' OR num_nonnulls(subdivision_id, section_id) = 0)
);

CREATE TABLE sessions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   CHAR(64) NOT NULL UNIQUE,
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ,
  ip           INET,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON sessions (user_id);

CREATE TABLE login_challenges (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash    CHAR(64) NOT NULL,
  attempts     SMALLINT NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===================================================================
-- Projects, sites, milestone plan
-- ===================================================================
CREATE TYPE project_lifecycle AS ENUM ('ACTIVE', 'ON_HOLD', 'CLOSED', 'CANCELLED');

CREATE TABLE projects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            TEXT NOT NULL UNIQUE,                -- RDSS-26-001 (prefix-FY-seq)
  name            TEXT NOT NULL,
  category        TEXT NOT NULL REFERENCES project_categories(name) ON UPDATE CASCADE,
  description     TEXT,
  scheme_id       SMALLINT NOT NULL REFERENCES schemes(id),
  division_id     INT NOT NULL REFERENCES divisions(id),  -- executing division (EEE)
  agency_id       UUID NOT NULL REFERENCES agencies(id),
  loa_number      TEXT,
  loa_date        DATE,
  sanctioned_cr   NUMERIC(12,4) NOT NULL CHECK (sanctioned_cr > 0),   -- DPR sanction
  awarded_cr      NUMERIC(12,4) NOT NULL CHECK (awarded_cr > 0),      -- LOA contract value
  start_date      DATE NOT NULL,
  target_date     DATE NOT NULL,
  lifecycle       project_lifecycle NOT NULL DEFAULT 'ACTIVE',
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (target_date >= start_date)
);
CREATE INDEX ON projects (scheme_id);
CREATE INDEX ON projects (division_id);
CREATE INDEX ON projects (agency_id);

CREATE TABLE project_code_counters (
  scheme_id  SMALLINT NOT NULL REFERENCES schemes(id),
  fy         SMALLINT NOT NULL,
  last_seq   INT NOT NULL DEFAULT 0,
  PRIMARY KEY (scheme_id, fy)
);

-- Where the work happens. A project has one or more sites.
CREATE TABLE project_sites (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq          SMALLINT NOT NULL,
  name         TEXT NOT NULL,                       -- village / location
  section_id   INT NOT NULL REFERENCES sections(id),
  district_id  SMALLINT NOT NULL REFERENCES districts(id),
  lat          NUMERIC(9,6) NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng          NUMERIC(9,6) NOT NULL CHECK (lng BETWEEN -180 AND 180),
  geofence_m   INT NOT NULL DEFAULT 250 CHECK (geofence_m > 0),
  weight       NUMERIC(8,2) NOT NULL DEFAULT 1 CHECK (weight > 0),  -- share of project value (relative)
  UNIQUE (project_id, seq),
  UNIQUE (project_id, name)
);
CREATE INDEX ON project_sites (section_id);

-- The plan (same for every site of the project)
CREATE TABLE milestones (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq             SMALLINT NOT NULL,
  name            TEXT NOT NULL,
  weight          NUMERIC(5,2) NOT NULL CHECK (weight > 0 AND weight <= 100),
  planned_start   DATE NOT NULL,
  planned_end     DATE NOT NULL,
  UNIQUE (project_id, seq),
  CHECK (planned_end >= planned_start)
);

-- Approved progress of each milestone at each site
CREATE TABLE site_progress (
  site_id       UUID NOT NULL REFERENCES project_sites(id) ON DELETE CASCADE,
  milestone_id  UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  progress      NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  actual_end    DATE,
  PRIMARY KEY (site_id, milestone_id)
);

-- Milestone progress across sites, weighted by site share
CREATE VIEW milestone_progress AS
SELECT m.id AS milestone_id, m.project_id,
       COALESCE(SUM(s.weight * sp.progress) / NULLIF(SUM(s.weight), 0), 0) AS progress
FROM milestones m
LEFT JOIN site_progress sp ON sp.milestone_id = m.id
LEFT JOIN project_sites s ON s.id = sp.site_id
GROUP BY m.id, m.project_id;

-- Per-site physical %
CREATE VIEW site_metrics AS
SELECT s.id AS site_id, s.project_id,
       ROUND(COALESCE(SUM(m.weight * sp.progress) / NULLIF(SUM(m.weight), 0), 0), 1) AS physical
FROM project_sites s
JOIN milestones m ON m.project_id = s.project_id
LEFT JOIN site_progress sp ON sp.site_id = s.id AND sp.milestone_id = m.id
GROUP BY s.id, s.project_id;

-- Physical % = Σ(milestone weight × milestone progress); planned % = Σ(weight × elapsed share of
-- the milestone's planned window). Status compares the two (thresholds in percentage points).
CREATE VIEW project_metrics AS
WITH base AS (
  SELECT p.id AS project_id, p.lifecycle,
         COALESCE(SUM(m.weight * mp.progress) / NULLIF(SUM(m.weight), 0), 0) AS physical,
         COALESCE(SUM(m.weight * LEAST(1, GREATEST(0,
                   (CURRENT_DATE - m.planned_start)::numeric / NULLIF(m.planned_end - m.planned_start, 0)
                 ))) * 100 / NULLIF(SUM(m.weight), 0), 0) AS planned
  FROM projects p
  LEFT JOIN milestones m ON m.project_id = p.id
  LEFT JOIN milestone_progress mp ON mp.milestone_id = m.id
  GROUP BY p.id
)
SELECT project_id,
       ROUND(physical, 1) AS physical,
       ROUND(planned, 1)  AS planned,
       CASE
         WHEN physical >= 99.95                THEN 'COMPLETED'
         WHEN lifecycle = 'ON_HOLD'            THEN 'ON_HOLD'
         WHEN physical = 0 AND planned < 5     THEN 'NOT_STARTED'
         WHEN planned - physical > 15          THEN 'DELAYED'
         WHEN planned - physical > 6           THEN 'AT_RISK'
         ELSE 'ON_TRACK'
       END AS status
FROM base;

-- ===================================================================
-- Progress workflow: agency → engineer
-- ===================================================================
CREATE TYPE submission_status AS ENUM ('SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED');
CREATE TYPE review_mode AS ENUM ('SITE_VISIT', 'DESK');

CREATE SEQUENCE submission_ref_seq START 2400;

CREATE TABLE submissions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref                 TEXT NOT NULL UNIQUE DEFAULT ('SUB-' || nextval('submission_ref_seq')),
  project_id          UUID NOT NULL REFERENCES projects(id),
  site_id             UUID NOT NULL REFERENCES project_sites(id),
  milestone_id        UUID NOT NULL REFERENCES milestones(id),
  submitted_by        UUID NOT NULL REFERENCES users(id),
  previous_progress   NUMERIC(5,2) NOT NULL,
  reported_progress   NUMERIC(5,2) NOT NULL CHECK (reported_progress BETWEEN 0 AND 100),
  remarks             TEXT NOT NULL CHECK (length(remarks) >= 10),
  status              submission_status NOT NULL DEFAULT 'SUBMITTED',
  source              TEXT NOT NULL DEFAULT 'FIELD' CHECK (source IN ('FIELD', 'IMPORT')),
  geo_match           BOOLEAN,
  reviewed_by         UUID REFERENCES users(id),
  reviewed_at         TIMESTAMPTZ,
  review_mode         review_mode,
  submitted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  version             INT NOT NULL DEFAULT 1,
  CHECK (reported_progress > previous_progress)
);
CREATE INDEX ON submissions (status, submitted_at DESC);
CREATE INDEX ON submissions (project_id);
CREATE INDEX ON submissions (site_id);
CREATE UNIQUE INDEX submissions_one_open_per_site_milestone ON submissions (site_id, milestone_id)
  WHERE status IN ('SUBMITTED', 'RETURNED');

CREATE TABLE submission_events (
  id             BIGSERIAL PRIMARY KEY,
  submission_id  UUID NOT NULL REFERENCES submissions(id),
  from_status    submission_status,
  to_status      submission_status NOT NULL,
  actor_id       UUID NOT NULL REFERENCES users(id),
  actor_name     TEXT,          -- holder of the (post-based) account at the time
  remark         TEXT,
  at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON submission_events (submission_id, at);

-- ===================================================================
-- Bills: agency → officer approves → admin disburses
-- ===================================================================
CREATE TYPE bill_status AS ENUM ('SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED', 'PAID');

CREATE SEQUENCE bill_ref_seq START 500;

CREATE TABLE bills (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref               TEXT NOT NULL UNIQUE DEFAULT ('BILL-' || nextval('bill_ref_seq')),
  project_id        UUID NOT NULL REFERENCES projects(id),
  agency_bill_no    TEXT NOT NULL,                       -- agency's invoice / RA bill number
  bill_date         DATE NOT NULL,
  period_from       DATE,
  period_to         DATE,
  description       TEXT NOT NULL CHECK (length(description) >= 10),
  amount_claimed    NUMERIC(15,2) NOT NULL CHECK (amount_claimed > 0),
  amount_approved   NUMERIC(15,2) CHECK (amount_approved > 0),
  amount_paid       NUMERIC(15,2) CHECK (amount_paid > 0),
  status            bill_status NOT NULL DEFAULT 'SUBMITTED',
  source            TEXT NOT NULL DEFAULT 'FIELD' CHECK (source IN ('FIELD', 'IMPORT')),
  submitted_by      UUID NOT NULL REFERENCES users(id),
  submitted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by       UUID REFERENCES users(id),
  approved_at       TIMESTAMPTZ,
  paid_by           UUID REFERENCES users(id),
  paid_at           TIMESTAMPTZ,
  paid_on           DATE,
  payment_ref       TEXT,                                -- UTR / cheque / PFMS reference
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  version           INT NOT NULL DEFAULT 1,
  UNIQUE (project_id, agency_bill_no),
  CHECK (amount_approved IS NULL OR amount_approved <= amount_claimed),
  CHECK (amount_paid IS NULL OR amount_paid <= amount_approved),
  CHECK (status <> 'PAID' OR (amount_paid IS NOT NULL AND payment_ref IS NOT NULL AND paid_on IS NOT NULL))
);
CREATE INDEX ON bills (project_id);
CREATE INDEX ON bills (status, submitted_at DESC);

CREATE TABLE bill_events (
  id          BIGSERIAL PRIMARY KEY,
  bill_id     UUID NOT NULL REFERENCES bills(id),
  from_status bill_status,
  to_status   bill_status NOT NULL,
  actor_id    UUID NOT NULL REFERENCES users(id),
  actor_name  TEXT,             -- holder of the (post-based) account at the time
  amount      NUMERIC(15,2),
  remark      TEXT,
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON bill_events (bill_id, at);

-- Money per project (₹ crore)
CREATE VIEW project_finance AS
SELECT p.id AS project_id,
       ROUND(COALESCE(SUM(b.amount_claimed) FILTER (WHERE b.status = 'SUBMITTED'), 0) / 1e7, 4) AS pending_cr,
       ROUND(COALESCE(SUM(b.amount_approved) FILTER (WHERE b.status IN ('APPROVED', 'PAID')), 0) / 1e7, 4) AS approved_cr,
       ROUND(COALESCE(SUM(b.amount_paid) FILTER (WHERE b.status = 'PAID'), 0) / 1e7, 4) AS paid_cr
FROM projects p
LEFT JOIN bills b ON b.project_id = p.id
GROUP BY p.id;

-- ===================================================================
-- Inspections & evidence
-- ===================================================================
CREATE TYPE inspection_outcome AS ENUM ('SATISFACTORY', 'MINOR_ISSUES', 'MAJOR_ISSUES');

CREATE TABLE inspections (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    UUID NOT NULL REFERENCES projects(id),
  site_id       UUID REFERENCES project_sites(id),
  inspector_id  UUID NOT NULL REFERENCES users(id),
  inspected_on  DATE NOT NULL,
  outcome       inspection_outcome NOT NULL,
  notes         TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON inspections (project_id, inspected_on DESC);

CREATE TYPE media_kind AS ENUM ('PHOTO', 'VIDEO', 'DOCUMENT');

CREATE TABLE media (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES projects(id),
  site_id         UUID REFERENCES project_sites(id),
  milestone_id    UUID REFERENCES milestones(id),
  submission_id   UUID REFERENCES submissions(id),
  inspection_id   UUID REFERENCES inspections(id),
  bill_id         UUID REFERENCES bills(id),
  kind            media_kind NOT NULL,
  storage_key     TEXT NOT NULL UNIQUE,
  sha256          CHAR(64) NOT NULL,
  bytes           BIGINT NOT NULL CHECK (bytes > 0),
  mime            TEXT NOT NULL,
  original_name   TEXT,
  caption         TEXT,
  taken_at        TIMESTAMPTZ,
  lat             NUMERIC(9,6),
  lng             NUMERIC(9,6),
  gps_accuracy_m  NUMERIC(8,2),
  uploaded_by     UUID NOT NULL REFERENCES users(id),
  uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON media (project_id, uploaded_at DESC);
CREATE INDEX ON media (submission_id);
CREATE INDEX ON media (bill_id);
CREATE INDEX ON media (sha256);

-- ===================================================================
-- Optional per-user project mapping (AGENCY and ENGINEER)
-- No rows → whole base scope (agency's projects / office area). Rows → only those.
-- ===================================================================
CREATE TABLE user_projects (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  granted_by  UUID REFERENCES users(id),
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, project_id)
);
CREATE INDEX ON user_projects (project_id);

-- ===================================================================
-- Audit (append-only)
-- ===================================================================
CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id    UUID REFERENCES users(id),
  actor_role  user_role,
  actor_name  TEXT,             -- holder of the (post-based) account at the time
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  before      JSONB,
  after       JSONB,
  ip          INET,
  user_agent  TEXT
);
CREATE INDEX ON audit_log (entity, entity_id);
CREATE INDEX ON audit_log (at DESC);

CREATE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
