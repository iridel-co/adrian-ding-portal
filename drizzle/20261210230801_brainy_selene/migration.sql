ALTER TABLE "registration_booking" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "registration_booking" ADD COLUMN "cancelled_by" text;--> statement-breakpoint
ALTER TABLE "registration_booking" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
CREATE INDEX "registration_booking_active_session_idx" ON "registration_booking" ("workshop_session_id","created_at","id") WHERE "cancelled_at" IS NULL;--> statement-breakpoint
ALTER TABLE "registration_booking" ADD CONSTRAINT "registration_booking_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "registration_booking" ADD CONSTRAINT "registration_booking_cancellation_consistent" CHECK (
    ("cancelled_at" IS NULL AND "cancelled_by" IS NULL AND "cancellation_reason" IS NULL)
    OR ("cancelled_at" IS NOT NULL AND "cancelled_by" IS NOT NULL AND NOT "is_paid"
      AND "cancellation_reason" IS NOT NULL AND btrim("cancellation_reason") <> '')
  );