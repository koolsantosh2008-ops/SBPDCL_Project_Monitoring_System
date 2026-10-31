-- Progress follows the same two-step check as bills:
-- agency submits → engineer (JEE/AEE) verifies → officer (EEE/ESE/HQ) approves. Only approval changes progress.
ALTER TYPE submission_status ADD VALUE IF NOT EXISTS 'VERIFIED' AFTER 'SUBMITTED';

ALTER TABLE submissions
  ADD COLUMN approved_by UUID REFERENCES users(id),
  ADD COLUMN approved_at TIMESTAMPTZ;
