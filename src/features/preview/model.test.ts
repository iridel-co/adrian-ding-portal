import { describe, expect, it } from "vitest";

import {
  buildProgramPreview,
  buildProgramRowPreview,
  buildSessionPreview,
  buildWorkshopPreview,
  previewPayloadSchema,
  PREVIEW_MESSAGE_TYPE,
  type SessionPreviewSource,
  type WorkshopPreviewSource
} from "@/features/preview/model";

const workshop: WorkshopPreviewSource = {
  title: " Exceptional Salesmanship ",
  tags: [{ name: "Sales" }, { name: "Customer Experience" }],
  heroMedia: { url: "https://cdn.example.com/hero.jpg", alt: "A full room" },
  summary: "Close more deals.",
  problem: "",
  intro: "A one-day workshop.",
  outcomes: ["Open strong", " ", "Close clean"],
  curriculum: ["Mindset"],
  inclusions: [],
  whatToExpect: [],
  audience: "",
  format: "",
  primerVideoUrl: "",
  defaultVenueName: "SEDA Ayala Center Cebu",
  defaultCity: "Cebu City",
  defaultVenueMapUrl: "",
  defaultPriceCentavos: 650000,
  defaultPriceNote: "VAT exclusive",
  defaultCapacity: 40,
  clients: [
    { name: "Unilever", status: "published", logo: { url: "https://cdn.example.com/unilever.png", alt: "" } },
    { name: "Draft Co", status: "draft", logo: null },
    { name: "PLDT", status: "published", logo: null }
  ]
};

const session: SessionPreviewSource = {
  date: "2026-10-09",
  endDate: "2026-10-10",
  startTime: "09:00",
  endTime: "17:00",
  venueName: "Marco Polo Plaza",
  city: "Cebu City",
  venueMapUrl: "https://maps.example.com/marco-polo",
  priceCentavos: 1850000,
  priceNote: "",
  earlyBirdPriceCentavos: null,
  earlyBirdEndsOn: "",
  capacity: 25
};

describe("buildWorkshopPreview", () => {
  it("uses workshop defaults and trims text", () => {
    const model = buildWorkshopPreview(workshop);

    expect(model.title).toBe("Exceptional Salesmanship");
    expect(model.tags).toEqual(["Sales", "Customer Experience"]);
    expect(model.venueName).toBe("SEDA Ayala Center Cebu");
    expect(model.priceText).toBe("₱6,500");
    expect(model.capacity).toBe(40);
  });

  it("shows only published clients, in their picked order", () => {
    const model = buildWorkshopPreview(workshop);

    expect(model.clientLogos).toEqual([
      { name: "Unilever", logo: { url: "https://cdn.example.com/unilever.png", alt: "" } },
      { name: "PLDT", logo: null }
    ]);
  });

  it("turns empty fields into null and drops blank list items", () => {
    const model = buildWorkshopPreview({ ...workshop, defaultPriceCentavos: null, heroMedia: null });

    expect(model.problem).toBeNull();
    expect(model.priceText).toBeNull();
    expect(model.heroImage).toBeNull();
    expect(model.outcomes).toEqual(["Open strong", "Close clean"]);
  });

  it("has no date without a session", () => {
    const model = buildWorkshopPreview(workshop);

    expect(model.dateText).toBeNull();
    expect(model.shortDateText).toBeNull();
    expect(model.timeText).toBeNull();
  });

  it("takes dates from the next session but keeps workshop defaults", () => {
    const model = buildWorkshopPreview(workshop, session);

    expect(model.dateText).toContain("2026");
    expect(model.venueName).toBe("SEDA Ayala Center Cebu");
    expect(model.priceText).toBe("₱6,500");
  });
});

describe("buildSessionPreview promos", () => {
  it("shows the early bird price, its end date and the group tags", () => {
    const model = buildSessionPreview(workshop, {
      ...session,
      earlyBirdPriceCentavos: 1_500_000,
      earlyBirdEndsOn: "2026-12-15"
    });

    expect(model.earlyBirdPriceText).toBe("₱15,000");
    expect(model.earlyBirdEndsText).toBe("Until Dec 15");
    expect(model.groupDiscountTags).toEqual(["5% off for 5-9", "10% off for 10+"]);
  });

  it("shows no early bird price without an early bird rate", () => {
    const model = buildSessionPreview(workshop, session);

    expect(model.earlyBirdPriceText).toBeNull();
    expect(model.earlyBirdEndsText).toBeNull();
  });
});

