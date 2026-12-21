import { describe, expect, it } from "vitest";
import { corporateMessageHasPlaceholders, corporateMessages, corporateOverdueMessage } from "./templates";
import { corporateInquirySchema, inquiryDurationLabels, inquiryDurations } from "./schemas";

const data = corporateInquirySchema.parse({ fullName: "Test <Lead>", email: "lead@example.invalid", phone: "+639171234567",
  consent: true, company: "Test & Company", role: "HR Manager", program: "Leadership", attendees: "16 to 30",
  targetDateFrom: "2027-01-12", targetDateTo: "2027-01-14", venue: "Our office", context: "<script>alert('x')</script>",
  alsoInterested: ["Communication"] });
const config = { EMAIL_FROM: "Team <team@example.invalid>", EMAIL_REPLY_TO: "sales@example.invalid",
  CORPORATE_INQUIRY_RECIPIENTS: ["primary@example.invalid", "secondary@example.invalid"],
  CORPORATE_PORTAL_URL: "https://portal.test", CORPORATE_TEAM_PHONE: "[TEAM_PHONE]", CORPORATE_CREDIBILITY_LINE: "[APPROVED_CREDIBILITY_LINE]" };

describe("Corporate E3 and N3 email content", async () => {
  it.each(inquiryDurations)("shows Training Duration %s in both customer and staff messages", async duration => {
    const messages = await corporateMessages({ ...data, programs: ["Leadership"], duration }, "duration-test", config);
    for (const message of [messages.acknowledgment!, messages.notification]) {
      expect(message.text).toContain(`Training Duration: ${inquiryDurationLabels[duration]}`);
      expect(message.html).toContain("Training Duration");
      expect(message.html).toContain(inquiryDurationLabels[duration]);
    }
  });
  it("does not invent a duration for legacy inquiries", async () => {
    const messages = await corporateMessages(data, "legacy", config);
    expect(messages.acknowledgment?.text).toContain("Training Duration: Not recorded");
    expect(messages.notification.text).toContain("Training Duration: Not recorded");
  });
  it("omits the acknowledgment without an email and includes revised training details for staff", async () => {
    const result = await corporateMessages({ ...data, fullName: null, email: null, phone: null,
      programs: ["Leadership", "Coaching"], duration: "pocket" }, "no-contact", config);
    expect(result.acknowledgment).toBeNull();
    for (const value of ["Programme: Leadership\n", "Also interested in: Coaching, Communication", "Pocket (2 hrs)", "Name: Not supplied", "Designation: HR Manager"]) {
      expect(result.notification.text).toContain(value);
    }
    expect(result.notification.html).not.toContain("null");
  });
  it("uses a generic greeting when email is supplied without a name", async () => {
    const { acknowledgment } = await corporateMessages({ ...data, fullName: null }, "unnamed", config);
    expect(acknowledgment?.text).toMatch(/^Hello,/);
    expect(acknowledgment?.html).not.toContain("Hello null");
  });
  it("blocks old placeholder snapshots but permits ordinary brackets in submitted text", async () => {
    expect(corporateMessageHasPlaceholders((await corporateMessages(data, "id", config)).notification)).toBe(true);
    const message = { from: "team@company.test", to: ["lead@company.test"], replyTo: "sales@company.test",
      subject: "Inquiry", text: "Context: training [team A]", html: "training [team A]" };
    expect(corporateMessageHasPlaceholders(message)).toBe(false);
    expect(corporateMessageHasPlaceholders({ ...message, text: "Call [TEAM_PHONE]" })).toBe(true);
  });
  it("acknowledges the programme, attendees, date range and venue with the response promise and placeholders", async () => {
    const { acknowledgment } = await corporateMessages(data, "inquiry-id", config);
    if (!acknowledgment) throw new Error("Expected acknowledgment for supplied email");
    for (const text of ["two business days", "Leadership", "16 to 30", "2027-01-12 to 2027-01-14",
      "Our office", "[TEAM_PHONE]", "[APPROVED_CREDIBILITY_LINE]"]) expect(acknowledgment.text).toContain(text);
    expect(acknowledgment.to).toEqual([data.email]);
    expect(acknowledgment.replyTo).toBe("sales@example.invalid");
    expect(acknowledgment.html).toContain("Test &lt;Lead&gt;");
  });
  it("notifies both staff recipients with all answers, a staff link and escaped HTML", async () => {
    const { notification } = await corporateMessages(data, "inquiry-id", config);
    expect(notification.to).toEqual(config.CORPORATE_INQUIRY_RECIPIENTS);
    for (const text of [data.fullName, data.email, data.phone, data.company, data.role, data.program,
      data.attendees, data.venue, data.context!, "Communication", "https://portal.test/inquiries/inquiry-id"])
      expect(notification.text).toContain(text);
    expect(notification.html).not.toContain("<script>");
    expect(notification.html).toContain("&lt;script&gt;");
  });
  it("preserves a rough date description instead of inventing a date", async () => {
    const { acknowledgment } = await corporateMessages({ ...data, targetDateFrom: null, targetDateTo: null,
      targetDateText: "Not fixed yet; next quarter" }, "id", config);
    if (!acknowledgment) throw new Error("Expected acknowledgment for supplied email");
    expect(acknowledgment.text).toContain("Not fixed yet; next quarter");
    expect(acknowledgment.text).not.toContain("2027-01-12");
  });
});

