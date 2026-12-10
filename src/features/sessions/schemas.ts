import { z } from "zod";

import { sessionStatus } from "@/db/schema";
import { capacitySchema, centavosSchema, optionalHttpsUrl } from "@/features/shared/field-schemas";
import { listPageLimit, listPageOffset, sortDirection } from "@/features/shared/pagination";
import { normalizeTime } from "@/features/shared/time";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}(:\d{2})?$/;
const LOCAL_DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const dateSchema = z.string().regex(DATE_PATTERN, "Pick a date.");
const timeSchema = z.string().regex(TIME_PATTERN, "Pick a time.").transform(normalizeTime);

/* A Manila wall-clock "YYYY-MM-DDTHH:MM", or null when empty. */
const cutoffSchema = z
  .string()
  .transform((value) => (value === "" ? null : value))
  .pipe(z.string().regex(LOCAL_DATE_TIME_PATTERN, "Pick a date and time.").nullable());

/* An empty end date means a one-day session. */
const endDateSchema = z
  .string()
  .transform((value) => (value === "" ? null : value))
  .pipe(dateSchema.nullable());

const optionalDateSchema = z
  .string()
  .transform((value) => (value === "" ? null : value))
  .pipe(dateSchema.nullable());

type EarlyBirdValues = {
  date: string;
  priceCentavos: number;
  earlyBirdPriceCentavos: number | null;
  earlyBirdStartsOn: string | null;
  earlyBirdEndsOn: string | null;
};

function checkEarlyBird(session: EarlyBirdValues, context: z.RefinementCtx) {
  const { earlyBirdPriceCentavos: price, earlyBirdStartsOn: startsOn, earlyBirdEndsOn: endsOn } = session;
  if (price === null && startsOn === null && endsOn === null) return;

  if (price === null) {
    context.addIssue({ code: "custom", path: ["earlyBirdPriceCentavos"], message: "Enter an early bird price." });
  }
  if (startsOn === null) {
    context.addIssue({ code: "custom", path: ["earlyBirdStartsOn"], message: "Pick a start date." });
  }
  if (endsOn === null) {
    context.addIssue({ code: "custom", path: ["earlyBirdEndsOn"], message: "Pick an end date." });
  }
  if (price !== null && (price <= 0 || price >= session.priceCentavos)) {
    context.addIssue({
      code: "custom",
      path: ["earlyBirdPriceCentavos"],
      message: "The early bird price must be above zero and lower than the regular price."
    });
  }
  if (startsOn !== null && endsOn !== null && endsOn < startsOn) {
    context.addIssue({ code: "custom", path: ["earlyBirdEndsOn"], message: "The end date can't be before the start date." });
  }
  if (endsOn !== null && endsOn > session.date) {
    context.addIssue({
      code: "custom",
      path: ["earlyBirdEndsOn"],
      message: "The early bird rate must end on or before the first day."
    });
  }
}

const END_TIME_ISSUE = {
  path: ["endTime"],
  message: "The end time must be after the start time."
};

const END_DATE_ISSUE = {
  path: ["endDate"],
  message: "The last day can't be before the first day."
};

type DayRange = {
  date: string;
  endDate: string | null;
};

function withEndDate<T extends DayRange>(session: T) {
  return { ...session, endDate: session.endDate ?? session.date };
}

export const sessionTimesSchema = z
  .object({
    date: dateSchema,
    endDate: endDateSchema,
    startTime: timeSchema,
    endTime: timeSchema
  })
  .refine((times) => times.endTime > times.startTime, END_TIME_ISSUE)
  .refine((times) => times.endDate === null || times.endDate >= times.date, END_DATE_ISSUE)
  .transform(withEndDate);

export const sessionSaveSchema = z
  .object({
    date: dateSchema,
    endDate: endDateSchema,
    startTime: timeSchema,
    endTime: timeSchema,
    venueName: z.string().trim(),
    city: z.string().trim(),
    venueMapUrl: optionalHttpsUrl,
    registrationCutoff: cutoffSchema,
    priceCentavos: centavosSchema,
    priceNote: z.string().trim(),
    earlyBirdPriceCentavos: centavosSchema.nullable(),
    earlyBirdStartsOn: optionalDateSchema,
    earlyBirdEndsOn: optionalDateSchema,
    capacity: capacitySchema
  })
  .refine((session) => session.endTime > session.startTime, END_TIME_ISSUE)
  .refine(
    (session) => session.endDate === null || session.endDate >= session.date,
    END_DATE_ISSUE
  )
  .refine(
    (session) =>
      session.registrationCutoff === null ||
      `${session.registrationCutoff}:00` <= `${session.date}T${session.startTime}`,
    {
      path: ["registrationCutoff"],
      message: "Registration must close at or before the session starts."
    }
  )
  .superRefine(checkEarlyBird)
  .transform(withEndDate);

export type SessionSaveInput = z.input<typeof sessionSaveSchema>;

/* What a session needs before it can open, beyond a published workshop. */
export const sessionOpenSchema = z.object({
  venueName: z.string().min(1),
  city: z.string().min(1)
});

export const SESSION_FIELD_LABELS = {
  venueName: "Venue",
  city: "City"
};

export const sessionListSort = z.enum([
  "date",
  "workshopTitle",
  "venueName",
  "priceCentavos",
  "capacity",
  "status"
]);

/*
 * Without a sort, upcoming sessions run soonest first and past ones latest first.
 * Without a limit the list returns every match.
 */
export const listInput = z.object({
  when: z.enum(["upcoming", "past", "all"]).default("upcoming"),
  status: z.enum(["any", ...sessionStatus.enumValues]).default("any"),
  workshopId: z.uuid().optional(),
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
  sort: sessionListSort.optional(),
  direction: sortDirection,
  limit: listPageLimit,
  offset: listPageOffset
});

export const idInput = z.object({
  id: z.uuid()
});

export const createInput = z.object({
  workshopId: z.uuid(),
  times: sessionTimesSchema
});

export const updateInput = z.object({
  id: z.uuid(),
  values: sessionSaveSchema
});

export const statusInput = z.object({
  id: z.uuid(),
  status: z.enum(sessionStatus.enumValues)
});

export const suggestionInput = z.object({
  field: z.enum(["venueName", "city"]),
  query: z.string().trim().default("")
});
