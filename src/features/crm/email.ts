import "@tanstack/react-start/server-only";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { inquiryHasContactRoute } from "./inquiry-contacts";
import { CrmEmailKind, CrmEmailState, corporateInquiry, crmEmailJob, registration, registrationBooking, type CrmEmailPayload } from "@/db/schema";
import type { DbOrTx } from "@/features/shared/db-types";
import { logActivity } from "@/features/shared/audit";
import type { PortalActor } from "@/lib/access";
import { EmailDeliveryErrorCode, IntakeError, IntakeErrorCode } from "./errors";
import { registrationMessageHasPlaceholders } from "./registration-template";
import { corporateMessageHasPlaceholders } from "./templates";

export type EmailTransport = (payload: CrmEmailPayload, key: string) => Promise<{ id: string }>;

class DeliveryError extends Error {
  constructor(public code: EmailDeliveryErrorCode) { super(code); }
}

export async function sendViaResend(payload: CrmEmailPayload, key: string, apiKey: string) {
  const { replyTo, attachments, ...message } = payload;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(10000), redirect: "error",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify({ ...message, ...(replyTo ? { reply_to: replyTo } : {}),
      ...(attachments ? { attachments: attachments.map(({ filename, content }) => ({ filename, content })) } : {}) })
  });
  if (!response.ok) throw new DeliveryError(response.status === 409 ? EmailDeliveryErrorCode.ProviderConflict : response.status === 429 ? EmailDeliveryErrorCode.ProviderThrottled : EmailDeliveryErrorCode.ProviderRejected);
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("id" in body) || typeof body.id !== "string" || !body.id.trim() || body.id.length > 256) {
    throw new DeliveryError(EmailDeliveryErrorCode.ProviderResponseInvalid);
  }
  return { id: body.id };
}

// Resend retains keys for 24 hours. Leave a minute for request timing and clock
// differences; never retry an attempted message beyond this conservative window.
// shortcut: definite rejections also expire; retain attempt outcomes if retries beyond 24 hours are needed.
const RETRY_WINDOW_MS = (24 * 60 * 60 - 60) * 1000;
const LEASE_MS = 60000;

