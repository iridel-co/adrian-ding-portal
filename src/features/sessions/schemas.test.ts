import { describe, expect, it } from "vitest";

import { listInput, sessionSaveSchema } from "@/features/sessions/schemas";

const valid = {
  date: "2026-10-09",
  endDate: "",
  startTime: "09:00",
  endTime: "17:00",
  venueName: "SEDA Ayala Center Cebu, E-bloc",
  city: "Cebu City",
  venueMapUrl: "",
  registrationCutoff: "",
  priceCentavos: 650000,
  priceNote: "",
  earlyBirdPriceCentavos: null,
  earlyBirdStartsOn: "",
  earlyBirdEndsOn: "",
  capacity: 30
};

const earlyBird = {
  ...valid,
  earlyBirdPriceCentavos: 550000,
  earlyBirdStartsOn: "2026-09-01",
  earlyBirdEndsOn: "2026-09-15"
};

function issuePaths(input: unknown) {
  const result = sessionSaveSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

describe("sessionSaveSchema early bird rate", () => {
  it("accepts a full early bird rate", () => {
    const parsed = sessionSaveSchema.parse(earlyBird);

    expect(parsed.earlyBirdPriceCentavos).toBe(550000);
    expect(parsed.earlyBirdStartsOn).toBe("2026-09-01");
    expect(parsed.earlyBirdEndsOn).toBe("2026-09-15");
  });

  it("stores no early bird rate when all fields are empty", () => {
    const parsed = sessionSaveSchema.parse(valid);

    expect(parsed.earlyBirdPriceCentavos).toBeNull();
    expect(parsed.earlyBirdStartsOn).toBeNull();
    expect(parsed.earlyBirdEndsOn).toBeNull();
  });

  it("rejects a partial early bird rate on each missing field", () => {
    expect(issuePaths({ ...earlyBird, earlyBirdEndsOn: "" })).toEqual(["earlyBirdEndsOn"]);
    expect(issuePaths({ ...valid, earlyBirdPriceCentavos: 550000 })).toEqual([
      "earlyBirdStartsOn",
      "earlyBirdEndsOn"
    ]);
  });

  it("rejects an early bird price that is not lower than the regular price", () => {
    expect(issuePaths({ ...earlyBird, earlyBirdPriceCentavos: 650000 })).toEqual(["earlyBirdPriceCentavos"]);
    expect(issuePaths({ ...earlyBird, earlyBirdPriceCentavos: 0 })).toEqual(["earlyBirdPriceCentavos"]);
  });

  it("rejects an end date before the start date", () => {
    expect(issuePaths({ ...earlyBird, earlyBirdEndsOn: "2026-08-31" })).toEqual(["earlyBirdEndsOn"]);
  });

  it("rejects an end date after the first day", () => {
    expect(issuePaths({ ...earlyBird, earlyBirdEndsOn: "2026-10-10" })).toEqual(["earlyBirdEndsOn"]);
  });

  it("accepts an end date on the first day", () => {
    expect(issuePaths({ ...earlyBird, earlyBirdEndsOn: "2026-10-09" })).toEqual([]);
  });
});

describe("sessionSaveSchema", () => {
  it("accepts a valid session and adds seconds to times", () => {
    const parsed = sessionSaveSchema.parse(valid);

    expect(parsed.startTime).toBe("09:00:00");
    expect(parsed.registrationCutoff).toBeNull();
    expect(parsed.venueMapUrl).toBeNull();
  });

  it("makes an empty end date the same as the start date", () => {
    expect(sessionSaveSchema.parse(valid).endDate).toBe("2026-10-09");
  });

  it("accepts a later end date for a multi-day session", () => {
    expect(sessionSaveSchema.parse({ ...valid, endDate: "2026-10-11" }).endDate).toBe("2026-10-11");
  });

  it("rejects an end date before the start date", () => {
    expect(issuePaths({ ...valid, endDate: "2026-10-08" })).toEqual(["endDate"]);
  });

  it("rejects an end time before the start time", () => {
    expect(issuePaths({ ...valid, startTime: "17:00", endTime: "09:00" })).toEqual(["endTime"]);
  });

  it("rejects a cutoff after the start", () => {
    expect(issuePaths({ ...valid, registrationCutoff: "2026-10-09T10:00" })).toEqual([
      "registrationCutoff"
    ]);
  });

  it("accepts a cutoff at the start", () => {
    expect(issuePaths({ ...valid, registrationCutoff: "2026-10-09T09:00" })).toEqual([]);
  });

  it("rejects zero capacity and a negative price", () => {
    expect(issuePaths({ ...valid, capacity: 0, priceCentavos: -1 })).toEqual([
      "priceCentavos",
      "capacity"
    ]);
  });

  it("rejects a map link that is not https", () => {
    expect(issuePaths({ ...valid, venueMapUrl: "http://maps.test" })).toEqual(["venueMapUrl"]);
  });
});

describe("listInput", () => {
  it("keeps the date order and returns every session by default", () => {
    expect(listInput.parse({})).toEqual({
      when: "upcoming",
      status: "any",
      direction: "desc",
      offset: 0
    });
  });

  it("rejects an unknown sort column", () => {
    expect(listInput.safeParse({ sort: "createdBy" }).success).toBe(false);
  });
});
