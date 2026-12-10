CREATE TYPE "registration_price_rate" AS ENUM('regular', 'early_bird');--> statement-breakpoint
ALTER TABLE "workshop_session" ADD COLUMN "early_bird_price_centavos" integer;--> statement-breakpoint
ALTER TABLE "workshop_session" ADD COLUMN "early_bird_starts_on" date;--> statement-breakpoint
ALTER TABLE "workshop_session" ADD COLUMN "early_bird_ends_on" date;--> statement-breakpoint
ALTER TABLE "registration" ADD COLUMN "price_rate" "registration_price_rate" DEFAULT 'regular'::"registration_price_rate" NOT NULL;--> statement-breakpoint
ALTER TABLE "workshop_session" ADD CONSTRAINT "workshop_session_early_bird_complete" CHECK (("early_bird_price_centavos" IS NULL) = ("early_bird_starts_on" IS NULL)
        AND ("early_bird_starts_on" IS NULL) = ("early_bird_ends_on" IS NULL));--> statement-breakpoint
ALTER TABLE "workshop_session" ADD CONSTRAINT "workshop_session_early_bird_price" CHECK ("early_bird_price_centavos" > 0 AND "early_bird_price_centavos" < "price_centavos");--> statement-breakpoint
ALTER TABLE "workshop_session" ADD CONSTRAINT "workshop_session_early_bird_range" CHECK ("early_bird_starts_on" <= "early_bird_ends_on" AND "early_bird_ends_on" <= "date");