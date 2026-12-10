import "@tanstack/react-start/server-only";
import { and, asc, desc, eq, ilike, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { registrationBooking, registrationParticipant, user, workshop, workshopSession } from "@/db/schema";
import type { Db } from "@/db";
import { escapeLike, fetchPage } from "@/features/shared/list-query";
import { IntakeError, IntakeErrorCode } from "./errors";
import type { groupRegistrationListSchema } from "./registration-staff-schemas";

const pointPerson = alias(registrationParticipant, "group_point_person");
const verifier = alias(user, "group_verifier");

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
  return { ...booking, participants, timeZone: "Asia/Manila" };
}
