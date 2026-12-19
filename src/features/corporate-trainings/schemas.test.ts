import { describe, expect, it } from "vitest";

import {
  OVERVIEW_MAX_LENGTH,
  PROGRAM_FIELD_LABELS,
  programPublishSchema,
  programSaveSchema,
  SUMMARY_MAX_LENGTH,
  USEFUL_FOR_MAX_ITEMS
} from "@/features/corporate-trainings/schemas";
import { findMissingFields } from "@/features/shared/publish";

const IMAGE_ID = "6f1c2b9e-3d4a-4b5c-8d7e-9f0a1b2c3d4e";

describe("programSaveSchema", () => {
  it("drops empty training outline items and trims the rest", () => {
    const parsed = programSaveSchema.parse({
      title: " Keynotes ",
      slug: "keynotes",
      summary: "",
      overview: "",
      imageMediaId: null,
      imageFocusX: 50,
      imageFocusY: 50,
      usefulFor: [" Sales summits ", "", "  "]
    });

    expect(parsed.title).toBe("Keynotes");
    expect(parsed.usefulFor).toEqual(["Sales summits"]);
  });

  it("rejects an empty title", () => {
    const result = programSaveSchema.safeParse({
      title: " ",
      slug: "",
      summary: "",
      overview: "",
      imageMediaId: null,
      imageFocusX: 50,
      imageFocusY: 50,
      usefulFor: []
    });

    expect(result.success).toBe(false);
  });

  it("rejects a photo focus outside the photo", () => {
    const result = programSaveSchema.safeParse({
      title: "Keynotes",
      slug: "keynotes",
      summary: "",
      overview: "",
      imageMediaId: null,
      imageFocusX: 101,
      imageFocusY: 50,
      usefulFor: []
    });

    expect(result.success).toBe(false);
  });
});

describe("programSaveSchema limits", () => {
  const draft = {
    title: "Keynotes",
    slug: "keynotes",
    summary: "",
    overview: "",
    imageMediaId: null,
    imageFocusX: 50,
    imageFocusY: 50,
    usefulFor: [] as string[]
  };

  function firstError(values: Partial<typeof draft>) {
    const result = programSaveSchema.safeParse({ ...draft, ...values });
    return result.success ? null : result.error.issues[0]?.message;
  }

  it("accepts a summary at the limit", () => {
    expect(firstError({ summary: "a".repeat(SUMMARY_MAX_LENGTH) })).toBeNull();
  });

  it("rejects a summary over the limit", () => {
    expect(firstError({ summary: "a".repeat(SUMMARY_MAX_LENGTH + 1) })).toBe("Keep the summary to 240 characters.");
  });

  it("accepts an overview at the limit", () => {
    expect(firstError({ overview: "a".repeat(OVERVIEW_MAX_LENGTH) })).toBeNull();
  });

  it("rejects an overview over the limit", () => {
    expect(firstError({ overview: "a".repeat(OVERVIEW_MAX_LENGTH + 1) })).toBe(
      "Keep the course overview to 1000 characters."
    );
  });

  it("rejects too many training outline items", () => {
    const usefulFor = Array.from({ length: USEFUL_FOR_MAX_ITEMS + 1 }, (_, index) => `Topic ${index}`);

    expect(firstError({ usefulFor })).toBe("Add at most 6 Training Outline items.");
  });
});

describe("programPublishSchema", () => {
  it("names the course overview when it is missing", () => {
    const missing = findMissingFields(
      programPublishSchema,
      {
        title: "Keynotes",
        slug: "keynotes",
        summary: "High-energy keynotes.",
        overview: "",
        imageMediaId: IMAGE_ID,
        usefulFor: ["Sales summits"]
      },
      PROGRAM_FIELD_LABELS
    );

    expect(missing).toEqual(["Course overview"]);
  });

  it("names the card image and the training outline when they are missing", () => {
    const missing = findMissingFields(
      programPublishSchema,
      {
        title: "Keynotes",
        slug: "keynotes",
        summary: "High-energy keynotes.",
        overview: "A keynote shaped around the event theme.",
        imageMediaId: null,
        usefulFor: []
      },
      PROGRAM_FIELD_LABELS
    );

    expect(missing).toEqual(["Card image", "At least one Training Outline item"]);
  });

  it("accepts a complete program", () => {
    const missing = findMissingFields(
      programPublishSchema,
      {
        title: "Keynotes",
        slug: "keynotes",
        summary: "High-energy keynotes.",
        overview: "A keynote shaped around the event theme.",
        imageMediaId: IMAGE_ID,
        usefulFor: ["Sales summits"]
      },
      PROGRAM_FIELD_LABELS
    );

    expect(missing).toEqual([]);
  });
});