it("separates the primary programme from deduplicated additional interests in both inquiry emails", async () => {
  const messages = await corporateMessages({ ...data, programs: ["Leadership", "Coaching"],
    alsoInterested: ["Coaching", "Leadership", "Communication"] }, "multi", config);
  for (const message of [messages.acknowledgment!, messages.notification]) {
    expect(message.text).toContain("Programme: Leadership\n");
    expect(message.text).toContain("Also interested in: Coaching, Communication");
    expect(message.text?.match(/Also interested in:/g)).toHaveLength(1);
    expect(message.html).toMatch(/Programme<\/td><td[^>]*>Leadership<\/td>/);
    expect(message.html).toContain("Coaching, Communication");
    expect(message.html).toContain("<strong>Test &amp; Company</strong>");
    expect(message.html).toContain("Red Hat Display");
    expect(message.html).toContain('font-family:Georgia,');
  }
});

it("omits additional interests for a single programme and preserves legacy interests", async () => {
  const single = await corporateMessages({ ...data, programs: ["Leadership"], alsoInterested: [] }, "single", config);
  for (const message of [single.acknowledgment!, single.notification]) {
    expect(message.text).not.toContain("Also interested in");
    expect(message.html).not.toContain("Also interested in");
  }
  const legacy = await corporateMessages(data, "legacy", config);
  for (const message of [legacy.acknowledgment!, legacy.notification]) {
    expect(message.text).toContain("Programme: Leadership\n");
    expect(message.text).toContain("Also interested in: Communication");
  }
});

it("sends N4 only to both staff with an escaped inquiry summary and Manila deadline", async () => {
  const inquiry = { id: "inquiry-id", fullName: data.fullName, company: data.company, program: data.program,
    slaDueAt: new Date("2026-10-20T02:00:00Z") };
  const message = await corporateOverdueMessage(inquiry, config);
  expect(message.to).toEqual(config.CORPORATE_INQUIRY_RECIPIENTS);
  expect(message.to).not.toContain(data.email);
  expect(message.text).not.toContain("Manila time");
  expect(message.text).toContain("https://portal.test/inquiries/inquiry-id");
  expect(message.html).toContain("Test &lt;Lead&gt;");
  expect(message.subject).toContain("overdue");
});

it("uses the website theme for customers and the portal theme for internal mail", async () => {
  const { acknowledgment, notification } = await corporateMessages(data, "theme-inquiry", config);
  if (!acknowledgment) throw new Error("Expected acknowledgment for supplied email");
  expect(acknowledgment.html).toContain("#980f09");
  expect(acknowledgment.html).toContain("We received your inquiry.");
  expect(acknowledgment.html).not.toContain("PORTAL / CRM");
  expect(notification.html).toContain("PORTAL / CRM");
  expect(notification.html).toContain("#1a1715");
  expect(notification.html).toContain('href="https://portal.test/inquiries/theme-inquiry"');
  for (const value of [data.company.replace("&", "&amp;"), data.program, data.attendees, data.venue, "theme-inquiry"])
    expect(notification.html).toContain(value);
  const reminder = await corporateOverdueMessage({ id: "theme-inquiry", fullName: data.fullName,
    company: data.company, program: data.program, slaDueAt: new Date("2026-10-20T02:00:00Z") }, config);
  expect(reminder.html).toContain("PORTAL / CRM");
  expect(reminder.html).not.toContain("Manila time");
  expect(reminder.html).toContain("Review overdue inquiry");
});
