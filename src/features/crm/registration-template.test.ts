import { expect, it } from "vitest";
import { groupRegistrationAcknowledgmentMessage, groupRegistrationPaymentMessage, registrationAcknowledgmentMessage, registrationPaymentMessage, registrationMessageHasPlaceholders, PAYMENT_PROOF_INSTRUCTION } from "./registration-template";
const config = { EMAIL_FROM: "Team <team@company.test>", EMAIL_REPLY_TO: "registrations@company.test",
  REGISTRATION_PAYMENT_ACCOUNT_ID: "synthetic", REGISTRATION_EMAIL_ENABLED: false, RESEND_API_KEY: "" };
const workshopRow = { title: "Sales & Leadership", primerVideoUrl: "https://video.company.test/primer", primerBlurb: "Before the workshop" };
const make = (date = "2027-01-12", endDate = "2027-01-13") => registrationPaymentMessage(config,
  { fullName: '<script>alert("x")</script>', email: "registrant@company.test", reference: "AD-PSW-0042", priceCentavos: 650050 },
  workshopRow,
  { date, endDate, startTime: "09:00:00", endTime: "17:00:00", venueName: "Training Room", city: "Cebu" },
  [{ account: { providerName: "Bank", accountName: "Team", accountNumber: "123456" }, qrUrl: "https://media.company.test/qr.png",
  attachment: { filename: "payment-qr.png", content: "saved-base64", contentType: "image/png" } }]);
it("includes the saved amount, reference, schedule, destination, QR and primer with proof-by-reply", async () => {
  const payload = await make();
  expect(payload.subject).toBe("[AD-PSW-0042] Payment information for Sales & Leadership");
  expect(payload.replyTo).toBe("registrations@company.test");
  for (const value of ["₱6,500.5", "AD-PSW-0042", "09:00 to 17:00", "Asia/Manila", "123456", "https://video.company.test/primer", "Reply to this email"])
    expect(payload.text).toContain(value);
  expect(payload.attachments?.[0].content).toBe("saved-base64");
  expect(payload.text).not.toMatch(/expir|waiting list/i);
  expect(registrationMessageHasPlaceholders(payload)).toBe(false);
});
it("links the primer video without the stored primer blurb", async () => {
  const payload = await make();
  expect(payload.html).toContain("Watch the workshop primer");
  expect(payload.text).not.toContain(workshopRow.primerBlurb);
  expect(payload.html).not.toContain(workshopRow.primerBlurb);
});
it("escapes customer content in HTML and identifies local placeholders", async () => {
  const payload = await make();
  expect(payload.html).not.toContain("<script>");
  expect(payload.html).toContain("&lt;script&gt;");
  expect(registrationMessageHasPlaceholders({ ...payload, replyTo: "registrations@example.invalid" })).toBe(true);
  expect(registrationMessageHasPlaceholders({ ...payload, text: "[PAYMENT_ACCOUNT]" })).toBe(true);
});

it("acknowledges the verified amount with reference and schedule, escapes HTML and removes subject newlines", async () => {
  const payload = await registrationAcknowledgmentMessage(config,
    { fullName: '<script>customer</script>', email: "customer@company.test", reference: "AD-PSW-0042", paidAmountCentavos: 123450 },
    { title: "Sales\r\n& Leadership" },
    { date: "2027-01-12", endDate: "2027-01-13", startTime: "09:00:00", endTime: "17:00:00", venueName: "Training Room", city: "Cebu" });
  expect(payload.to).toEqual(["customer@company.test"]);
  expect(payload.replyTo).toBe(config.EMAIL_REPLY_TO);
  expect(payload.subject).not.toMatch(/[\r\n]/);
  for (const text of ["AD-PSW-0042", "₱1,234.5", "now Paid", "January", "09:00 to 17:00", "Asia/Manila", "Training Room, Cebu"])
    expect(payload.text).toContain(text);
  expect(payload.html).toContain("&lt;script&gt;customer&lt;/script&gt;");
  expect(payload.html).not.toContain("<script>");
  expect(payload.attachments).toBeUndefined();
  expect(payload.text).not.toMatch(/pay to|payment proof|48.hour|expir|waiting list/i);
  for (const content of [payload.text, payload.html])
    expect(content).toContain("Please note that all payments are non-refundable.");
  expect(registrationMessageHasPlaceholders(payload)).toBe(false);
});

