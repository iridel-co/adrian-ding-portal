CREATE TYPE "registration_participant_role" AS ENUM('point_person', 'participant');--> statement-breakpoint
CREATE TABLE "registration_booking" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workshop_session_id" uuid NOT NULL,
	"reference" text NOT NULL UNIQUE,
	"idempotency_key" uuid NOT NULL UNIQUE,
	"payload_hash" text NOT NULL,
	"participant_count" integer NOT NULL,
	"price_rate" "registration_price_rate" NOT NULL,
	"unit_price_centavos" integer NOT NULL,
	"gross_price_centavos" integer NOT NULL,
	"discount_percent" integer NOT NULL,
	"discount_centavos" integer NOT NULL,
	"total_price_centavos" integer NOT NULL,
	"consent_at" timestamp with time zone NOT NULL,
	"is_paid" boolean DEFAULT false NOT NULL,
	"payment_method" "payment_method",
	"paid_amount_centavos" integer,
	"payer_name" text,
	"provider_transaction_reference" text,
	"verified_at" timestamp with time zone,
	"verified_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_booking_reference_format" CHECK ("reference" ~ '^AD-[A-Z0-9]{2,8}-[0-9]{4,}$'),
	CONSTRAINT "registration_booking_payload_hash_sha256" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "registration_booking_participant_count" CHECK ("participant_count" >= 2),
	CONSTRAINT "registration_booking_unit_price_non_negative" CHECK ("unit_price_centavos" >= 0),
	CONSTRAINT "registration_booking_gross_price_non_negative" CHECK ("gross_price_centavos" >= 0),
	CONSTRAINT "registration_booking_discount_percent" CHECK ("discount_percent" IN (0, 5, 10)),
	CONSTRAINT "registration_booking_discount_non_negative" CHECK ("discount_centavos" >= 0 AND "discount_centavos" <= "gross_price_centavos"),
	CONSTRAINT "registration_booking_total_price_consistent" CHECK ("total_price_centavos" = "gross_price_centavos" - "discount_centavos"),
	CONSTRAINT "registration_booking_total_price_non_negative" CHECK ("total_price_centavos" >= 0),
	CONSTRAINT "registration_booking_paid_amount_non_negative" CHECK ("paid_amount_centavos" >= 0),
	CONSTRAINT "registration_booking_verification_consistent" CHECK (
    (NOT "is_paid" AND "payment_method" IS NULL AND "paid_amount_centavos" IS NULL
      AND "payer_name" IS NULL AND "provider_transaction_reference" IS NULL
      AND "verified_at" IS NULL AND "verified_by" IS NULL)
    OR ("payment_method" IS NOT NULL AND "paid_amount_centavos" IS NOT NULL
      AND "payer_name" IS NOT NULL AND btrim("payer_name") <> ''
      AND "provider_transaction_reference" IS NOT NULL AND btrim("provider_transaction_reference") <> ''
      AND "verified_at" IS NOT NULL AND "verified_by" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE TABLE "registration_participant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"booking_id" uuid NOT NULL,
	"role" "registration_participant_role" NOT NULL,
	"position" integer NOT NULL,
	"full_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"occupation" text,
	"city" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_participant_position_non_negative" CHECK ("position" >= 0),
	CONSTRAINT "registration_participant_name_present" CHECK (btrim("full_name") <> ''),
	CONSTRAINT "registration_participant_email_normalized" CHECK ("email" = lower(btrim("email")) AND "email" <> ''),
	CONSTRAINT "registration_participant_phone_present" CHECK (btrim("phone") <> ''),
	CONSTRAINT "registration_participant_role_fields" CHECK (
    ("role" = 'point_person' AND "position" = 0
      AND "occupation" IS NOT NULL AND btrim("occupation") <> '')
    OR ("role" = 'participant' AND "position" > 0
      AND "occupation" IS NULL AND "city" IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX "registration_booking_session_created_idx" ON "registration_booking" ("workshop_session_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "registration_participant_booking_position_idx" ON "registration_participant" ("booking_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "registration_participant_booking_email_idx" ON "registration_participant" ("booking_id","email");--> statement-breakpoint
CREATE INDEX "registration_participant_booking_idx" ON "registration_participant" ("booking_id","id");--> statement-breakpoint
ALTER TABLE "registration_booking" ADD CONSTRAINT "registration_booking_4ODydON9D1dB_fkey" FOREIGN KEY ("workshop_session_id") REFERENCES "workshop_session"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "registration_booking" ADD CONSTRAINT "registration_booking_verified_by_user_id_fkey" FOREIGN KEY ("verified_by") REFERENCES "user"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "registration_participant" ADD CONSTRAINT "registration_participant_CC46FUj7Zwsd_fkey" FOREIGN KEY ("booking_id") REFERENCES "registration_booking"("id") ON DELETE CASCADE;