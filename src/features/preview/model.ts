import { z } from "zod";

import { GROUP_DISCOUNT_TIERS, tierRangeLabel } from "@/features/sessions/pricing";
import { formatDateRange, formatMonthDay, formatTimeRange } from "@/features/shared/format";
import { type ImageFocus, imageFocusSchema } from "@/features/shared/image-focus";
import { formatPesos } from "@/features/shared/money";

const imageSchema = z.object({
  url: z.string(),
  alt: z.string()
});

/* Everything the public layout shows for one workshop or session. Null means "not filled in yet". */
export const previewModelSchema = z.object({
  title: z.string().nullable(),
  tags: z.array(z.string()),
  heroImage: imageSchema.nullable(),
  summary: z.string().nullable(),
  problem: z.string().nullable(),
  intro: z.string().nullable(),
  outcomes: z.array(z.string()),
  curriculum: z.array(z.string()),
  inclusions: z.array(z.string()),
  whatToExpect: z.array(z.string()),
  audience: z.string().nullable(),
  format: z.string().nullable(),
  primerVideoUrl: z.string().nullable(),
  dateText: z.string().nullable(),
  shortDateText: z.string().nullable(),
  timeText: z.string().nullable(),
  venueName: z.string().nullable(),
  city: z.string().nullable(),
  venueMapUrl: z.string().nullable(),
  priceText: z.string().nullable(),
  priceNote: z.string().nullable(),
  earlyBirdPriceText: z.string().nullable(),
  earlyBirdEndsText: z.string().nullable(),
  groupDiscountTags: z.array(z.string()),
  capacity: z.number().nullable(),
  clientLogos: z.array(z.object({ name: z.string(), logo: imageSchema.nullable() }))
});

export type PreviewModel = z.infer<typeof previewModelSchema>;

export const previewViewSchema = z.enum(["card", "page"]);

export type PreviewView = z.infer<typeof previewViewSchema>;

export const PREVIEW_MESSAGE_TYPE = "content-preview";

/* One in-house program card on the corporate training page. */
export const programPreviewModelSchema = z.object({
  title: z.string().nullable(),
  slug: z.string().nullable(),
  summary: z.string().nullable(),
  overview: z.string().nullable(),
  image: imageSchema.nullable(),
  imageFocus: imageFocusSchema,
  usefulFor: z.array(z.string())
});

export type ProgramPreviewModel = z.infer<typeof programPreviewModelSchema>;

export const previewContentSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("workshop"),
    model: previewModelSchema
  }),
  z.object({
    kind: z.literal("program"),
    cards: z.array(programPreviewModelSchema),
    editedIndex: z.number().int().min(0)
  })
]);

export type PreviewContent = z.infer<typeof previewContentSchema>;

export type PreviewKind = PreviewContent["kind"];

/* The views each content kind offers, in tab order. */
export const PREVIEW_VIEWS: Record<PreviewKind, PreviewView[]> = {
  workshop: ["card", "page"],
  program: ["card"]
};

/* The message the editor posts to the preview frame. */
export const previewPayloadSchema = z.object({
  type: z.literal(PREVIEW_MESSAGE_TYPE),
  view: previewViewSchema,
  content: previewContentSchema
});

export type PreviewPayload = z.infer<typeof previewPayloadSchema>;

/* The message the preview frame posts when it is ready to receive a payload. */
export const PREVIEW_READY_MESSAGE = "content-preview-ready";

type PreviewImage = { url: string; alt: string };

export type WorkshopPreviewSource = {
  title: string;
  tags: { name: string }[];
  heroMedia: PreviewImage | null;
  summary: string;
  problem: string;
  intro: string;
  outcomes: string[];
  curriculum: string[];
  inclusions: string[];
  whatToExpect: string[];
  audience: string;
  format: string;
  primerVideoUrl: string;
  defaultVenueName: string;
  defaultCity: string;
  defaultVenueMapUrl: string;
  defaultPriceCentavos: number | null;
  defaultPriceNote: string;
  defaultCapacity: number | null;
  clients: { name: string; status: string; logo: PreviewImage | null }[];
};

export type SessionPreviewSource = {
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venueName: string;
  city: string;
  venueMapUrl: string;
  priceCentavos: number | null;
  priceNote: string;
  /* Null, or an empty end date, means no early bird rate. */
  earlyBirdPriceCentavos: number | null;
  earlyBirdEndsOn: string;
  capacity: number | null;
};

/* "5% off for 5-9", one tag per group tier. */
const GROUP_DISCOUNT_TAGS = GROUP_DISCOUNT_TIERS.map(
  (tier) => `${tier.percent}% off for ${tierRangeLabel(tier)}`
);

