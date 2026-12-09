-- Optional read-only report for the CRM terminology migration.
-- The existing local and hosted data are confirmed test data. pnpm db:migrate
-- applies the approved NEW/CONTACTED -> INQUIRY, PROPOSAL_SENT -> TENTATIVE,
-- WON -> DEFINITE mapping while preserving other fields.

SELECT status, count(*) AS inquiry_count
FROM corporate_inquiry
GROUP BY status
ORDER BY status;

SELECT
  id,
  company,
  full_name,
  status,
  contacted_at,
  proposal_sent_at,
  estimated_value_centavos,
  closed_at,
  lost_reason
FROM corporate_inquiry
WHERE status IN ('NEW', 'CONTACTED', 'PROPOSAL_SENT', 'WON')
ORDER BY status, created_at, id;

