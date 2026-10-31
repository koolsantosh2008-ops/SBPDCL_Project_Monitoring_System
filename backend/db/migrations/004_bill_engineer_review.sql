-- Bills now pass through engineer review before the officer:
--   SUBMITTED (agency) → VERIFIED (engineer, may reduce amount) → APPROVED (officer) → PAID (admin)
ALTER TYPE bill_status ADD VALUE IF NOT EXISTS 'VERIFIED' AFTER 'SUBMITTED';

ALTER TABLE bills
  ADD COLUMN amount_verified NUMERIC(15,2) CHECK (amount_verified > 0),
  ADD COLUMN verified_by     UUID REFERENCES users(id),
  ADD COLUMN verified_at     TIMESTAMPTZ,
  ADD CONSTRAINT bills_verified_le_claimed CHECK (amount_verified IS NULL OR amount_verified <= amount_claimed),
  ADD CONSTRAINT bills_approved_le_verified CHECK (amount_approved IS NULL OR amount_verified IS NULL OR amount_approved <= amount_verified);

-- Pending = waiting for engineer or officer
CREATE OR REPLACE VIEW project_finance AS
SELECT p.id AS project_id,
       ROUND(COALESCE(SUM(b.amount_claimed) FILTER (WHERE b.status::text IN ('SUBMITTED', 'VERIFIED')), 0) / 1e7, 4) AS pending_cr,
       ROUND(COALESCE(SUM(b.amount_approved) FILTER (WHERE b.status IN ('APPROVED', 'PAID')), 0) / 1e7, 4) AS approved_cr,
       ROUND(COALESCE(SUM(b.amount_paid) FILTER (WHERE b.status = 'PAID'), 0) / 1e7, 4) AS paid_cr
FROM projects p
LEFT JOIN bills b ON b.project_id = p.id
GROUP BY p.id;
