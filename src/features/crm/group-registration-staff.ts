import "@tanstack/react-start/server-only";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { CrmEmailKind, CrmEmailState, crmEmailJob, registrationBooking, registrationParticipant, user, workshop, workshopSession } from "@/db/schema";
import type { Db } from "@/db";
import { diffChanges, logActivity } from "@/features/shared/audit";
import type { PortalActor } from "@/lib/access";
import { escapeLike, fetchPage } from "@/features/shared/list-query";
import { EmailDeliveryErrorCode, IntakeError, IntakeErrorCode } from "./errors";
import { sendEmailJob, type EmailTransport } from "./email";
import { registrationMessageHasPlaceholders, groupRegistrationAcknowledgmentMessage, type RegistrationMailConfig } from "./registration-template";
import type { groupRegistrationActionSchema, groupRegistrationListSchema } from "./registration-staff-schemas";

const pointPerson = alias(registrationParticipant, "group_point_person");
const verifier = alias(user, "group_verifier");
const emailFields = {
  id: crmEmailJob.id, kind: crmEmailJob.kind, state: crmEmailJob.state, attemptCount: crmEmailJob.attemptCount,
  firstAttemptAt: crmEmailJob.firstAttemptAt, lastAttemptAt: crmEmailJob.lastAttemptAt,
  leaseExpiresAt: crmEmailJob.leaseExpiresAt, sentAt: crmEmailJob.sentAt, lastErrorCode: crmEmailJob.lastErrorCode
};

export async function listGroupRegistrations(db: Db, input: z.output<typeof groupRegistrationListSchema>) {
  const pattern = `%${escapeLike(input.search)}%`;
  const order = input.direction === "asc" ? asc : desc;
  const columns = {
    pointPerson: pointPerson.fullName,
    status: registrationBooking.isPaid,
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
    createdAt: registrationBooking.createdAt,
    updatedAt: registrationBooking.updatedAt
  }).from(registrationBooking).innerJoin(pointPerson, and(
    eq(pointPerson.bookingId, registrationBooking.id),
    eq(pointPerson.role, "point_person")
  )).where(and(
    eq(registrationBooking.workshopSessionId, input.workshopSessionId),
    input.filter === "unpaid" ? eq(registrationBooking.isPaid, false) : undefined,
    input.filter === "paid" ? eq(registrationBooking.isPaid, true) : undefined,
    input.search ? or(
      ilike(registrationBooking.reference, pattern),
      ilike(pointPerson.fullName, pattern),
      ilike(pointPerson.email, pattern)
    ) : undefined
  )).orderBy(order(columns[input.sort]), desc(registrationBooking.id)).$dynamic();
  const { items, hasMore } = await fetchPage(query, input);
  return { items, hasMore };
}

export async function groupRegistrationDetail(db: Db, id: string) {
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
  return { ...booking, participants, emailJobs, timeZone: "Asia/Manila" };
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
    const [before] = await tx.select().from(registrationBooking)
      .where(eq(registrationBooking.id, input.id)).for("update");
    if (!before) throw new IntakeError(404, IntakeErrorCode.RegistrationNotFound);
    if (before.isPaid !== input.expectedIsPaid || before.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()) {
      throw new IntakeError(409, IntakeErrorCode.RegistrationStatusChanged);
    }
    if (before.isPaid) throw new IntakeError(409, IntakeErrorCode.RegistrationStatusChanged);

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

    const updatedAt = sql`greatest(clock_timestamp(), ${registrationBooking.updatedAt} + interval '1 millisecond')`;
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