describe("buildSessionPreview", () => {
  it("overrides venue, price and seats with session values", () => {
    const model = buildSessionPreview(workshop, session);

    expect(model.venueName).toBe("Marco Polo Plaza");
    expect(model.venueMapUrl).toBe("https://maps.example.com/marco-polo");
    expect(model.priceText).toBe("₱18,500");
    expect(model.priceNote).toBeNull();
    expect(model.capacity).toBe(25);
    expect(model.title).toBe("Exceptional Salesmanship");
  });

  it("shows the full range for a multi-day session", () => {
    const model = buildSessionPreview(workshop, session);

    expect(model.dateText).toMatch(/Oct\s9,\s2026 - .*Oct\s10,\s2026/);
    expect(model.shortDateText).toBe("Oct 9, 2026 - Oct 10, 2026");
    expect(model.timeText).toMatch(/^9:00\sAM - 5:00\sPM$/);
  });

  it("treats an empty end date as a one-day session", () => {
    const model = buildSessionPreview(workshop, { ...session, endDate: "" });

    expect(model.shortDateText).toBe("Oct 9, 2026");
  });

  it("has no time text when a time is missing", () => {
    const model = buildSessionPreview(workshop, { ...session, endTime: "" });

    expect(model.timeText).toBeNull();
  });
});

describe("previewPayloadSchema", () => {
  it("accepts a built model", () => {
    const payload = {
      type: PREVIEW_MESSAGE_TYPE,
      view: "page",
      content: {
        kind: "workshop",
        model: buildSessionPreview(workshop, session)
      }
    };

    expect(previewPayloadSchema.safeParse(payload).success).toBe(true);
  });

  it("rejects an unknown message", () => {
    expect(previewPayloadSchema.safeParse({ type: "other" }).success).toBe(false);
  });
});

const program = {
  id: "edited",
  title: " Inspirational Keynotes ",
  slug: "inspirational-keynotes",
  summary: " Story-led keynotes. ",
  overview: "  A keynote built around the event theme.  ",
  image: null,
  imageFocus: { x: 30, y: 70 },
  usefulFor: [" Sales summits ", "", "Kick-offs"]
};

function publishedCard(id: string) {
  return {
    id,
    title: id,
    slug: id,
    summary: "",
    overview: "",
    image: { url: `https://cdn.example.com/${id}.jpg`, alt: id },
    imageFocus: { x: 50, y: 50 },
    usefulFor: ["Teams"]
  };
}

describe("buildProgramPreview", () => {
  it("trims text, drops empty list items and marks empty values as null", () => {
    expect(buildProgramPreview({ ...program, slug: " " })).toEqual({
      title: "Inspirational Keynotes",
      slug: null,
      summary: "Story-led keynotes.",
      overview: "A keynote built around the event theme.",
      image: null,
      imageFocus: { x: 30, y: 70 },
      usefulFor: ["Sales summits", "Kick-offs"]
    });
  });
});

describe("buildProgramRowPreview", () => {
  it("keeps a published program at its saved place with its unsaved values", () => {
    const row = buildProgramRowPreview(program, [
      publishedCard("first"),
      { ...publishedCard("edited"), title: "Old title" },
      publishedCard("last")
    ]);

    expect(row.editedIndex).toBe(1);
    expect(row.cards.map((card) => card.title)).toEqual([
      "first",
      "Inspirational Keynotes",
      "last"
    ]);
  });

  it("puts a program that is not published at the end", () => {
    const row = buildProgramRowPreview(program, [publishedCard("first"), publishedCard("last")]);

    expect(row.editedIndex).toBe(2);
    expect(row.cards.map((card) => card.title)).toEqual([
      "first",
      "last",
      "Inspirational Keynotes"
    ]);
  });

  it("passes the payload schema", () => {
    const payload = {
      type: PREVIEW_MESSAGE_TYPE,
      view: "card",
      content: buildProgramRowPreview(program, [])
    };

    expect(previewPayloadSchema.safeParse(payload).success).toBe(true);
  });
});
