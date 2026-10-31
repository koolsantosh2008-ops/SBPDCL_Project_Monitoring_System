-- Milestone planning: editable templates with timeline shares and completion
-- criteria, criteria on project milestones, and an auditable plan-revision history.
--
-- Template milestone JSON: { name, weight (points, total 100), startPct, endPct
-- (share of the project timeline, 0–100), criteria (what counts as done) }

ALTER TABLE project_categories
  ADD COLUMN description TEXT,
  ADD COLUMN updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN updated_by  UUID REFERENCES users(id);

ALTER TABLE milestones ADD COLUMN criteria TEXT;

UPDATE project_categories SET description = 'New 33/11 kV power sub-station with incoming/outgoing bays', milestones = '[
 {"name":"Land handover & survey","weight":10,"startPct":0,"endPct":12,"criteria":"Land in SBPDCL possession; survey and soil test done"},
 {"name":"Civil foundation","weight":20,"startPct":8,"endPct":40,"criteria":"Equipment and transformer foundations cast and cured"},
 {"name":"Control room building","weight":15,"startPct":20,"endPct":55,"criteria":"Building complete including cable trench"},
 {"name":"Power transformer erection","weight":25,"startPct":45,"endPct":80,"criteria":"PTR placed, assembled and oil-filtered"},
 {"name":"Switchgear & protection","weight":20,"startPct":55,"endPct":90,"criteria":"VCBs, CT/PT and relay panels erected and wired"},
 {"name":"Testing & commissioning","weight":10,"startPct":85,"endPct":100,"criteria":"Pre-commissioning tests passed; charged on load"}]' WHERE name = '33/11 kV Substation';

UPDATE project_categories SET description = 'Separating agricultural and domestic load on 11 kV feeders', milestones = '[
 {"name":"Route survey & BOQ","weight":10,"startPct":0,"endPct":12,"criteria":"Route approved and BOQ finalised"},
 {"name":"Pole erection","weight":30,"startPct":10,"endPct":50,"criteria":"Poles erected and concreted ÷ poles in BOQ"},
 {"name":"Conductor stringing","weight":30,"startPct":35,"endPct":80,"criteria":"Km strung and sagged ÷ total km"},
 {"name":"DT installation","weight":20,"startPct":55,"endPct":90,"criteria":"DTs installed on plinth and earthed ÷ DTs in BOQ"},
 {"name":"Energisation","weight":10,"startPct":85,"endPct":100,"criteria":"Feeder charged and load transferred"}]' WHERE name = 'Feeder Separation';

UPDATE project_categories SET description = 'Smart prepaid meter installation with HES/MDM', milestones = '[
 {"name":"Consumer indexing","weight":15,"startPct":0,"endPct":20,"criteria":"Consumers indexed and mapped to DT/feeder"},
 {"name":"HES/MDM integration","weight":15,"startPct":10,"endPct":35,"criteria":"Head-end and MDM integrated and tested"},
 {"name":"Meter installation – Phase 1","weight":30,"startPct":25,"endPct":60,"criteria":"Meters installed and communicating ÷ phase-1 target"},
 {"name":"Meter installation – Phase 2","weight":30,"startPct":55,"endPct":90,"criteria":"Meters installed and communicating ÷ phase-2 target"},
 {"name":"Go-live & billing","weight":10,"startPct":85,"endPct":100,"criteria":"Prepaid billing live for installed meters"}]' WHERE name = 'Smart Metering';

UPDATE project_categories SET description = 'HT/LT network strengthening and loss reduction', milestones = '[
 {"name":"Survey & BOQ","weight":10,"startPct":0,"endPct":12,"criteria":"Survey done and BOQ approved"},
 {"name":"Material receipt","weight":15,"startPct":8,"endPct":35,"criteria":"Material received at site store ÷ BOQ"},
 {"name":"Pole & conductor works","weight":40,"startPct":25,"endPct":80,"criteria":"Poles and conductor work done ÷ BOQ"},
 {"name":"DT augmentation","weight":25,"startPct":50,"endPct":92,"criteria":"DTs augmented ÷ DTs in BOQ"},
 {"name":"Closure & handover","weight":10,"startPct":88,"endPct":100,"criteria":"Joint inspection done; assets handed over"}]' WHERE name = 'Network Strengthening';

UPDATE project_categories SET description = 'Replacing overloaded distribution transformers', milestones = '[
 {"name":"Survey of overloaded DTs","weight":10,"startPct":0,"endPct":12,"criteria":"Overloaded DT list verified"},
 {"name":"Material receipt","weight":20,"startPct":8,"endPct":35,"criteria":"Transformers and material received ÷ BOQ"},
 {"name":"DT replacement","weight":45,"startPct":25,"endPct":85,"criteria":"DTs replaced ÷ DTs in BOQ"},
 {"name":"Earthing & protection","weight":15,"startPct":50,"endPct":92,"criteria":"Earthing, LA and DDLO done ÷ DTs"},
 {"name":"Commissioning","weight":10,"startPct":85,"endPct":100,"criteria":"All DTs charged on load"}]' WHERE name = 'Transformer Augmentation';

