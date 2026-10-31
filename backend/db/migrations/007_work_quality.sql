-- One quality scale for site work, used by inspections and by the engineer when verifying progress.
CREATE TYPE work_quality AS ENUM ('GOOD', 'SATISFACTORY', 'UNSATISFACTORY');

ALTER TABLE inspections ALTER COLUMN outcome TYPE work_quality USING (
  CASE outcome::text WHEN 'SATISFACTORY' THEN 'GOOD' WHEN 'MINOR_ISSUES' THEN 'SATISFACTORY' ELSE 'UNSATISFACTORY' END
)::work_quality;
DROP TYPE inspection_outcome;

ALTER TABLE submissions ADD COLUMN quality work_quality;
