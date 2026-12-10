import { describe, expect, it } from "vitest";

import {
  earlyBirdSavingText,
  formatPromoCell,
  GROUP_DISCOUNT_NOTE,
  promoSummaryRows
} from "@/features/sessions/promo-summary";

describe("promoSummaryRows", () => {
  it("prices both rates for each row", () => {
    const rows = promoSummaryRows(650_000, 550_000);

    expect(rows.map((row) => row.label)).toEqual([
      "Individual (1)",
      "Small group (5-9) · 5% off",
      "Big group (10+) · 10% off"
    ]);
    expect(rows.map((row) => row.earlyBird && formatPromoCell(row.earlyBird))).toEqual([
      "₱5,500",
      "₱26,125 for 5 · ₱5,225 each",
      "₱49,500 for 10 · ₱4,950 each"
    ]);
    expect(rows.map((row) => formatPromoCell(row.regular))).toEqual([
      "₱6,500",
      "₱30,875 for 5 · ₱6,175 each",
      "₱58,500 for 10 · ₱5,850 each"
    ]);
  });

  it("leaves the early bird cells empty without an early bird price", () => {
    expect(promoSummaryRows(650_000, null).every((row) => row.earlyBird === null)).toBe(true);
  });
});

describe("earlyBirdSavingText", () => {
  it("states the saving in pesos and percent", () => {
    expect(earlyBirdSavingText(650_000, 550_000)).toBe("Saves ₱1,000 (15%) per person");
  });

  it("is null when a price is missing or there is no saving", () => {
    expect(earlyBirdSavingText(null, 550_000)).toBeNull();
    expect(earlyBirdSavingText(650_000, null)).toBeNull();
    expect(earlyBirdSavingText(650_000, 650_000)).toBeNull();
  });
});

it("describes the fixed group discounts", () => {
  expect(GROUP_DISCOUNT_NOTE).toBe(
    "Group discounts are fixed: 5% off for 5-9 applicants, 10% off for 10+ applicants."
  );
});