it.each([
  ["2026-11-28", "2026-11-28", "November 28, 2026"],
  ["2026-11-28", "2026-11-30", "November 28 – 30, 2026"],
  ["2026-11-30", "2026-12-02", "November 30 – December 2, 2026"],
  ["2026-12-31", "2027-01-02", "December 31, 2026 – January 2, 2027"]
])("formats %s through %s in both email formats", async (date, endDate, expected) => {
  const payment = await make(date, endDate);
  const acknowledgment = await registrationAcknowledgmentMessage(config,
    { fullName: "Maria Santos", email: "customer@company.test", reference: "AD-PSW-0042", paidAmountCentavos: 650050 },
    { title: "Sales & Leadership" },
    { date, endDate, startTime: "09:00:00", endTime: "17:00:00", venueName: "Training Room", city: "Cebu" });
  for (const message of [payment, acknowledgment]) {
    expect(message.text?.replace(/\s+/g, " ")).toContain(`Dates: ${expected}`);
    expect(message.html.replace(/\s+/g, " ")).toContain(expected);
    expect(message.text).not.toContain(date);
    expect(message.html).not.toContain(date);
  }
});

it("renders the website theme with actionable payment details and the unchanged attachment", async () => {
  const message = await make();
  for (const value of ["#980f09", "ADRIAN DING", "Your seat is reserved. Payment is pending.", "AD-PSW-0042", "123456", "₱6,500.5"])
    expect(message.html).toContain(value);
  for (const content of [message.html, message.text]) {
    expect(content).toContain("Your workshop registration is saved and your seat is reserved.");
    expect(content).toContain("Payment is still pending.");
    expect(content).toContain("Please note that all payments are non-refundable.");
    expect(content).toContain("Please complete payment within 48 hours of registering.");
    expect(content).toContain("our staff will cancel your registration and release your seat.");
    expect(content).not.toMatch(/reminder|automatically|24 hours/i);
    expect(content).not.toContain("payment to reserve your seat");
  }
  expect(message.html).toContain('src="https://media.company.test/qr.png"');
  expect(message.html).toContain('href="https://video.company.test/primer"');
  expect(message.html).toContain("Reply to this email");
  expect(message.html).not.toContain("PORTAL / CRM");
  expect(message.attachments).toEqual([{ filename: "payment-qr-1.png", content: "saved-base64", contentType: "image/png" }]);
});

it.each([1, 2, 3])("snapshots %i destinations with matching, uniquely named QR attachments and bold proof instructions", async count => {
  const destinations = Array.from({ length: count }, (_, index) => ({
    account: { providerName: `Bank ${index + 1}`, accountName: `Team ${index + 1}`, accountNumber: `000${index + 1}` },
    qrUrl: `https://media.company.test/qr-${index + 1}.png`,
    attachment: { filename: "payment-qr.png", content: `qr-bytes-${index + 1}`, contentType: "image/png" }
  }));
  const payload = await registrationPaymentMessage(config,
    { fullName: "Test", email: "customer@company.test", reference: "AD-TEST-0001", priceCentavos: 10000 },
    { title: "Test workshop", primerVideoUrl: "https://video.company.test/primer" },
    { date: "2027-01-12", endDate: "2027-01-12", startTime: "09:00", endTime: "17:00", venueName: "Office", city: "Cebu" }, destinations);
  expect(payload.attachments).toEqual(destinations.map((destination, index) => ({ ...destination.attachment, filename: `payment-qr-${index + 1}.png` })));
  expect(payload.html).toContain(`<strong>${PAYMENT_PROOF_INSTRUCTION}</strong>`);
  expect(payload.text).toContain(PAYMENT_PROOF_INSTRUCTION);
  expect(payload.html.indexOf("Bank 1")).toBeLessThan(count > 1 ? payload.html.indexOf("Bank 2") : Infinity);
  for (const [index, destination] of destinations.entries()) {
    for (const content of [payload.html, payload.text]) {
      expect(content).toContain(destination.account.providerName);
      expect(content).toContain(destination.account.accountNumber);
      expect(content).toContain(destination.qrUrl);
      expect(content).toContain(index === 0 ? "Primary payment account" : `Alternative payment account ${index}`);
    }
  }
});

it("names the early bird rate on the amount to pay", async () => {
  const payload = await registrationPaymentMessage(config,
    { fullName: "Customer", email: "customer@company.test", reference: "AD-PSW-0043", priceCentavos: 550000, priceRate: "early_bird" },
    workshopRow,
    { date: "2027-01-12", endDate: "2027-01-12", startTime: "09:00:00", endTime: "17:00:00", venueName: "Training Room", city: "Cebu" },
    [{ account: { providerName: "Bank", accountName: "Team", accountNumber: "123456" }, qrUrl: "https://media.company.test/qr.png",
      attachment: { filename: "payment-qr.png", content: "saved-base64", contentType: "image/png" } }]);
  expect(payload.text).toContain("Amount to pay (early bird rate): ₱5,500");
  expect(payload.html).toContain("Early Bird rate");
});