UPDATE project_categories SET description = '33/11 kV line refurbishment', milestones = '[
 {"name":"Patrolling & survey","weight":10,"startPct":0,"endPct":12,"criteria":"Line patrolled; defect list approved"},
 {"name":"Pole replacement","weight":30,"startPct":10,"endPct":55,"criteria":"Poles replaced ÷ poles in BOQ"},
 {"name":"Re-conductoring","weight":35,"startPct":35,"endPct":85,"criteria":"Km re-conductored ÷ total km"},
 {"name":"Insulator & jumper works","weight":15,"startPct":60,"endPct":92,"criteria":"Insulators and jumpers replaced ÷ BOQ"},
 {"name":"Charging","weight":10,"startPct":88,"endPct":100,"criteria":"Line charged after joint inspection"}]' WHERE name = 'Line Refurbishment';

UPDATE project_categories SET description = 'Underground HT/LT cabling with RMUs', milestones = '[
 {"name":"Trench survey","weight":10,"startPct":0,"endPct":12,"criteria":"Route survey and road-cutting permissions obtained"},
 {"name":"HDD / trenching","weight":25,"startPct":10,"endPct":50,"criteria":"Metres trenched or HDD done ÷ total route"},
 {"name":"Cable laying","weight":30,"startPct":35,"endPct":75,"criteria":"Metres of cable laid ÷ total"},
 {"name":"RMU installation","weight":20,"startPct":55,"endPct":90,"criteria":"RMUs installed ÷ RMUs in BOQ"},
 {"name":"Jointing & testing","weight":15,"startPct":80,"endPct":100,"criteria":"Joints made and cable tests passed"}]' WHERE name = 'Underground Cabling';

UPDATE project_categories SET description = 'Dedicated agricultural feeder', milestones = '[
 {"name":"Survey & BOQ","weight":10,"startPct":0,"endPct":12,"criteria":"Route approved and BOQ finalised"},
 {"name":"Pole erection","weight":30,"startPct":10,"endPct":50,"criteria":"Poles erected ÷ poles in BOQ"},
 {"name":"Stringing","weight":30,"startPct":35,"endPct":80,"criteria":"Km strung ÷ total km"},
 {"name":"DT installation","weight":20,"startPct":55,"endPct":90,"criteria":"DTs installed ÷ DTs in BOQ"},
 {"name":"Charging","weight":10,"startPct":85,"endPct":100,"criteria":"Feeder charged"}]' WHERE name = 'Agricultural Feeder';

UPDATE project_categories SET description = 'Release of agricultural connections to farmers', milestones = '[
 {"name":"Applicant survey","weight":10,"startPct":0,"endPct":15,"criteria":"Applicants verified on the ground"},
 {"name":"Material receipt","weight":15,"startPct":10,"endPct":35,"criteria":"Meters, cable and poles received ÷ BOQ"},
 {"name":"Service line & pole works","weight":35,"startPct":25,"endPct":75,"criteria":"Service lines done ÷ connections sanctioned"},
 {"name":"Meter installation","weight":30,"startPct":50,"endPct":92,"criteria":"Meters fixed ÷ connections sanctioned"},
 {"name":"Energisation","weight":10,"startPct":85,"endPct":100,"criteria":"Connections released and entered in billing"}]' WHERE name = 'Agricultural Connections';

UPDATE project_categories SET description = 'SCADA / RTU automation for sub-stations', milestones = '[
 {"name":"Design approval","weight":15,"startPct":0,"endPct":20,"criteria":"Design and drawings approved"},
 {"name":"RTU supply","weight":25,"startPct":15,"endPct":50,"criteria":"RTUs and panels delivered ÷ BOQ"},
 {"name":"Installation","weight":35,"startPct":40,"endPct":85,"criteria":"RTUs installed and wired ÷ sub-stations"},
 {"name":"Integration & SAT","weight":25,"startPct":75,"endPct":100,"criteria":"Site acceptance test passed; data at control centre"}]' WHERE name = 'SCADA / Automation';

-- Every change to a running project's milestone plan, with the reason.
CREATE TABLE plan_revisions (
  id           BIGSERIAL PRIMARY KEY,
  project_id   UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  revised_by   UUID NOT NULL REFERENCES users(id),
  actor_name   TEXT,
  reason       TEXT NOT NULL CHECK (length(reason) >= 10),
  before       JSONB NOT NULL,   -- [{id, name, weight, plannedStart, plannedEnd, criteria}]
  after        JSONB NOT NULL,
  target_before DATE,
  target_after  DATE,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON plan_revisions (project_id, at DESC);
