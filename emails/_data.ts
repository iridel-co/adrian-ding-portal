import type { CorporateMailConfig } from "../src/features/crm/templates";
import type { CorporateMailData } from "../src/features/crm/schemas";
import type { GroupRegistrationMailBooking, GroupRegistrationMailParticipant } from "../src/features/crm/registration-template";

export const config: CorporateMailConfig = {
  EMAIL_FROM: "Adrian Ding Team <team@example.invalid>", EMAIL_REPLY_TO: "sales@example.invalid",
  CORPORATE_INQUIRY_RECIPIENTS: ["team@example.invalid"], CORPORATE_PORTAL_URL: "http://localhost:3000",
  CORPORATE_TEAM_PHONE: "0998 886 2633", CORPORATE_CREDIBILITY_LINE: "Practical training for your team."
};
export const id = "c59a2c85-5e3b-4567-b160-fd7155d8ec28";
export const data: CorporateMailData = {
  fullName: "Ana Reyes", email: "ana@example.invalid", phone: "+639000000000", consent: true,
  company: "Sample Company", role: "HR Manager", program: "Leadership and communication", attendees: "25",
  targetDateFrom: "2026-11-23", targetDateTo: "2026-11-24", targetDateText: null, venue: "Company office, Makati",
  context: "We would like practical communication training for our team leads.", alsoInterested: ["Public speaking"],
  programs: ["Leadership", "Communication"], duration: "pocket"
};
export const inquiry = { id, fullName: data.fullName, company: data.company, program: data.program,
  slaDueAt: new Date("2026-11-04T09:00:00+08:00") };
export const registrant = { fullName: "Maria Santos", email: "maria@example.invalid", reference: "AD-PSW-0042",
  phone: "+639170000042", occupation: "HR Manager", priceRate: "regular" as const,
  priceCentavos: 650000, paidAmountCentavos: 650000 };
export const course = { title: "Public Speaking Workshop", primerVideoUrl: "https://example.invalid/workshop-primer" };
export const session = { date: "2026-11-15", endDate: "2026-11-15", startTime: "09:00", endTime: "17:00",
  venueName: "Sample Training Room", city: "Makati" };
export const account = { providerName: "Sample Bank", accountName: "SAMPLE ACCOUNT (PREVIEW ONLY)", accountNumber: "TEST-ONLY" };

export const previewDestinations = [{ account, qrUrl: "/static/payment-qr.svg" }];
export const pointPerson = { fullName: "Alex Reyes", email: "alex@example.invalid" };
export function groupPreview(count: number, rate: "regular" | "early_bird") {
  const unitPriceCentavos = rate === "early_bird" ? 550000 : 650000;
  const grossPriceCentavos = unitPriceCentavos * count;
  const discountPercent = count >= 10 ? 10 : count >= 5 ? 5 : 0;
  const totalPriceCentavos = grossPriceCentavos * (100 - discountPercent) / 100;
  const booking: GroupRegistrationMailBooking & { paidAmountCentavos: number } = {
    reference: "AD-PSW-0043", participantCount: count, priceRate: rate, unitPriceCentavos,
    grossPriceCentavos, discountPercent, totalPriceCentavos, paidAmountCentavos: totalPriceCentavos
  };
  const participants: GroupRegistrationMailParticipant[] = Array.from({ length: count }, (_, position) => ({
    position, fullName: position === 0 ? pointPerson.fullName : position === 1 ? "Participant With A Very Long Name For Mobile Preview" : `Sample Participant ${position + 1}`,
    email: position === 0 ? pointPerson.email : position === 1 ? "long-participant-email-for-wrapping@example.invalid" : `participant-${position + 1}@example.invalid`,
    phone: `+6391800000${String(position).padStart(2, "0")}`, role: position === 0 ? "point_person" : "participant"
  }));
  return { booking, participants, pointPerson, course, session };
}