it("keeps the plain amount label for the regular rate", async () => {
  const payload = await make();
  expect(payload.text).toContain("Amount to pay: ₱6,500.5");
  expect(payload.text).not.toContain("early bird");
});

it.each([[3, 0], [5, 5], [9, 5], [10, 10], [15, 10]])("renders %i saved participants and the %i percent quote without adding recipients", async (count, discountPercent) => {
  const participants = Array.from({ length: count }, (_, position) => ({ position, fullName: position === 0 ? "Point Person" : `<Participant ${position}>`,
    email: `person-${position}@company.test`, phone: `+6391700000${String(position).padStart(2, "0")}`, role: position === 0 ? "point_person" as const : "participant" as const }));
  const session = { date: "2027-01-12", endDate: "2027-01-12", startTime: "09:00", endTime: "17:00", venueName: "Room", city: "Cebu" };
  const booking = { reference: "AD-TEST-0042", participantCount: count, priceRate: "early_bird" as const, unitPriceCentavos: 550000,
    grossPriceCentavos: 550000 * count, discountPercent, totalPriceCentavos: 550000 * count * (100 - discountPercent) / 100 };
  const point = { fullName: "Point Person", email: participants[0].email };
  const payment = await groupRegistrationPaymentMessage(config, booking, point, participants, workshopRow, session,
    [{ account: { providerName: "Bank", accountName: "Team", accountNumber: "123456" }, qrUrl: "https://media.company.test/qr.png", attachment: { filename: "qr.png", content: "saved", contentType: "image/png" } }]);
  const acknowledgment = await groupRegistrationAcknowledgmentMessage(config, { ...booking, paidAmountCentavos: booking.totalPriceCentavos + 100 }, point, participants, workshopRow, session);
  for (const message of [payment, acknowledgment]) {
    expect(message.to).toEqual([point.email]);
    expect(message.html).toContain('aria-label="Group participants"');
    expect(message.html.indexOf("Venue")).toBeLessThan(message.html.indexOf('aria-label="Group participants"'));
    expect(message.html.indexOf('aria-label="Group participants"')).toBeLessThan(message.html.indexOf("Booking total"));
    expect(message.html).not.toContain("<Participant");
    expect(message.html.match(/>Point person</g)).toHaveLength(1);
    for (const participant of participants) for (const content of [message.text!, message.html]) {
      expect(content).toContain(participant.email); expect(content).toContain(participant.phone);
    }
    expect(message.html.includes("<del")).toBe(discountPercent > 0);
    expect(message.text).toContain(`Early Bird rate: ₱5,500 × ${count} people`);
    expect(message.text).toContain("*non-refundable");
    expect(message.html).toContain("*non-refundable");
    expect(message.html).not.toContain("overflow-y");
  }
  expect(acknowledgment.text).toContain("Amount verified:");
  expect(acknowledgment.text).toContain("Booking total:");
  const regular = await groupRegistrationAcknowledgmentMessage(config, { ...booking, priceRate: "regular", unitPriceCentavos: 650000, grossPriceCentavos: 650000 * count,
    totalPriceCentavos: 650000 * count * (100 - discountPercent) / 100, paidAmountCentavos: 12345 }, point, participants, workshopRow, session);
  expect(regular.text).toContain(`Regular rate: ₱6,500 × ${count} people`);
  expect(regular.html).not.toContain("Early Bird rate");
});

it("includes individual contact and occupation beneath workshop details, with N/A for absent occupation", async () => {
  const person = { fullName: "Test Person", email: "person@company.test", phone: "+639171234567", occupation: null, reference: "AD-TEST-0042", priceCentavos: 550000, priceRate: "early_bird" as const, paidAmountCentavos: 550100 };
  const message = await registrationAcknowledgmentMessage(config, person, workshopRow, { date: "2027-01-12", endDate: "2027-01-12", startTime: "09:00", endTime: "17:00", venueName: "Room", city: "Cebu" });
  for (const content of [message.html, message.text!]) for (const value of ["Occupation / role", "N/A", person.phone, person.email, "*non-refundable"]) expect(content).toContain(value);
  expect(message.html.indexOf("Venue")).toBeLessThan(message.html.indexOf("Occupation / role"));
  expect(message.text).toContain("Booking total (Early Bird rate): ₱5,500");
  expect(message.text).toContain("Amount verified: ₱5,501");
});
