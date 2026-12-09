CREATE TABLE "inquiry_contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"inquiry_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inquiry_contact_name_present" CHECK (btrim("name") <> ''),
	CONSTRAINT "inquiry_contact_email_normalized" CHECK ("email" IS NULL OR ("email" = lower(btrim("email")) AND "email" <> '')),
	CONSTRAINT "inquiry_contact_phone_present" CHECK ("phone" IS NULL OR btrim("phone") <> '')
);
--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ADD COLUMN "programs" jsonb;--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ADD COLUMN "duration" text;--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ALTER COLUMN "full_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ALTER COLUMN "phone" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "inquiry_contact_inquiry_idx" ON "inquiry_contact" ("inquiry_id","created_at","id");--> statement-breakpoint
ALTER TABLE "inquiry_contact" ADD CONSTRAINT "inquiry_contact_inquiry_id_corporate_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "corporate_inquiry"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "inquiry_contact" ADD CONSTRAINT "inquiry_contact_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ADD CONSTRAINT "corporate_inquiry_selected_programs" CHECK ("programs" IS NULL OR (jsonb_typeof("programs") = 'array' AND jsonb_array_length("programs") BETWEEN 1 AND 20));--> statement-breakpoint
ALTER TABLE "corporate_inquiry" ADD CONSTRAINT "corporate_inquiry_duration" CHECK ("duration" IS NULL OR "duration" IN ('keynote', 'pocket', 'half_day', 'full_day', 'two_days'));