import { inquirySort, sortDirection } from "./sorting";
import { corporateInquiryStatus } from "@/db/schema";
import { z } from "zod";

const requiredText = (max: number, min = 2) => z.string().trim().min(min).max(max);
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((value) => value || null);

const contactFields = {
  fullName: requiredText(200),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  phone: z.string().trim().max(40)
    .regex(/^\+?[0-9 ().-]+$/, "Enter a contact number.")
    .refine((value) => {
      const digits = value.replace(/\D/g, "").length;
      return digits >= 7 && digits <= 15;
    }, "Enter a contact number with 7 to 15 digits."),
  consent: z.literal(true, { message: "Consent is required." })
};

const optionalDate = z.union([z.iso.date(), z.literal("")]).optional().transform(value => value || null);

// Keep picked dates structured and preserve "Not fixed yet" as separate text.
export const corporateInquirySchema = z.strictObject({
  ...contactFields,
  company: requiredText(200),
  role: requiredText(200),
  program: requiredText(200, 1),
  attendees: requiredText(100, 1),
  targetDateFrom: optionalDate,
  targetDateTo: optionalDate,
  targetDateText: optionalText(200),
  venue: requiredText(300),
  context: optionalText(5000),
  alsoInterested: z.array(requiredText(200, 1)).max(20).default([])
}).superRefine(validateTargetDates);

function validateTargetDates(input: { targetDateFrom?: string | null; targetDateTo?: string | null; targetDateText?: string | null }, context: z.RefinementCtx) {
  if (input.targetDateFrom && input.targetDateText) {
    context.addIssue({ code: "custom", path: ["targetDateText"], message: "Choose picked dates or a rough date description." });
  }
  if (!input.targetDateFrom && !input.targetDateText) {
    context.addIssue({ code: "custom", path: ["targetDateFrom"], message: "A start date or rough date description is required." });
  }
  if (input.targetDateTo && !input.targetDateFrom) {
    context.addIssue({ code: "custom", path: ["targetDateFrom"], message: "An end date needs a start date." });
  }
  if (input.targetDateFrom && input.targetDateTo && input.targetDateTo < input.targetDateFrom) {
    context.addIssue({ code: "custom", path: ["targetDateTo"], message: "End date cannot precede start date." });
  }
}

const optionalContact = (schema: z.ZodString) => z.string().trim().pipe(z.union([schema, z.literal("")])).optional().transform(value => value || null);
// Validate trimmed blanks as missing; nonblank values retain the registration-grade checks.
const optionalEmail = z.string().trim().toLowerCase().max(254).pipe(z.union([z.email(), z.literal("")])).optional().transform(value => value || null);
const optionalPhone = z.string().trim().pipe(z.union([contactFields.phone, z.literal("")])).optional().transform(value => value || null);
export const inquiryContactSchema = z.strictObject({
  name: requiredText(200), email: optionalEmail, phone: optionalPhone
});
export const inquiryContactEditSchema = inquiryContactSchema.extend({
  inquiryId: z.uuid(), contactId: z.uuid(),
  expected: z.strictObject({ name: z.string().max(200), email: z.string().max(254).nullable(), phone: z.string().max(40).nullable() })
});

export const inquiryDurations = ["keynote", "pocket", "half_day", "full_day", "two_days"] as const;
export const inquiryDurationLabels: Record<typeof inquiryDurations[number], string> = {
  keynote: "Keynote (1 hr)", pocket: "Pocket (2 hrs)", half_day: "Halfday (3–4 hrs)",
  full_day: "Full Day (8 hrs)", two_days: "Two Days (16 hrs)"
};
const { program: _legacyProgram, ...revisedFields } = corporateInquirySchema.shape;
export const corporateInquiryV2Schema = z.strictObject({
  ...revisedFields,
  schemaVersion: z.literal(2),
  fullName: optionalContact(z.string().trim().max(200).min(2)),
  email: optionalEmail,
  phone: optionalPhone,
  programs: z.array(requiredText(200, 1)).min(1).max(20).refine(values => new Set(values).size === values.length, "Choose each programme once."),
  duration: z.enum(inquiryDurations)
}).superRefine(validateTargetDates);