// Keep the saved message and job ID unchanged so retries use the same provider key.
// shortcut: direct database edits bypass this rule; add a trigger if other writers need enforcement.
export async function sendEmailJob(db: DbOrTx, id: string, apiKey: string,
  transport: EmailTransport = (payload, key) => sendViaResend(payload, key, apiKey), actor?: PortalActor) {
  const claimed = await db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    const [lookup] = await tx.select({ corporateInquiryId: crmEmailJob.corporateInquiryId, registrationId: crmEmailJob.registrationId, registrationBookingId: crmEmailJob.registrationBookingId }).from(crmEmailJob).where(eq(crmEmailJob.id, id));
    if (!lookup) return null;
    // Staff changes lock the owning record before its jobs. Use that order here
    // too, and release all locks before the provider call.
    const [inquiry] = lookup.corporateInquiryId ? await tx.select({ ...getTableColumns(corporateInquiry), hasContactRoute: inquiryHasContactRoute }).from(corporateInquiry)
      .where(eq(corporateInquiry.id, lookup.corporateInquiryId)).for("share") : [];
    const [owner] = lookup.registrationId ? await tx.select().from(registration)
      .where(eq(registration.id, lookup.registrationId)).for("share") : [];
    const [bookingOwner] = lookup.registrationBookingId ? await tx.select().from(registrationBooking)
      .where(eq(registrationBooking.id, lookup.registrationBookingId)).for("share") : [];
    const [job] = await tx.select().from(crmEmailJob).where(eq(crmEmailJob.id, id)).for("update");
    if (!job || [CrmEmailState.Sent, CrmEmailState.Skipped, CrmEmailState.NeedsReconciliation].some(state => state === job.state)) return null;
    const [{ instant }] = await tx.execute<{ instant: string }>(sql`select clock_timestamp() as instant`);
    const now = new Date(instant);
    if (job.state === CrmEmailState.Sending && job.leaseExpiresAt && job.leaseExpiresAt > now) return null;
    if (job.kind === CrmEmailKind.CorporateOverdue && (!inquiry || inquiry.status !== "INQUIRY" || !inquiry.hasContactRoute || inquiry.contactedAt !== null || inquiry.slaDueAt >= now)) {
      await tx.update(crmEmailJob).set({ state: CrmEmailState.Skipped, leaseExpiresAt: null, lastErrorCode: EmailDeliveryErrorCode.InquiryReminderObsolete }).where(eq(crmEmailJob.id, id));
      return null;
    }
    if ((job.registrationId && (!owner || owner.cancelledAt !== null || (job.kind === CrmEmailKind.PaymentInstructions && owner.isPaid)))
      || (job.registrationBookingId && (!bookingOwner || bookingOwner.cancelledAt !== null
        || (job.kind === CrmEmailKind.PaymentInstructions && bookingOwner.isPaid)
        || (job.kind === CrmEmailKind.PaymentAcknowledgment && !bookingOwner.isPaid)))) {
      await tx.update(crmEmailJob).set({ state: CrmEmailState.Skipped, leaseExpiresAt: null, lastErrorCode: job.kind === CrmEmailKind.PaymentInstructions ? EmailDeliveryErrorCode.PaymentInstructionsObsolete : EmailDeliveryErrorCode.PaymentAcknowledgmentObsolete })
        .where(eq(crmEmailJob.id, id));
      return null;
    }
    // Keep the original snapshot and provider key available if staff mark Paid again.
    if (job.kind === CrmEmailKind.PaymentAcknowledgment && !owner?.isPaid && !bookingOwner?.isPaid) return null;
    if (job.firstAttemptAt && now.getTime() - job.firstAttemptAt.getTime() >= RETRY_WINDOW_MS) {
      await tx.update(crmEmailJob).set({ state: CrmEmailState.NeedsReconciliation, leaseExpiresAt: null, lastErrorCode: EmailDeliveryErrorCode.IdempotencyWindowExpired }).where(eq(crmEmailJob.id, id));
      return null;
    }
    if (job.corporateInquiryId && corporateMessageHasPlaceholders(job.payload)) throw new IntakeError(503, IntakeErrorCode.EmailUnavailable);
    if ((job.registrationId || job.registrationBookingId) && registrationMessageHasPlaceholders(job.payload)) throw new IntakeError(503, IntakeErrorCode.EmailUnavailable);
    const [claimed] = await tx.update(crmEmailJob).set({ state: CrmEmailState.Sending, attemptCount: job.attemptCount + 1,
      firstAttemptAt: job.firstAttemptAt ?? now, lastAttemptAt: now, leaseExpiresAt: new Date(now.getTime() + LEASE_MS), lastErrorCode: null })
      .where(eq(crmEmailJob.id, id)).returning();
    const ownerId = job.corporateInquiryId ?? job.registrationId ?? job.registrationBookingId;
    if (actor && ownerId) {
      await logActivity(tx, { userId: actor.id, action: "update", entityType: job.corporateInquiryId ? "corporate_inquiry" : job.registrationBookingId ? "registration_booking" : "registration",
        entityId: ownerId,
        changes: { emailRetry: { from: { jobId: id, state: job.state, attemptCount: job.attemptCount },
          to: { jobId: id, state: CrmEmailState.Sending, attemptCount: claimed.attemptCount } },
          actor: { from: null, to: { id: actor.id, name: actor.name, email: actor.email } } } });
    }
    return claimed;
  });
  if (!claimed) return;
  let result: { id: string };
  try {
    result = await transport(claimed.payload, claimed.id);
    if (!result.id?.trim() || result.id.length > 256) throw new DeliveryError(EmailDeliveryErrorCode.ProviderResponseInvalid);
  } catch (error) {
    await db.update(crmEmailJob).set({ state: CrmEmailState.Failed, leaseExpiresAt: null,
      lastErrorCode: error instanceof DeliveryError ? error.code : EmailDeliveryErrorCode.ProviderRequestFailed })
      .where(and(eq(crmEmailJob.id, id), eq(crmEmailJob.state, CrmEmailState.Sending), eq(crmEmailJob.attemptCount, claimed.attemptCount)));
    return;
  }
  // The attempt number prevents a late response from overwriting a newer claim.
  // If this write fails, the lease remains recoverable with the SAME provider key.
  await db.update(crmEmailJob).set({ state: CrmEmailState.Sent, sentAt: sql`clock_timestamp()`, providerId: result.id, leaseExpiresAt: null, lastErrorCode: null })
    .where(and(eq(crmEmailJob.id, id), eq(crmEmailJob.state, CrmEmailState.Sending), eq(crmEmailJob.attemptCount, claimed.attemptCount)));
}
