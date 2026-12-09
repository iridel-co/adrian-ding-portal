import { describe, expect, it } from "vitest";
import { corporateInquiryStatus } from "@/db/schema/crm";
import { assertInquiryTransition, type InquiryStatus } from "./lifecycle";
import { inquiryMilestoneSchema, inquiryTransitionSchema } from "./schemas";
import { inquiryDeadline } from "./deadline";

describe("Corporate inquiry lifecycle", () => {
  it("permits exactly the FSD transitions, without reopening terminal states", () => {
    const allowed = ["INQUIRY:TENTATIVE", "INQUIRY:LOST", "INQUIRY:SPAM",
      "TENTATIVE:DEFINITE", "TENTATIVE:LOST"];
    for (const from of corporateInquiryStatus.enumValues) {
      for (const to of corporateInquiryStatus.enumValues) {
        if (allowed.includes(`${from}:${to}`)) expect(() => assertInquiryTransition(from, to)).not.toThrow();
        else expect(() => assertInquiryTransition(from, to)).toThrow("invalid_inquiry_transition");
      }
    }
  });

  it("requires loss reason and keeps proposal details as a separate milestone", () => {
    const action = (status: InquiryStatus, extra = {}) => inquiryTransitionSchema.safeParse({ expectedStatus: "TENTATIVE", status, ...extra });
    expect(action("DEFINITE").success).toBe(true);
    expect(action("TENTATIVE").success).toBe(false);
    expect(action("DEFINITE", { estimatedValueCentavos: 0 }).success).toBe(false);
    expect(action("LOST").success).toBe(false);
    expect(action("LOST", { lostReason: "  " }).success).toBe(false);
    expect(action("LOST", { lostReason: "Budget unavailable" }).success).toBe(true);
    expect(action("DEFINITE", { lostReason: "Unexpected" }).success).toBe(false);
    expect(inquiryMilestoneSchema.safeParse({ expectedStatus: "INQUIRY", milestone: "first_reply" }).success).toBe(true);
    expect(inquiryMilestoneSchema.safeParse({ expectedStatus: "TENTATIVE", milestone: "proposal_sent", estimatedValueCentavos: 0 }).success).toBe(true);
    expect(inquiryMilestoneSchema.safeParse({ expectedStatus: "TENTATIVE", milestone: "first_reply", estimatedValueCentavos: 0 }).success).toBe(false);
  });

  it("counts Manila weekdays and preserves local time across weekends and UTC boundaries", () => {
    for (const [start, end] of [
      ["2026-10-12T10:00:00+08:00", "2026-10-14T10:00:00+08:00"],
      ["2026-10-16T10:00:00+08:00", "2026-10-20T10:00:00+08:00"],
      ["2026-10-17T10:00:00+08:00", "2026-10-20T10:00:00+08:00"],
      ["2026-10-18T00:30:00+08:00", "2026-10-20T00:30:00+08:00"],
      ["2026-12-31T23:45:00.123+08:00", "2027-01-04T23:45:00.123+08:00"]
    ]) {
      const input = new Date(start);
      expect(inquiryDeadline(input).toISOString()).toBe(new Date(end).toISOString());
      expect(input.toISOString()).toBe(new Date(start).toISOString());
    }
    expect(() => inquiryDeadline(new Date("invalid"))).toThrow("Invalid submission time");
  });
});
