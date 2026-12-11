import { groupRegistrantSort, workshopSort, registrantSort, sortDirection } from "./sorting";
import { z } from "zod";
import { paymentMethod, sessionStatus } from "@/db/schema";
import { inquiryPageSchema as pageSchema } from "./schemas";

export const registrationSessionListSchema = pageSchema.extend({
  sort: workshopSort, direction: sortDirection.default("asc"),
  when: z.enum(["upcoming", "past", "all"]).default("upcoming"),
  status: z.enum([...sessionStatus.enumValues, "all"]).default("all"),
  workshopId: z.uuid().optional()
});

export const registrationListSchema = pageSchema.extend({
  sort: registrantSort, direction: sortDirection,
  workshopSessionId: z.uuid(),
  filter: z.enum(["active", "unpaid", "paid", "cancelled", "all"]).default("active"),
  search: z.string().trim().max(200).default("")
});

export const groupRegistrationListSchema = pageSchema.extend({
  sort: groupRegistrantSort, direction: sortDirection,
  workshopSessionId: z.uuid(),
  filter: z.enum(["active", "unpaid", "paid", "cancelled", "all"]).default("active"),
  search: z.string().trim().max(200).default("")
});

export const registrationDetailSchema = pageSchema.extend({ id: z.uuid() });
export const groupRegistrationDetailSchema = z.strictObject({ id: z.uuid(), historyOffset: z.number().int().min(0).max(100000).default(0) });

export enum RegistrationAction {
  MarkPaid = "mark_paid",
  CorrectPayment = "correct_payment",
  Cancel = "cancel"
}

const expected = { id: z.uuid(), expectedUpdatedAt: z.iso.datetime({ offset: true }) };
const reason = z.string().trim().min(1).max(2000);
export const registrationActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...expected, action: z.literal(RegistrationAction.MarkPaid), expectedIsPaid: z.literal(false),
    paymentMethod: z.enum(paymentMethod.enumValues), paidAmountCentavos: z.number().int().min(0).max(2147483647),
    payerName: z.string().trim().min(1).max(200), providerTransactionReference: z.string().trim().min(1).max(200) }),
  z.strictObject({ ...expected, action: z.literal(RegistrationAction.CorrectPayment), expectedIsPaid: z.literal(true), reason }),
  z.strictObject({ ...expected, action: z.literal(RegistrationAction.Cancel), expectedIsPaid: z.literal(false), reason })
]);

export const groupRegistrationActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...expected, action: z.literal(RegistrationAction.MarkPaid), expectedIsPaid: z.literal(false),
    paymentMethod: z.enum(paymentMethod.enumValues), paidAmountCentavos: z.number().int().min(0).max(2147483647),
    payerName: z.string().trim().min(1).max(200), providerTransactionReference: z.string().trim().min(1).max(200) }),
  z.strictObject({ ...expected, action: z.literal(RegistrationAction.Cancel), expectedIsPaid: z.literal(false), reason })
]);

export const groupParticipantReplacementSchema = z.strictObject({
  bookingId: z.uuid(), participantId: z.uuid(), expectedUpdatedAt: z.iso.datetime({ offset: true }),
  fullName: z.string().trim().min(2).max(200),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z.string().trim().max(40)
    .regex(/^\+?[0-9 ().-]+$/, "Enter a contact number.")
    .refine(value => { const digits = value.replace(/\D/g, "").length; return digits >= 7 && digits <= 15; }, "Enter a contact number with 7 to 15 digits.")
});

export const registrationEmailRetrySchema = z.strictObject({ registrationId: z.uuid(), jobId: z.uuid() });
export const groupRegistrationEmailRetrySchema = z.strictObject({ registrationBookingId: z.uuid(), jobId: z.uuid() });
