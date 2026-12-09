import "@tanstack/react-start/server-only";
import { eq, sql } from "drizzle-orm";
import { CrmEmailKind, corporateInquiry, crmEmailJob, crmSubmissionKey } from "@/db/schema";
import type { DbOrTx } from "@/features/shared/db-types";
import { inquiryDeadline } from "./deadline";
import { IntakeError, IntakeErrorCode } from "./errors";
import type { CorporateInquiryAnswers, CorporateMailData } from "./schemas";

import { corporateMessages, type CorporateMailConfig } from "./templates";
export type { CorporateMailConfig } from "./templates";

export async function acceptCorporateInquiry(db: DbOrTx, data: CorporateInquiryAnswers, key: string,
  config: CorporateMailConfig, now = new Date()) {
  if (data.consent !== true) throw new IntakeError(400, IntakeErrorCode.ConsentRequired);
  const canonical = JSON.stringify({ kind: "corporate", data: Object.fromEntries(
    Object.entries(data).sort(([a], [b]) => a.localeCompare(b))) });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`crm:key:${key}`}, 0))`);
    const [receipt] = await tx.select().from(crmSubmissionKey).where(eq(crmSubmissionKey.key, key));
    if (receipt && receipt.payloadHash !== hash) throw new IntakeError(409, IntakeErrorCode.IdempotencyKeyMismatch);
    if (receipt) return [] as string[];
    // Hash the original validated version above. Do not add new defaults to old
    // requests: previously accepted keys must keep matching after deployment.
    const normalized: CorporateMailData = "schemaVersion" in data
      ? (() => { const { schemaVersion: _version, ...fields } = data; return { ...fields, program: data.programs.join(", ") }; })()
      : data;
    const { consent: _consent, ...answers } = normalized;
    const [saved] = await tx.insert(corporateInquiry).values({ ...answers, idempotencyKey: key, payloadHash: hash,
      createdAt: now, slaDueAt: inquiryDeadline(now) }).returning({ id: corporateInquiry.id });
    const messages = await corporateMessages(normalized, saved.id, config);
    const jobs = await tx.insert(crmEmailJob).values([
      ...(messages.acknowledgment ? [{ corporateInquiryId: saved.id, kind: CrmEmailKind.CorporateAcknowledgment, payload: messages.acknowledgment }] : []),
      { corporateInquiryId: saved.id, kind: CrmEmailKind.CorporateNotification, payload: messages.notification }
    ]).returning({ id: crmEmailJob.id });
    await tx.insert(crmSubmissionKey).values({ key, payloadHash: hash, corporateInquiryId: saved.id });
    return jobs.map(job => job.id);
  });
}
