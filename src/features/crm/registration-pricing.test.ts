import { describe, expect, it } from "vitest";

import { groupParticipantCount, groupRegistrationContractSchema, quoteGroupRegistration } from "./registration-pricing";

const session = {
  priceCentavos: 650_000,
  earlyBirdPriceCentavos: 550_000,
  earlyBirdStartsOn: "2026-12-01",
  earlyBirdEndsOn: "2026-12-15"
};

const valid = {
  bookingType: "group",
  workshopSessionId: "12345678-abcd-4000-8000-123456789abc",
  pointPerson: {
    fullName: "Maria Santos",
    email: " MARIA@example.com ",
    phone: "+63 917 123 4567",
    occupation: "HR Manager",
    city: " Cebu City "
  },
  participants: [
    { fullName: "Jose Cruz", email: "jose@example.com", phone: "+63 918 123 4567" }
  ],
  consent: true
};

function manila(local: string) {
  return new Date(`${local}+08:00`);
}

describe("group registration contract", () => {
  it("normalizes contacts and counts the point person once", () => {
    const parsed = groupRegistrationContractSchema.parse(valid);
    expect(parsed.pointPerson.email).toBe("maria@example.com");
    expect(parsed.pointPerson.city).toBe("Cebu City");
    expect(groupParticipantCount(parsed)).toBe(2);
  });

  it("rejects duplicate participant emails and client-supplied prices", () => {
    expect(groupRegistrationContractSchema.safeParse({
      ...valid,
      participants: [{ ...valid.participants[0], email: "MARIA@example.com" }]
    }).success).toBe(false);
    expect(groupRegistrationContractSchema.safeParse({ ...valid, priceCentavos: 1 }).success).toBe(false);
  });

  it("requires at least one additional participant", () => {
    expect(groupRegistrationContractSchema.safeParse({ ...valid, participants: [] }).success).toBe(false);
  });
});

describe("quoteGroupRegistration", () => {
  it.each([
    [1, null, 0], [2, null, 0], [3, null, 0], [4, null, 0], [5, "small_group", 5],
    [9, "small_group", 5], [10, "big_group", 10], [11, "big_group", 10], [25, "big_group", 10]
  ])("delegates the confirmed tier for %i applicants", (applicants, tier, percent) => {
    const input = { participants: Array.from({ length: applicants - 1 }, (_, index) => ({
      fullName: `Participant ${index + 1}`,
      email: `participant-${index + 1}@example.com`,
      phone: "+63 917 123 4567"
    })) };
    const quote = quoteGroupRegistration(session, input, manila("2026-12-10T12:00:00"));
    expect(quote.tier?.id ?? null).toBe(tier);
    expect(quote.tier?.percent ?? 0).toBe(percent);
    expect(quote.applicants).toBe(applicants);
  });

  it("uses the early-bird rate and shared half-up rounding", () => {
    const input = { participants: Array.from({ length: 4 }, (_, index) => ({
      fullName: `Participant ${index + 1}`,
      email: `participant-${index + 1}@example.com`,
      phone: "+63 917 123 4567"
    })) };
    expect(quoteGroupRegistration(session, input, manila("2026-12-10T12:00:00"))).toMatchObject({
      rate: "early_bird",
      unitCentavos: 550_000,
      applicants: 5,
      subtotalCentavos: 2_750_000,
      discountCentavos: 137_500,
      totalCentavos: 2_612_500
    });
  });
});