function text(value: string) {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function list(values: string[]) {
  return values.map((value) => value.trim()).filter((value) => value !== "");
}

/* "Oct 9, 2026" for the card, with the end date for a multi-day session. */
function formatShortDateRange(date: string, endDate: string) {
  const format = (value: string) =>
    new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric"
    });
  return endDate === date ? format(date) : `${format(date)} - ${format(endDate)}`;
}

export type SessionDates = Pick<SessionPreviewSource, "date" | "endDate" | "startTime" | "endTime">;

function dateFields(session: SessionDates | null) {
  if (!session || session.date === "") {
    return { dateText: null, shortDateText: null, timeText: null };
  }

  const endDate = session.endDate === "" ? session.date : session.endDate;
  const hasTimes = session.startTime !== "" && session.endTime !== "";
  return {
    dateText: formatDateRange(session.date, endDate),
    shortDateText: formatShortDateRange(session.date, endDate),
    timeText: hasTimes ? formatTimeRange(session.startTime, session.endTime) : null
  };
}

/* The preview model for a workshop, with dates from its next session if it has one. */
export function buildWorkshopPreview(
  workshop: WorkshopPreviewSource,
  nextSession: SessionDates | null = null
): PreviewModel {
  return {
    title: text(workshop.title),
    tags: workshop.tags.map((tag) => tag.name),
    heroImage: workshop.heroMedia,
    summary: text(workshop.summary),
    problem: text(workshop.problem),
    intro: text(workshop.intro),
    outcomes: list(workshop.outcomes),
    curriculum: list(workshop.curriculum),
    inclusions: list(workshop.inclusions),
    whatToExpect: list(workshop.whatToExpect),
    audience: text(workshop.audience),
    format: text(workshop.format),
    primerVideoUrl: text(workshop.primerVideoUrl),
    ...dateFields(nextSession),
    venueName: text(workshop.defaultVenueName),
    city: text(workshop.defaultCity),
    venueMapUrl: text(workshop.defaultVenueMapUrl),
    priceText:
      workshop.defaultPriceCentavos === null ? null : formatPesos(workshop.defaultPriceCentavos),
    priceNote: text(workshop.defaultPriceNote),
    earlyBirdPriceText: null,
    earlyBirdEndsText: null,
    groupDiscountTags: GROUP_DISCOUNT_TAGS,
    capacity: workshop.defaultCapacity,
    /* Same as the public site: only published clients show. */
    clientLogos: workshop.clients
      .filter((client) => client.status === "published")
      .map(({ name, logo }) => ({ name, logo }))
  };
}

/* The preview model for a session: the parent workshop content with the session's own date, venue, price and seats. */
export function buildSessionPreview(
  workshop: WorkshopPreviewSource,
  session: SessionPreviewSource
): PreviewModel {
  return {
    ...buildWorkshopPreview(workshop, session),
    venueName: text(session.venueName),
    city: text(session.city),
    venueMapUrl: text(session.venueMapUrl),
    priceText: session.priceCentavos === null ? null : formatPesos(session.priceCentavos),
    priceNote: text(session.priceNote),
    ...earlyBirdFields(session),
    capacity: session.capacity
  };
}

function earlyBirdFields(session: SessionPreviewSource) {
  if (session.earlyBirdPriceCentavos === null || session.earlyBirdEndsOn === "") {
    return { earlyBirdPriceText: null, earlyBirdEndsText: null };
  }
  return {
    earlyBirdPriceText: formatPesos(session.earlyBirdPriceCentavos),
    earlyBirdEndsText: `Until ${formatMonthDay(session.earlyBirdEndsOn)}`
  };
}

export type ProgramPreviewSource = {
  title: string;
  slug: string;
  summary: string;
  overview: string;
  image: PreviewImage | null;
  imageFocus: ImageFocus;
  usefulFor: string[];
};

export function buildProgramPreview(program: ProgramPreviewSource): ProgramPreviewModel {
  return {
    title: text(program.title),
    slug: text(program.slug),
    summary: text(program.summary),
    overview: text(program.overview),
    image: program.image,
    imageFocus: program.imageFocus,
    usefulFor: list(program.usefulFor)
  };
}

type PublishedCard = ProgramPreviewSource & { id: string };

/*
  The published cards in order, with the edited program in its own place.
  A program that is not published goes at the end of the row.
*/
export function buildProgramRowPreview(
  edited: ProgramPreviewSource & { id: string },
  publishedCards: PublishedCard[]
): Extract<PreviewContent, { kind: "program" }> {
  const savedIndex = publishedCards.findIndex((card) => card.id === edited.id);
  const editedIndex = savedIndex === -1 ? publishedCards.length : savedIndex;
  const neighbors = publishedCards.filter((card) => card.id !== edited.id);

  const sources = [
    ...neighbors.slice(0, editedIndex),
    edited,
    ...neighbors.slice(editedIndex)
  ];

  return {
    kind: "program",
    cards: sources.map(buildProgramPreview),
    editedIndex
  };
}
