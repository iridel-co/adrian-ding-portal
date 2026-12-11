import "@tanstack/react-start/server-only";
import { and, asc, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { CrmEmailKind, CrmEmailState, activityLog, crmEmailJob, registration, registrationBooking, registrationParticipant, user, workshop, workshopSession } from "@/db/schema";
import type { Db } from "@/db";
import { diffChanges, logActivity } from "@/features/shared/audit";
import type { PortalActor } from "@/lib/access";
import { escapeLike, fetchPage } from "@/features/shared/list-query";
import { EmailDeliveryErrorCode, IntakeError, IntakeErrorCode } from "./errors";
import { sendEmailJob, type EmailTransport } from "./email";
import { registrationMessageHasPlaceholders, groupRegistrationAcknowledgmentMessage, type RegistrationMailConfig } from "./registration-template";
import type { groupParticipantReplacementSchema, groupRegistrationActionSchema, groupRegistrationListSchema } from "./registration-staff-schemas";

const pointPerson = alias(registrationParticipant, "group_point_person");
const verifier = alias(user, "group_verifier");
const canceller = alias(user, "group_canceller");
const emailFields = {
  id: crmEmailJob.id, kind: crmEmailJob.kind, state: crmEmailJob.state, attemptCount: crmEmailJob.attemptCount,
  firstAttemptAt: crmEmailJob.firstAttemptAt, lastAttemptAt: crmEmailJob.lastAttemptAt,
  leaseExpiresAt: crmEmailJob.leaseExpiresAt, sentAt: crmEmailJob.sentAt, lastErrorCode: crmEmailJob.lastErrorCode
};

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type HistoryChanges = Record<string, { from: JsonValue; to: JsonValue }>;
const historyChangesSchema = z.record(z.string(), z.object({ from: z.unknown(), to: z.unknown() }));
const groupStatus = sql<string>`case when ${registrationBooking.cancelledAt} is not null then 'Cancelled' when ${registrationBooking.isPaid} then 'Paid' else 'Unpaid' end`;

export async function listGroupRegistrations(db: Db, input: z.output<typeof groupRegistrationListSchema>) {
  const pattern = `%${escapeLike(input.search)}%`;
  const order = input.direction === "asc" ? asc : desc;
  const columns = {
    pointPerson: pointPerson.fullName,
    status: groupStatus,
    participantCount: registrationBooking.participantCount,
    totalPriceCentavos: registrationBooking.totalPriceCentavos,
    createdAt: registrationBooking.createdAt
  };
  const query = db.select({
    id: registrationBooking.id,
    reference: registrationBooking.reference,
    pointPerson: pointPerson.fullName,
    pointPersonEmail: pointPerson.email,
    participantCount: registrationBooking.participantCount,
    priceRate: registrationBooking.priceRate,
    totalPriceCentavos: registrationBooking.totalPriceCentavos,
    isPaid: registrationBooking.isPaid,
    cancelledAt: registrationBooking.cancelledAt,
    createdAt: registrationBooking.createdAt,
    updatedAt: registrationBooking.updatedAt
  }).from(registrationBooking).innerJoin(pointPerson, and(
    eq(pointPerson.bookingId, registrationBooking.id),
    eq(pointPerson.role, "point_person")
  )).where(and(
    eq(registrationBooking.workshopSessionId, input.workshopSessionId),
    input.filter === "active" ? isNull(registrationBooking.cancelledAt) : undefined,
    input.filter === "unpaid" ? and(isNull(registrationBooking.cancelledAt), eq(registrationBooking.isPaid, false)) : undefined,
    input.filter === "paid" ? and(isNull(registrationBooking.cancelledAt), eq(registrationBooking.isPaid, true)) : undefined,
    input.filter === "cancelled" ? sql`${registrationBooking.cancelledAt} is not null` : undefined,
    input.search ? or(
      ilike(registrationBooking.reference, pattern),
      ilike(pointPerson.fullName, pattern),
      ilike(pointPerson.email, pattern)
    ) : undefined
  )).orderBy(order(columns[input.sort]), desc(registrationBooking.id)).$dynamic();
  const { items, hasMore } = await fetchPage(query, input);
  return { items, hasMore };
}

export async function groupRegistrationDetail(db: Db, id: string, historyOffset = 0) {
  const [booking] = await db.select({
    id: registrationBooking.id,
    workshopSessionId: registrationBooking.workshopSessionId,
    reference: registrationBooking.reference,
    participantCount: registrationBooking.participantCount,
    priceRate: registrationBooking.priceRate,
    unitPriceCentavos: registrationBooking.unitPriceCentavos,
    grossPriceCentavos: registrationBooking.grossPriceCentavos,
    discountPercent: registrationBooking.discountPercent,
    discountCentavos: registrationBooking.discountCentavos,
    totalPriceCentavos: registrationBooking.totalPriceCentavos,
    consentAt: registrationBooking.consentAt,
    isPaid: registrationBooking.isPaid,
    paymentMethod: registrationBooking.paymentMethod,
    paidAmountCentavos: registrationBooking.paidAmountCentavos,
    payerName: registrationBooking.payerName,
    providerTransactionReference: registrationBooking.providerTransactionReference,
    verifiedAt: registrationBooking.verifiedAt,
    verifiedByName: verifier.name,
    cancelledAt: registrationBooking.cancelledAt,
    cancelledByName: canceller.name,
    cancellationReason: registrationBooking.cancellationReason,
    createdAt: registrationBooking.createdAt,
    updatedAt: registrationBooking.updatedAt,
    workshopTitle: workshop.title,
    courseCode: workshop.courseCode,
    date: workshopSession.date,
    endDate: workshopSession.endDate,
    startTime: workshopSession.startTime,
    endTime: workshopSession.endTime,
    venueName: workshopSession.venueName,
    city: workshopSession.city,
    sessionStatus: workshopSession.status,
    capacity: workshopSession.capacity
  }).from(registrationBooking)
    .innerJoin(workshopSession, eq(workshopSession.id, registrationBooking.workshopSessionId))
    .innerJoin(workshop, eq(workshop.id, workshopSession.workshopId))
    .leftJoin(verifier, eq(verifier.id, registrationBooking.verifiedBy))
    .leftJoin(canceller, eq(canceller.id, registrationBooking.cancelledBy))
    .where(eq(registrationBooking.id, id));
  if (!booking) throw new IntakeError(404, IntakeErrorCode.RegistrationNotFound);
  const participants = await db.select({
    id: registrationParticipant.id,
    role: registrationParticipant.role,
    position: registrationParticipant.position,
    fullName: registrationParticipant.fullName,
    email: registrationParticipant.email,
    phone: registrationParticipant.phone,
    occupation: registrationParticipant.occupation,
    city: registrationParticipant.city,
    createdAt: registrationParticipant.createdAt
  }).from(registrationParticipant)
    .where(eq(registrationParticipant.bookingId, id))
    .orderBy(asc(registrationParticipant.position));
  const emailJobs = await db.select(emailFields).from(crmEmailJob)
    .where(eq(crmEmailJob.registrationBookingId, id)).orderBy(asc(crmEmailJob.kind));
  const historyRows = await db.select({ id: activityLog.id, action: activityLog.action, createdAt: activityLog.createdAt, changes: activityLog.changes })
    .from(activityLog).where(and(eq(activityLog.entityType, "registration_booking"), eq(activityLog.entityId, id)))
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id)).limit(20).offset(historyOffset);
  const history = historyRows.map(entry => ({ ...entry, changes: JSON.parse(JSON.stringify(historyChangesSchema.parse(entry.changes))) as HistoryChanges }));
  return { ...booking, participants, emailJobs, history, historyOffset, historyHasMore: historyRows.length === 20, timeZone: "Asia/Manila" };
}

