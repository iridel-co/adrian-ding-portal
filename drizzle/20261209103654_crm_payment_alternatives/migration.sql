DROP INDEX "payment_account_one_active_idx";--> statement-breakpoint
ALTER TABLE "payment_account" ADD COLUMN "is_primary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Preserve the database-selected account; environment fallback is never promoted implicitly.
UPDATE "payment_account" SET "is_primary" = true WHERE "is_active" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_account_one_primary_idx" ON "payment_account" ("is_primary") WHERE "is_primary" = true;--> statement-breakpoint
ALTER TABLE "payment_account" ADD CONSTRAINT "payment_account_primary_active" CHECK (NOT "is_primary" OR "is_active");--> statement-breakpoint
ALTER TABLE "payment_account" ADD CONSTRAINT "payment_account_active_unarchived" CHECK (NOT "is_active" OR "archived_at" IS NULL);
