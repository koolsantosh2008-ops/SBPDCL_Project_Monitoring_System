-- A site's map location is optional: it can be added later, or never.
ALTER TABLE project_sites ALTER COLUMN lat DROP NOT NULL;
ALTER TABLE project_sites ALTER COLUMN lng DROP NOT NULL;
ALTER TABLE project_sites ADD CONSTRAINT project_sites_coords_both CHECK ((lat IS NULL) = (lng IS NULL));
