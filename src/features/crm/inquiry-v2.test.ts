import { describe, expect, it } from "vitest";
import { corporateInquirySchema, corporateInquiryV2Schema, corporateSubmissionValidator, inquiryContactEditSchema, inquiryContactSchema, registrationSchema } from "./schemas";

const training = { company: "Acme", role: "HR Manager", attendees: "20", targetDateText: "Next quarter", venue: "Office", consent: true };
const v2 = { ...training, schemaVersion: 2, programs: ["Leadership", "Coaching"], duration: "pocket" };
describe("Versioned corporate inquiry contract", () => {
  it("accepts contactless company inquiries and normalizes omitted or blank fields", () => {
    for (const contact of [{}, { fullName: "  ", email: " ", phone: " " }]) {
      expect(corporateInquiryV2Schema.parse({ ...v2, ...contact })).toMatchObject({ fullName: null, email: null, phone: null, programs: v2.programs, duration: "pocket" });
    }
    expect(corporateInquiryV2Schema.parse({ ...v2, email: " LEAD@ACME.TEST " }).email).toBe("lead@acme.test");
  });
  it.each([
    { programs: [] }, { programs: ["Leadership", "Leadership"] }, { programs: Array(21).fill("x") },
    { duration: undefined }, { duration: "3 hours" }, { email: "bad" }, { phone: "123" }, { fullName: "x" },
    { targetDateFrom: "2027-02-01", targetDateTo: "2027-01-01", targetDateText: "" }, { consent: false }, { program: "Legacy" }
  ])("rejects invalid revised answers: %j", change => {
    expect(corporateInquiryV2Schema.safeParse({ ...v2, ...change }).success).toBe(false);
  });
  it("keeps legacy normalized answers unchanged, without inserting v2 defaults", () => {
    const old = { ...training, fullName: " Lead Person ", email: " LEAD@ACME.TEST ", phone: "+639171234567", program: "Leadership" };
    const expected = corporateInquirySchema.parse(old);
    const { website: _website, turnstileToken: _token, ...actual } = corporateSubmissionValidator(true).parse({ ...old, website: "", turnstileToken: "fresh" });
    expect(actual).toEqual(expected);
    expect(actual).not.toHaveProperty("schemaVersion");
    expect(actual).not.toHaveProperty("duration");
    expect(actual).not.toHaveProperty("programs");
  });
  it("keeps registration contacts required and rejects empty contacts there", () => {
    expect(registrationSchema.safeParse({ workshopSessionId: "12345678-abcd-4000-8000-123456789abc", fullName: "", email: "", phone: "", consent: true, occupation: "Engineer", salaryRange: "Not disclosed" }).success).toBe(false);
  });
  it("requires contact name but allows either or neither contact route", () => {
    expect(inquiryContactSchema.parse({ name: " Another Person ", email: " PERSON@ACME.TEST " })).toEqual({ name: "Another Person", email: "person@acme.test", phone: null });
    expect(inquiryContactSchema.parse({ name: "Person" })).toEqual({ name: "Person", email: null, phone: null });
    expect(inquiryContactSchema.safeParse({ name: " " }).success).toBe(false);
    expect(inquiryContactSchema.safeParse({ name: "Person", inquiryId: "unknown" }).success).toBe(false);
  });
  it("requires the original contact snapshot on edits and normalizes cleared optional details", () => {
    const ids = { inquiryId: "12345678-abcd-4000-8000-123456789abc", contactId: "12345678-abcd-4000-8000-123456789abc" };
    expect(inquiryContactEditSchema.safeParse({ ...ids, name: "Person" }).success).toBe(false);
    const expected = { name: "Person", email: "old@company.test", phone: null };
    expect(inquiryContactEditSchema.parse({ ...ids, name: "Person", email: " ", phone: "", expected }))
      .toMatchObject({ name: "Person", email: null, phone: null, expected });
  });
});
