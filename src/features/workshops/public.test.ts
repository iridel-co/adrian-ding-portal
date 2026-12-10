import { describe, expect, it } from "vitest";

import {
  findLastSessions,
  findNextSession,
  groupUpcomingSessions,
  toPublicSession
} from "@/features/workshops/public";

const now = new Date("2026-10-01T12:00:00+08:00");

function session(overrides: Partial<Parameters<typeof toPublicSession>[0]> = {}) {
  return {
    id: "s1",
    workshopId: "w1",
    date: "2026-10-09",
    endDate: "2026-10-09",
    startTime: "09:00:00",
    endTime: "17:00:00",
    venueName: "SEDA Ayala Center Cebu",
    city: "Cebu City",
    venueMapUrl: null,
    registrationCutoffAt: null,
    priceCentavos: 650000,
    priceNote: "",
    earlyBirdPriceCentavos: null as number | null,
    earlyBirdStartsOn: null as string | null,
    earlyBirdEndsOn: null as string | null,
    capacity: 40,
    reserved: 0,
    status: "open" as const,
    createdBy: null,
    updatedBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

describe("toPublicSession", () => {
  it.each([
    [0, 40],
    [17, 23],
    [40, 0],
    [41, 0]
  ])("returns seats left for %i reserved seats", (reserved, seatsLeft) => {
    const result = toPublicSession(session({ reserved }), now);
    expect(result.seatsLeft).toBe(seatsLeft);
    expect(result).not.toHaveProperty("reserved");
  });

  it("returns Manila times without seconds and the price in centavos", () => {
    expect(toPublicSession(session(), now)).toMatchObject({
      date: "2026-10-09",
      startTime: "09:00",
      endTime: "17:00",
      timezone: "Asia/Manila",
      venueName: "SEDA Ayala Center Cebu",
      price: { centavos: 650000, currency: "PHP", note: "" },
      isRegistrationOpen: true
    });
  });
});

describe("toPublicSession promos", () => {
  const withEarlyBird = (startsOn: string, endsOn: string) =>
    session({ earlyBirdPriceCentavos: 550000, earlyBirdStartsOn: startsOn, earlyBirdEndsOn: endsOn, priceNote: "VAT exclusive" });

  it("returns an active early bird rate", () => {
    expect(toPublicSession(withEarlyBird("2026-09-20", "2026-10-05"), now).earlyBird).toEqual({
      price: { centavos: 550000, currency: "PHP", note: "VAT exclusive" },
      startsOn: "2026-09-20",
      endsOn: "2026-10-05",
      isActive: true
    });
  });

  it("returns an ended early bird rate as inactive", () => {
    expect(toPublicSession(withEarlyBird("2026-09-01", "2026-09-30"), now).earlyBird?.isActive).toBe(false);
  });

  it("returns null without an early bird rate and keeps the regular price", () => {
    const result = toPublicSession(session(), now);
    expect(result.earlyBird).toBeNull();
    expect(result.price).toEqual({ centavos: 650000, currency: "PHP", note: "" });
  });

  it("returns the group discount tiers", () => {
    expect(toPublicSession(session(), now).groupDiscounts).toEqual([
      { id: "small_group", minApplicants: 5, maxApplicants: 9, percent: 5 },
      { id: "big_group", minApplicants: 10, maxApplicants: null, percent: 10 }
    ]);
  });
});

describe("groupUpcomingSessions", () => {
  it("drops past, draft and cancelled sessions and sorts by start", () => {
    const grouped = groupUpcomingSessions(
      [
        session({ id: "late", date: "2026-11-01", endDate: "2026-11-01" }),
        session({ id: "early" }),
        session({ id: "past", date: "2026-09-01", endDate: "2026-09-01" }),
        session({ id: "cancelled", status: "cancelled" }),
        session({ id: "draft", status: "draft" })
      ],
      now
    );

    expect(grouped.get("w1")?.map((item) => item.id)).toEqual(["early", "late"]);
  });
});

describe("findNextSession", () => {
  it("picks the earliest open session, skipping closed ones", () => {
    const grouped = groupUpcomingSessions(
      [
        session({ id: "closed", status: "closed", date: "2026-10-05", endDate: "2026-10-05" }),
        session({ id: "open" })
      ],
      now
    );

    expect(findNextSession(grouped.get("w1"))?.id).toBe("open");
  });

  it("returns null when there is no open session", () => {
    expect(findNextSession([])).toBeNull();
    expect(findNextSession(undefined)).toBeNull();
  });
});

describe("findLastSessions", () => {
  it("picks the most recent ended open or closed session for each workshop", () => {
    const result = findLastSessions(
      [
        session({ id: "older", date: "2026-08-01", endDate: "2026-08-01" }),
        session({ id: "latest", date: "2026-09-20", endDate: "2026-09-20", status: "closed" }),
        session({ id: "cancelled", date: "2026-09-25", endDate: "2026-09-25", status: "cancelled" }),
        session({ id: "draft", date: "2026-09-26", endDate: "2026-09-26", status: "draft" }),
        session({ id: "upcoming", date: "2026-10-09", endDate: "2026-10-09" }),
        session({ id: "other", workshopId: "w2", date: "2026-07-01", endDate: "2026-07-01" })
      ],
      now
    );

    expect(result.get("w1")?.id).toBe("latest");
    expect(result.get("w1")?.isRegistrationOpen).toBe(false);
    expect(result.get("w2")?.id).toBe("other");
  });

  it("skips a session that ends later today", () => {
    const result = findLastSessions(
      [session({ date: "2026-10-01", endDate: "2026-10-01", endTime: "17:00:00" })],
      now
    );
    expect(result.size).toBe(0);
  });
});
