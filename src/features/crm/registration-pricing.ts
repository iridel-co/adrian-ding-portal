import { z } from "zod";

import { quoteSession, type Quote, type SessionPricing } from "@/features/sessions/pricing";

/**
 * The point person is included in the applicant count. `participants` in the
 * request contains the other people in the booking.
 */
export const groupParticipantSchema = z.strictObject({
  fullName: z.string().trim().min(2).max(200),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z.string().trim().max(40)
    .regex(/^\+?[0-9 ().-]+$/, "Enter a contact number.")
    .refine((value) => {
      const digits = value.replace(/\D/g, "").length;
      return digits >= 7 && digits <= 15;
    }, "Enter a contact number with 7 to 15 digits.")
});

export const groupPointPersonSchema = groupParticipantSchema.extend({
  occupation: z.string().trim().min(2).max(200),
  city: z.string().trim().max(200).optional().transform((value) => value || null)
});

export const groupRegistrationContractSchema = z.strictObject({
  bookingType: z.literal("group"),
  workshopSessionId: z.uuid().transform((value) => value.toLowerCase()),
  pointPerson: groupPointPersonSchema,
  participants: z.array(groupParticipantSchema).min(1),
  consent: z.literal(true, { message: "Consent is required." })
}).superRefine((input, context) => {
  const emails = [input.pointPerson.email, ...input.participants.map(participant => participant.email)];
  const seen = new Set<string>();
  emails.forEach((email, index) => {
    if (seen.has(email)) {
      context.addIssue({
        code: "custom",
        path: index === 0 ? ["pointPerson", "email"] : ["participants", index - 1, "email"],
        message: "Each participant must use a different email address."
      });
    }
    seen.add(email);
  });
});

export type GroupRegistrationContract = z.output<typeof groupRegistrationContractSchema>;
export type GroupRegistrationQuote = Quote;

export function groupParticipantCount(input: Pick<GroupRegistrationContract, "participants">) {
  return input.participants.length + 1;
}

/**
 * Use the shared session pricing rules for the complete booking. The server
 * supplies the session row and acceptance time; the request never supplies a
 * price.
 */
export function quoteGroupRegistration(
  session: SessionPricing,
  input: Pick<GroupRegistrationContract, "participants">,
  now: Date = new Date()
) {
  return quoteSession(session, groupParticipantCount(input), now);
}