export async function changeGroupRegistration(
  db: Db,
  actor: PortalActor,
  input: z.output<typeof groupRegistrationActionSchema>,
  config: RegistrationMailConfig
) {
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    const [lookup] = await tx.select({ workshopSessionId: registrationBooking.workshopSessionId })
      .from(registrationBooking).where(eq(registrationBooking.id, input.id));
    if (!lookup) throw new IntakeError(404, IntakeErrorCode.RegistrationNotFound);
    const [lockedSession] = await tx.select({ id: workshopSession.id }).from(workshopSession)
      .where(eq(workshopSession.id, lookup.workshopSessionId)).for("update");
    if (!lockedSession) throw new IntakeError(404, IntakeErrorCode.RegistrationSessionNotFound);
    const [before] = await tx.select().from(registrationBooking)
      .where(eq(registrationBooking.id, input.id)).for("update");
    if (!before) throw new IntakeError(404, IntakeErrorCode.RegistrationNotFound);
    if (before.isPaid !== input.expectedIsPaid || before.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()) {
      throw new IntakeError(409, IntakeErrorCode.RegistrationStatusChanged);
    }
    if (before.cancelledAt) throw new IntakeError(409, IntakeErrorCode.RegistrationCancelled);
    if (before.isPaid) throw new IntakeError(409, IntakeErrorCode.RegistrationStatusChanged);

    const updatedAt = sql`greatest(clock_timestamp(), ${registrationBooking.updatedAt} + interval '1 millisecond')`;
    if (input.action === "cancel") {
      const [after] = await tx.update(registrationBooking).set({
        cancelledAt: sql`clock_timestamp()`,
        cancelledBy: actor.id,
        cancellationReason: input.reason,
        updatedAt
      }).where(eq(registrationBooking.id, input.id)).returning();
      await tx.update(crmEmailJob).set({ state: CrmEmailState.Skipped, leaseExpiresAt: null, lastErrorCode: EmailDeliveryErrorCode.PaymentInstructionsObsolete })
        .where(and(eq(crmEmailJob.registrationBookingId, input.id), eq(crmEmailJob.kind, CrmEmailKind.PaymentInstructions),
          sql`${crmEmailJob.state} in (${CrmEmailState.Pending}, ${CrmEmailState.Failed})`));
      await logActivity(tx, { userId: actor.id, action: "status_change", entityType: "registration_booking", entityId: input.id,
        changes: { ...diffChanges(before, after), actor: { from: null, to: { id: actor.id, name: actor.name, email: actor.email } } } });
      return { changed: true, isPaid: after.isPaid, cancelledAt: after.cancelledAt, updatedAt: after.updatedAt, jobs: [] as string[] };
    }

    const [session] = await tx.select({
      date: workshopSession.date, endDate: workshopSession.endDate, startTime: workshopSession.startTime,
      endTime: workshopSession.endTime, venueName: workshopSession.venueName, city: workshopSession.city,
      title: workshop.title
    }).from(workshopSession).innerJoin(workshop, eq(workshop.id, workshopSession.workshopId))
      .where(eq(workshopSession.id, before.workshopSessionId));
    if (!session) throw new IntakeError(404, IntakeErrorCode.RegistrationSessionNotFound);
    const participants = await tx.select({ position: registrationParticipant.position, fullName: registrationParticipant.fullName, role: registrationParticipant.role, email: registrationParticipant.email })
      .from(registrationParticipant).where(eq(registrationParticipant.bookingId, before.id)).orderBy(asc(registrationParticipant.position));
    const [point] = participants.filter(participant => participant.role === "point_person");
    if (!point) throw new IntakeError(503, IntakeErrorCode.IntakeUnavailable);

    const [after] = await tx.update(registrationBooking).set({
      isPaid: true,
      paymentMethod: input.paymentMethod,
      paidAmountCentavos: input.paidAmountCentavos,
      payerName: input.payerName,
      providerTransactionReference: input.providerTransactionReference,
      verifiedAt: sql`clock_timestamp()`,
      verifiedBy: actor.id,
      updatedAt
    }).where(eq(registrationBooking.id, input.id)).returning();

    const [existing] = await tx.select().from(crmEmailJob)
      .where(and(eq(crmEmailJob.registrationBookingId, input.id), eq(crmEmailJob.kind, CrmEmailKind.PaymentAcknowledgment))).for("update");
    const jobs: string[] = [];
    if (existing) {
      if ([CrmEmailState.Pending, CrmEmailState.Failed, CrmEmailState.Sending].some(state => state === existing.state)) jobs.push(existing.id);
    } else {
      const payload = await groupRegistrationAcknowledgmentMessage(config,
        { reference: after.reference, participantCount: after.participantCount, priceRate: after.priceRate, totalPriceCentavos: after.totalPriceCentavos, paidAmountCentavos: input.paidAmountCentavos },
        { fullName: point.fullName, email: point.email }, participants.map(({ position, fullName, role }) => ({ position, fullName, role })),
        { title: session.title }, session);
      if (config.REGISTRATION_EMAIL_ENABLED && registrationMessageHasPlaceholders(payload)) {
        throw new IntakeError(503, IntakeErrorCode.EmailUnavailable);
      }
      const [job] = await tx.insert(crmEmailJob).values({ registrationBookingId: input.id, kind: CrmEmailKind.PaymentAcknowledgment, payload }).returning({ id: crmEmailJob.id });
      jobs.push(job.id);
    }
    // A payment confirmation makes the saved payment-instructions message
    // obsolete. Do not touch a sending job: an in-flight provider request
    // cannot be recalled and must keep its original outcome.
    await tx.update(crmEmailJob).set({ state: CrmEmailState.Skipped, leaseExpiresAt: null, lastErrorCode: EmailDeliveryErrorCode.PaymentInstructionsObsolete })
      .where(and(eq(crmEmailJob.registrationBookingId, input.id), eq(crmEmailJob.kind, CrmEmailKind.PaymentInstructions),
        sql`${crmEmailJob.state} in (${CrmEmailState.Pending}, ${CrmEmailState.Failed})`));
    await logActivity(tx, { userId: actor.id, action: "status_change", entityType: "registration_booking", entityId: input.id,
      changes: { ...diffChanges(before, after), actor: { from: null, to: { id: actor.id, name: actor.name, email: actor.email } } } });
    return { changed: true, isPaid: after.isPaid, updatedAt: after.updatedAt, jobs };
  });
}

