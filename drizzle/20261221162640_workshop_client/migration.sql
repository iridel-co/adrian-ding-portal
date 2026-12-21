CREATE TABLE "workshop_client" (
	"workshop_id" uuid,
	"client_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "workshop_client_pkey" PRIMARY KEY("workshop_id","client_id")
);
--> statement-breakpoint
CREATE INDEX "workshop_client_clientId_idx" ON "workshop_client" ("client_id");--> statement-breakpoint
ALTER TABLE "workshop_client" ADD CONSTRAINT "workshop_client_workshop_id_workshop_id_fkey" FOREIGN KEY ("workshop_id") REFERENCES "workshop"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workshop_client" ADD CONSTRAINT "workshop_client_client_id_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "client"("id") ON DELETE RESTRICT;