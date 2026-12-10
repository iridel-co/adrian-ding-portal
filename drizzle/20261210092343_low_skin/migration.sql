ALTER TABLE "crm_email_job" ADD COLUMN "registration_booking_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "crm_email_job_booking_kind_idx" ON "crm_email_job" ("registration_booking_id","kind");--> statement-breakpoint
ALTER TABLE "crm_email_job" ADD CONSTRAINT "crm_email_job_D63owDXQmONf_fkey" FOREIGN KEY ("registration_booking_id") REFERENCES "registration_booking"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "crm_email_job" DROP CONSTRAINT "crm_email_job_owner_kind", ADD CONSTRAINT "crm_email_job_owner_kind" CHECK (
    ("registration_id" IS NOT NULL AND "corporate_inquiry_id" IS NULL
      AND "registration_booking_id" IS NULL
      AND "kind"::text IN ('payment_instructions', 'payment_acknowledgment'))
    OR ("registration_booking_id" IS NOT NULL AND "corporate_inquiry_id" IS NULL
      AND "registration_id" IS NULL
      AND "kind"::text IN ('payment_instructions', 'payment_acknowledgment'))
    OR ("corporate_inquiry_id" IS NOT NULL AND "registration_id" IS NULL
      AND "registration_booking_id" IS NULL
      AND "kind"::text IN ('corporate_acknowledgment', 'corporate_notification', 'corporate_overdue'))
  );