// The request body of the public inquiry endpoint: the answers, a honeypot field and a Turnstile token.
export const corporateInquirySubmissionSchema = corporateInquirySchema.safeExtend({
  website: z.string().max(200).default(""),
  turnstileToken: z.string().min(1).max(2048)
});

export const corporateInquiryV2SubmissionSchema = corporateInquiryV2Schema.safeExtend({
  website: z.string().max(200).default(""), turnstileToken: z.string().min(1).max(2048)
});
export const corporateInquirySubmissionUnion = z.union([corporateInquirySubmissionSchema, corporateInquiryV2SubmissionSchema]);
export function corporateSubmissionValidator(requireToken: boolean) {
  return requireToken ? corporateInquirySubmissionUnion : z.union([
    corporateInquirySubmissionSchema.safeExtend({ turnstileToken: z.string().max(2048) }),
    corporateInquiryV2SubmissionSchema.safeExtend({ turnstileToken: z.string().max(2048) })
  ]);
}

// Validate the Idempotency-Key header separately from the submission body.
export const idempotencyKeySchema = z.uuidv4().transform((value) => value.toLowerCase());

export type CorporateInquiryInput = z.output<typeof corporateInquirySchema>;
export type CorporateInquiryAnswers = CorporateInquiryInput | z.output<typeof corporateInquiryV2Schema>;
export type CorporateMailData = Omit<CorporateInquiryInput, "fullName" | "email" | "phone"> & {
  fullName: string | null; email: string | null; phone: string | null;
  programs?: string[]; duration?: typeof inquiryDurations[number];
};

export const inquiryPageSchema = z.strictObject({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(100000).default(0)
});

export const inquiryListSchema = inquiryPageSchema.extend({
  sort: inquirySort, direction: sortDirection,
  status: z.enum(["all", "non-spam", ...corporateInquiryStatus.enumValues]).default("all"),
  search: z.string().trim().max(200).default("")
});

export const inquiryTransitionSchema = z.strictObject({
  expectedStatus: z.enum(corporateInquiryStatus.enumValues),
  status: z.enum(corporateInquiryStatus.enumValues).exclude(["INQUIRY"]),
  lostReason: z.string().trim().min(1).max(2000).optional()
}).superRefine((input, context) => {
  if (input.status === input.expectedStatus) {
    context.addIssue({ code: "custom", path: ["status"], message: "Choose a different status." });
  }
  if (input.status === "LOST" && !input.lostReason) {
    context.addIssue({ code: "custom", path: ["lostReason"], message: "Loss reason is required." });
  }
  if (input.status !== "LOST" && input.lostReason !== undefined) {
    context.addIssue({ code: "custom", path: ["lostReason"], message: "A loss reason applies only to lost inquiries." });
  }
});

// Reply and proposal milestones are recorded independently from the sales stage.
// A first reply does not imply that an inquiry is already in negotiation.
export const inquiryMilestoneSchema = z.strictObject({
  expectedStatus: z.enum(corporateInquiryStatus.enumValues),
  milestone: z.enum(["first_reply", "proposal_sent"]),
  estimatedValueCentavos: z.number().int().min(0).max(2147483647).optional()
}).superRefine((input, context) => {
  if (input.milestone === "proposal_sent" && input.estimatedValueCentavos === undefined) {
    context.addIssue({ code: "custom", path: ["estimatedValueCentavos"], message: "Proposal value is required." });
  }
  if (input.milestone === "first_reply" && input.estimatedValueCentavos !== undefined) {
    context.addIssue({ code: "custom", path: ["estimatedValueCentavos"], message: "A first reply does not have a proposal value." });
  }
});

export const registrationSchema = z.strictObject({
  ...contactFields,
  workshopSessionId: z.uuid().transform(value => value.toLowerCase()),
  occupation: requiredText(200),
  salaryRange: requiredText(100, 1),
  city: optionalText(200)
});

export type RegistrationInput = z.output<typeof registrationSchema>;
