-- Work types as described by the SBPDCL field team: 11 kV / 33 kV lines (HT
-- conductor, poles), LT lines / AB cable, distribution transformers (DTR/PTR of
-- 25 / 63 / 100 / 200 / 315 kVA) and new PSS (already present as "33/11 kV Substation").
INSERT INTO project_categories (name, description, milestones) VALUES
 ('11 kV Line', 'New or extended 11 kV HT line — poles, HT conductor, earthing', '[
  {"name":"Route survey & BOQ","weight":10,"startPct":0,"endPct":12,"criteria":"Route approved; BOQ of poles and conductor finalised"},
  {"name":"Pole erection","weight":30,"startPct":10,"endPct":50,"criteria":"Poles (PCC / steel tubular / rail) erected ÷ poles in BOQ"},
  {"name":"HT conductor stringing","weight":35,"startPct":35,"endPct":85,"criteria":"Km of HT conductor (ACSR) strung and sagged ÷ total km"},
  {"name":"Earthing, stays & guarding","weight":15,"startPct":60,"endPct":92,"criteria":"Earthing, stays and road-crossing guarding done ÷ BOQ"},
  {"name":"Testing & charging","weight":10,"startPct":88,"endPct":100,"criteria":"Line tested and charged"}]'),
 ('33 kV Line', 'New or extended 33 kV HT line feeding a PSS', '[
  {"name":"Route survey & BOQ","weight":10,"startPct":0,"endPct":12,"criteria":"Route and right-of-way approved; BOQ finalised"},
  {"name":"Pole / tower erection","weight":30,"startPct":10,"endPct":50,"criteria":"Poles / towers erected ÷ BOQ"},
  {"name":"HT conductor stringing","weight":35,"startPct":35,"endPct":85,"criteria":"Km of 33 kV conductor strung ÷ total km"},
  {"name":"Earthing & protection","weight":15,"startPct":60,"endPct":92,"criteria":"Earthing, lightning arresters and guarding done"},
  {"name":"Testing & charging","weight":10,"startPct":88,"endPct":100,"criteria":"Line tested and charged up to PSS"}]'),
 ('DTR Installation', 'New distribution transformers (25 / 63 / 100 / 200 / 315 kVA) with LT network', '[
  {"name":"Site selection & plinth","weight":15,"startPct":0,"endPct":30,"criteria":"Plinths / structures ready ÷ DTRs in BOQ"},
  {"name":"DTR supply","weight":25,"startPct":10,"endPct":50,"criteria":"DTRs received at site ÷ BOQ (by kVA rating)"},
  {"name":"DTR erection","weight":35,"startPct":35,"endPct":85,"criteria":"DTRs mounted, oil-checked and connected ÷ BOQ"},
  {"name":"Earthing, LA & DDLO","weight":15,"startPct":55,"endPct":92,"criteria":"Earthing, lightning arresters and DO fuses done ÷ DTRs"},
  {"name":"Charging","weight":10,"startPct":85,"endPct":100,"criteria":"DTRs charged on load"}]'),
 ('LT Line / AB Cable', 'LT line with bare conductor or aerial bunched (AB) cable', '[
  {"name":"Survey & BOQ","weight":10,"startPct":0,"endPct":12,"criteria":"Survey done; BOQ approved"},
  {"name":"Pole erection","weight":25,"startPct":10,"endPct":50,"criteria":"LT poles erected ÷ BOQ"},
  {"name":"LT conductor / AB cable laying","weight":40,"startPct":30,"endPct":85,"criteria":"Km of LT conductor or AB cable laid ÷ total km"},
  {"name":"Service connection transfer","weight":15,"startPct":60,"endPct":95,"criteria":"Consumers shifted to new network ÷ consumers in scope"},
  {"name":"Charging","weight":10,"startPct":88,"endPct":100,"criteria":"Network charged; old line dismantled"}]')
ON CONFLICT (name) DO NOTHING;

UPDATE project_categories SET description = 'New power sub-station (PSS) — 33/11 kV, with PTR (e.g. 3.15 / 5 / 10 MVA)' WHERE name = '33/11 kV Substation';
