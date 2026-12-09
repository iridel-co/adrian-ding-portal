-- Approved mapping for the existing local and hosted test data.
-- Preserve milestones, proposal values, close dates, and historical audit JSON.
ALTER TABLE "corporate_inquiry" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
DROP INDEX "corporate_inquiry_overdue_idx";--> statement-breakpoint
ALTER TABLE "corporate_inquiry" DROP CONSTRAINT "corporate_inquiry_lifecycle_consistent";--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
UPDATE "corporate_inquiry"
SET "status" = CASE "status"
  WHEN 'NEW' THEN 'INQUIRY'
  WHEN 'CONTACTED' THEN 'INQUIRY'
  WHEN 'PROPOSAL_SENT' THEN 'TENTATIVE'
  WHEN 'WON' THEN 'DEFINITE'
  ELSE "status"
END;--> statement-breakpoint
DROP TYPE "corporate_inquiry_status";--> statement-breakpoint
CREATE TYPE "corporate_inquiry_status" AS ENUM('INQUIRY', 'TENTATIVE', 'DEFINITE', 'LOST', 'SPAM');--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ALTER COLUMN "status" SET DATA TYPE "corporate_inquiry_status" USING "status"::"corporate_inquiry_status";--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ALTER COLUMN "status" SET DEFAULT 'INQUIRY'::"corporate_inquiry_status";--> statement-breakpoint
CREATE INDEX "corporate_inquiry_overdue_idx" ON "corporate_inquiry" ("sla_due_at","id") WHERE "status" = 'INQUIRY';--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ADD CONSTRAINT "corporate_inquiry_lifecycle_consistent" CHECK (
    ("status" IN ('INQUIRY', 'TENTATIVE', 'SPAM') AND "closed_at" IS NULL AND "lost_reason" IS NULL)
    OR ("status" = 'DEFINITE' AND "closed_at" IS NOT NULL AND "lost_reason" IS NULL)
    OR ("status" = 'LOST' AND "closed_at" IS NOT NULL AND "lost_reason" IS NOT NULL
      AND btrim("lost_reason") <> ''
      AND ("proposal_sent_at" IS NULL OR ("contacted_at" IS NOT NULL AND "estimated_value_centavos" IS NOT NULL)))
  );
