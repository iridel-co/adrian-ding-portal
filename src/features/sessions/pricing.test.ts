import { describe, expect, it } from "vitest";

import {
  earlyBirdState,
  groupTierFor,
  quoteRate,
  quoteSession,
  rateInEffect,
  tierRangeLabel
} from "@/features/sessions/pricing";

const session = {
  priceCentavos: 650_000,
  earlyBirdPriceCentavos: 550_000,
  earlyBirdStartsOn: "2026-12-01",
  earlyBirdEndsOn: "2026-12-15"
};

const regularOnly = {
  priceCentavos: 650_000,
  earlyBirdPriceCentavos: null,
  earlyBirdStartsOn: null,
  earlyBirdEndsOn: null
};

/* A Manila wall-clock time as an instant. */
function manila(local: string) {
  return new Date(`${local}+08:00`);
}

describe("rateInEffect", () => {
  it("uses the early bird rate on the last minute of the end date", () => {
    expect(rateInEffect(session, manila("2026-12-15T23:59:59"))).toBe("early_bird");
  });

  it("uses the regular rate from midnight after the end date", () => {
    expect(rateInEffect(session, manila("2026-12-16T00:00:00"))).toBe("regular");
  });

  it("uses the regular rate before the start date", () => {
    expect(rateInEffect(session, manila("2026-11-30T23:59:59"))).toBe("regular");
  });

  it("uses the early bird rate from midnight of the start date", () => {
    expect(rateInEffect(session, manila("2026-12-01T00:00:00"))).toBe("early_bird");
  });

  it("uses the regular rate without an early bird rate", () => {
    expect(rateInEffect(regularOnly, manila("2026-12-10T12:00:00"))).toBe("regular");
  });
});

describe("earlyBirdState", () => {
  it("is upcoming, active, then ended", () => {
    expect(earlyBirdState(session, manila("2026-11-30T12:00:00"))).toBe("upcoming");
    expect(earlyBirdState(session, manila("2026-12-10T12:00:00"))).toBe("active");
    expect(earlyBirdState(session, manila("2026-12-16T12:00:00"))).toBe("ended");
  });

  it("is null without an early bird rate", () => {
    expect(earlyBirdState(regularOnly)).toBeNull();
  });
});

describe("groupTierFor", () => {
  it("gives no tier to 1 to 4 applicants", () => {
    expect(groupTierFor(1)).toBeNull();
    expect(groupTierFor(4)).toBeNull();
  });

  it("gives the small group tier to 5 to 9 applicants", () => {
    expect(groupTierFor(5)?.percent).toBe(5);
    expect(groupTierFor(7)?.id).toBe("small_group");
    expect(groupTierFor(9)?.id).toBe("small_group");
  });

  it("gives the big group tier to 10 or more applicants", () => {
    expect(groupTierFor(10)?.percent).toBe(10);
    expect(groupTierFor(40)?.id).toBe("big_group");
  });

  it("labels each range", () => {
    expect(tierRangeLabel(groupTierFor(5)!)).toBe("5-9");
    expect(tierRangeLabel(groupTierFor(10)!)).toBe("10+");
  });
});

describe("quoteSession", () => {
  it("prices a small group inside the early bird range", () => {
    expect(quoteSession(session, 5, manila("2026-12-10T12:00:00"))).toMatchObject({
      rate: "early_bird",
      unitCentavos: 550_000,
      subtotalCentavos: 2_750_000,
      discountCentavos: 137_500,
      totalCentavos: 2_612_500
    });
  });

  it("prices a big group at the regular rate", () => {
    expect(quoteSession(session, 10, manila("2026-12-20T12:00:00"))).toMatchObject({
      rate: "regular",
      subtotalCentavos: 6_500_000,
      discountCentavos: 650_000,
      totalCentavos: 5_850_000
    });
  });

  it("prices an individual at the regular rate with no discount", () => {
    expect(quoteSession(regularOnly, 1, manila("2026-12-10T12:00:00"))).toMatchObject({
      rate: "regular",
      tier: null,
      discountCentavos: 0,
      totalCentavos: 650_000
    });
  });
});

describe("quoteRate", () => {
  it("rounds a fractional centavo discount half up", () => {
    expect(quoteRate(99_999, 5)).toMatchObject({
      subtotalCentavos: 499_995,
      discountCentavos: 25_000,
      totalCentavos: 474_995
    });
  });

  it("rounds a discount below half a centavo down", () => {
    expect(quoteRate(99_997, 5)).toMatchObject({ subtotalCentavos: 499_985, discountCentavos: 24_999 });
  });
});