export async function replaceGroupParticipant(
  db: Db,
  actor: PortalActor,
  input: z.output<typeof groupParticipantReplacementSchema>
) {
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    const [reference] = await tx.select({ workshopSessionId: registrationBooking.workshopSessionId })
      .from(registrationBooking).where(eq(registrationBooking.id, input.bookingId));
    if (!reference) throw new IntakeError(404, IntakeErrorCode.RegistrationNotFound);
    await tx.select({ id: workshopSession.id }).from(workshopSession)
      .where(eq(workshopSession.id, reference.workshopSessionId)).for("update");
    const [booking] = await tx.select().from(registrationBooking)
      .where(eq(registrationBooking.id, input.bookingId)).for("update");
    if (!booking) throw new IntakeError(404, IntakeErrorCode.RegistrationNotFound);
    if (booking.cancelledAt) throw new IntakeError(409, IntakeErrorCode.RegistrationCancelled);
    if (booking.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()) {
      throw new IntakeError(409, IntakeErrorCode.RegistrationStatusChanged);
    }
    const [participant] = await tx.select().from(registrationParticipant)
      .where(and(eq(registrationParticipant.id, input.participantId), eq(registrationParticipant.bookingId, booking.id)))
      .for("update");
    if (!participant || participant.role !== "participant") throw new IntakeError(409, IntakeErrorCode.RegistrationStatusChanged);

    const [individualDuplicate] = await tx.select({ id: registration.id }).from(registration)
      .where(and(eq(registration.workshopSessionId, booking.workshopSessionId), isNull(registration.cancelledAt), eq(registration.email, input.email)));
    const [groupDuplicate] = await tx.select({ id: registrationParticipant.id }).from(registrationParticipant)
      .innerJoin(registrationBooking, eq(registrationParticipant.bookingId, registrationBooking.id))
      .where(and(eq(registrationBooking.workshopSessionId, booking.workshopSessionId), isNull(registrationBooking.cancelledAt),
        eq(registrationParticipant.email, input.email), sql`${registrationParticipant.id} <> ${participant.id}`));
    if (individualDuplicate || groupDuplicate) throw new IntakeError(409, IntakeErrorCode.RegistrationAlreadyExists);

    const replacement = { id: participant.id, position: participant.position, role: participant.role, fullName: participant.fullName, email: participant.email, phone: participant.phone };
    const next = { ...replacement, fullName: input.fullName, email: input.email, phone: input.phone };
    await tx.update(registrationParticipant).set({ fullName: input.fullName, email: input.email, phone: input.phone })
      .where(eq(registrationParticipant.id, participant.id));
    const updatedAt = sql`greatest(clock_timestamp(), ${registrationBooking.updatedAt} + interval '1 millisecond')`;
    const [after] = await tx.update(registrationBooking).set({ updatedAt }).where(eq(registrationBooking.id, booking.id)).returning({ updatedAt: registrationBooking.updatedAt });
    await logActivity(tx, { userId: actor.id, action: "update", entityType: "registration_booking", entityId: booking.id,
      changes: {
        participantReplaced: { from: replacement, to: next },
        actor: { from: null, to: { id: actor.id, name: actor.name, email: actor.email } }
      } });
    return { changed: true, participant: next, updatedAt: after.updatedAt };
  });
}

export async function retryGroupRegistrationEmail(db: Db, bookingId: string, jobId: string, actor: PortalActor,
  apiKey: string, transport?: EmailTransport) {
  const [job] = await db.select({ ...emailFields, now: sql<Date>`clock_timestamp()` }).from(crmEmailJob)
    .where(and(eq(crmEmailJob.id, jobId), eq(crmEmailJob.registrationBookingId, bookingId)));
  if (!job) throw new IntakeError(404, IntakeErrorCode.EmailJobNotFound);
  if (
    ![CrmEmailKind.PaymentInstructions, CrmEmailKind.PaymentAcknowledgment].some(kind => kind === job.kind)
    || ![CrmEmailState.Pending, CrmEmailState.Failed, CrmEmailState.Sending].some(state => state === job.state)
    || (job.state === CrmEmailState.Sending && job.leaseExpiresAt && job.leaseExpiresAt > new Date(job.now))
  ) {
    throw new IntakeError(409, IntakeErrorCode.EmailNotRetryable);
  }
  await sendEmailJob(db, jobId, apiKey, transport, actor);
  const [result] = await db.select(emailFields).from(crmEmailJob).where(eq(crmEmailJob.id, jobId));
  return result;
}
