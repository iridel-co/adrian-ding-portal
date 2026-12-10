import "@tanstack/react-start/server-only";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";

import { crmSubmissionKey, registration, registrationBooking, registrationParticipant, workshop, workshopSession } from "@/db/schema";
import { quoteGroupRegistration, groupParticipantCount, type GroupRegistrationContract } from "./registration-pricing";
import type { DbOrTx } from "@/features/shared/db-types";
import { hasSessionStarted } from "@/features/shared/time";
import { IntakeError, IntakeErrorCode } from "./errors";
import { allocateRegistrationReference } from "./registration-reference";

type GroupAcceptance = { accepted: true; reference?: string; isPaid?: false };
type GroupAcceptanceResult = { response: GroupAcceptance; jobs: string[] };

const originalResult = (reference: string): GroupAcceptance => ({ accepted: true, reference, isPaid: false });

async function payloadHash(data: GroupRegistrationContract) {
  const canonical = JSON.stringify({ kind: "group_registration", data: Object.fromEntries(
    Object.entries(data).sort(([a], [b]) => a.localeCompare(b))) });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Accept a group booking without exposing prices or capacity decisions to the
 * client. The workshop session row is locked while individual and group seats
 * are counted, so concurrent submissions cannot overbook the run.
 */
export async function acceptGroupRegistration(
  db: DbOrTx,
  data: GroupRegistrationContract,
  key: string,
  now = new Date()
): Promise<GroupAcceptanceResult> {
  if (data.consent !== true) throw new IntakeError(400, IntakeErrorCode.ConsentRequired);
  const hash = await payloadHash(data);

  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`crm:key:${key}`}, 0))`);

    const [receipt] = await tx.select().from(crmSubmissionKey).where(eq(crmSubmissionKey.key, key));
    if (receipt) {
      if (receipt.payloadHash !== hash || !receipt.registrationBookingId) {
        throw new IntakeError(409, IntakeErrorCode.IdempotencyKeyMismatch);
      }
      const [saved] = await tx.select({ reference: registrationBooking.reference, idempotencyKey: registrationBooking.idempotencyKey })
        .from(registrationBooking).where(eq(registrationBooking.id, receipt.registrationBookingId));
      if (!saved) throw new IntakeError(503, IntakeErrorCode.IntakeUnavailable);
      return {
        response: saved.idempotencyKey === key ? originalResult(saved.reference) : { accepted: true },
        jobs: []
      };
    }

    const [run] = await tx.select({ workshopId: workshopSession.workshopId })
      .from(workshopSession).where(eq(workshopSession.id, data.workshopSessionId));
    if (!run) throw new IntakeError(409, IntakeErrorCode.SessionUnavailable);

    // Match the individual intake's lock order so course/session edits cannot
    // race reference allocation or the capacity check.
    const [course] = await tx.select().from(workshop).where(eq(workshop.id, run.workshopId)).for("update");
    const [session] = await tx.select().from(workshopSession)
      .where(eq(workshopSession.id, data.workshopSessionId)).for("update");
    const acceptedAt = now;
    if (!course || !session || session.workshopId !== course.id || course.status !== "published" || !course.courseCode
      || session.status !== "open" || hasSessionStarted(session, acceptedAt)
      || (session.registrationCutoffAt && acceptedAt >= session.registrationCutoffAt)) {
      throw new IntakeError(409, IntakeErrorCode.SessionUnavailable);
    }

    const emails = [data.pointPerson.email, ...data.participants.map(participant => participant.email)];
    const activeIndividual = and(eq(registration.workshopSessionId, session.id), isNull(registration.cancelledAt));
    const [individualDuplicate] = await tx.select({ id: registration.id }).from(registration)
      .where(and(activeIndividual, inArray(registration.email, emails))).limit(1);
    const [groupDuplicate] = await tx.select({ id: registrationParticipant.id })
      .from(registrationParticipant)
      .innerJoin(registrationBooking, eq(registrationParticipant.bookingId, registrationBooking.id))
      .where(and(eq(registrationBooking.workshopSessionId, session.id), inArray(registrationParticipant.email, emails)))
      .limit(1);
    if (individualDuplicate || groupDuplicate) {
      throw new IntakeError(409, IntakeErrorCode.RegistrationAlreadyExists);
    }

    const participantCount = groupParticipantCount(data);
    const [individualSeats] = await tx.select({ total: count() }).from(registration).where(activeIndividual);
    const [groupSeats] = await tx.select({
      total: sql<number>`coalesce(sum(${registrationBooking.participantCount}), 0)::int`
    }).from(registrationBooking).where(eq(registrationBooking.workshopSessionId, session.id));
    const occupiedSeats = individualSeats.total + Number(groupSeats.total ?? 0);
    if (occupiedSeats + participantCount > session.capacity) {
      throw new IntakeError(409, IntakeErrorCode.SoldOut);
    }

    const quote = quoteGroupRegistration(session, data, acceptedAt);
    const reference = await allocateRegistrationReference(tx, course.courseCode);
    const [booking] = await tx.insert(registrationBooking).values({
      workshopSessionId: session.id,
      reference,
      idempotencyKey: key,
      payloadHash: hash,
      participantCount,
      priceRate: quote.rate,
      unitPriceCentavos: quote.unitCentavos,
      grossPriceCentavos: quote.subtotalCentavos,
      discountPercent: quote.tier?.percent ?? 0,
      discountCentavos: quote.discountCentavos,
      totalPriceCentavos: quote.totalCentavos,
      consentAt: acceptedAt,
      createdAt: acceptedAt,
      updatedAt: acceptedAt
    }).returning({ id: registrationBooking.id });

    await tx.insert(registrationParticipant).values([
      {
        bookingId: booking.id,
        role: "point_person",
        position: 0,
        fullName: data.pointPerson.fullName,
        email: data.pointPerson.email,
        phone: data.pointPerson.phone,
        occupation: data.pointPerson.occupation,
        city: data.pointPerson.city,
        createdAt: acceptedAt
      },
      ...data.participants.map((participant, index) => ({
        bookingId: booking.id,
        role: "participant" as const,
        position: index + 1,
        fullName: participant.fullName,
        email: participant.email,
        phone: participant.phone,
        occupation: null,
        city: null,
        createdAt: acceptedAt
      }))
    ]);
    await tx.insert(crmSubmissionKey).values({ key, payloadHash: hash, registrationBookingId: booking.id });

    return { response: originalResult(reference), jobs: [] };
  });
}
