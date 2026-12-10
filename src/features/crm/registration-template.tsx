import { Img, render } from "react-email";
import { EmailAmount, EmailButton, EmailDetails, EmailLayout, EmailParagraph } from "./email-layout";
import type { CrmEmailPayload } from "@/db/schema";
import type { PriceRate } from "@/features/sessions/pricing";
import { formatPesos } from "@/features/shared/money";

const emailDateFormat = new Intl.DateTimeFormat("en-US", {
  month: "long", day: "numeric", year: "numeric", timeZone: "UTC"
});

function formatSessionDates(date: string, endDate: string) {
  return emailDateFormat.formatRange(new Date(`${date}T00:00:00Z`), new Date(`${endDate}T00:00:00Z`));
}

export type RegistrationMailConfig = {
  EMAIL_FROM: string;
  EMAIL_REPLY_TO: string;
  REGISTRATION_PAYMENT_ACCOUNT_ID?: string;
  REGISTRATION_EMAIL_ENABLED: boolean;
  RESEND_API_KEY: string;
};

export function registrationMessageHasPlaceholders(payload: CrmEmailPayload) {
  return /example\.|\.invalid|\[(?:PAYMENT|PRIMER)[^\]]*\]/i.test(
    [payload.from, ...payload.to, payload.replyTo ?? "", payload.text ?? "", payload.html].join(" "));
}

export type PaymentDestination = {
  account: { providerName: string; accountName: string; accountNumber: string };
  qrUrl: string;
  attachment: NonNullable<CrmEmailPayload["attachments"]>[number];
};

const NO_REFUND_POLICY = "Please note that all payments are non-refundable.";

export const PAYMENT_PROOF_INSTRUCTION = "Reply to this email thread with your registration reference and a photo or screenshot of your payment proof.";
const amountToPayLabel = (rate: PriceRate | undefined) =>
  rate === "early_bird" ? "Amount to pay (early bird rate)" : "Amount to pay";
const destinationLabel = (index: number) => index === 0 ? "Primary payment account" : `Alternative payment account ${index}`;

export async function registrationPaymentMessage(
  config: RegistrationMailConfig,
  registrant: { fullName: string; email: string; reference: string; priceCentavos: number; priceRate?: PriceRate },
  course: { title: string; primerVideoUrl: string | null; primerBlurb: string },
  session: { date: string; endDate: string; startTime: string; endTime: string; venueName: string; city: string },
  destinations: PaymentDestination[]
): Promise<CrmEmailPayload> {
  if (destinations.length < 1 || destinations.length > 3) throw new Error("Payment emails require 1–3 destinations.");
  const attachments = destinations.map((destination, index) => ({ ...destination.attachment,
    filename: `payment-qr-${index + 1}.${destination.attachment.contentType === "image/jpeg" ? "jpg" : (destination.attachment.contentType ?? "image/png").split("/")[1]}` }));
  const instructions = destinations.map(({ account, qrUrl }, index) => `${destinationLabel(index)}
Pay to ${account.providerName}
Account name: ${account.accountName}
Account number: ${account.accountNumber}
Payment reference: ${registrant.reference}
Payment QR: ${qrUrl}
Attached QR: ${attachments[index].filename}`).join("\n\n");
  const text = `Hello ${registrant.fullName},

Your workshop registration is saved and your seat is reserved. Payment is still pending. Please follow the payment instructions below.

Please complete payment within 48 hours of registering. If payment is not received within that time, our staff will cancel your registration and release your seat.

Reference: ${registrant.reference}
Workshop: ${course.title}
Dates: ${formatSessionDates(session.date, session.endDate)}
Time: ${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)
Venue: ${session.venueName}, ${session.city}
${amountToPayLabel(registrant.priceRate)}: ${formatPesos(registrant.priceCentavos)}

${NO_REFUND_POLICY}

Choose one of these payment accounts:
${instructions}

${PAYMENT_PROOF_INSTRUCTION}
Our staff will check the payment and send an acknowledgment once it is marked Paid.

Workshop primer: ${course.primerVideoUrl}
${course.primerBlurb}`;
  return { from: config.EMAIL_FROM, to: [registrant.email], replyTo: config.EMAIL_REPLY_TO,
    subject: `[${registrant.reference}] Payment information for ${course.title.replace(/[\r\n]/g, " ")}`,
    text, html: await render(<RegistrationPaymentEmail registrant={registrant} course={course} session={session} destinations={destinations} />), attachments };
}

export async function registrationAcknowledgmentMessage(
  config: RegistrationMailConfig,
  registrant: { fullName: string; email: string; reference: string; paidAmountCentavos: number },
  course: { title: string },
  session: { date: string; endDate: string; startTime: string; endTime: string; venueName: string; city: string }
): Promise<CrmEmailPayload> {
  const text = `Hello ${registrant.fullName},

Our staff have verified your payment. Your workshop registration is now Paid and your seat is confirmed.
Reference: ${registrant.reference}
Amount verified: ${formatPesos(registrant.paidAmountCentavos)}
Workshop: ${course.title}
Dates: ${formatSessionDates(session.date, session.endDate)}
Time: ${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)
Venue: ${session.venueName}, ${session.city}

${NO_REFUND_POLICY}

For questions, reply to this email and include your registration reference.`;
  return { from: config.EMAIL_FROM, to: [registrant.email], replyTo: config.EMAIL_REPLY_TO,
    subject: `[${registrant.reference}] Payment acknowledged for ${course.title.replace(/[\r\n]/g, " ")}`,
    text, html: await render(<RegistrationAcknowledgmentEmail registrant={registrant} course={course} session={session} />) };
}

export type GroupRegistrationMailBooking = {
  reference: string;
  participantCount: number;
  priceRate?: PriceRate;
  totalPriceCentavos: number;
};

export type GroupRegistrationMailParticipant = {
  position: number;
  fullName: string;
  role: "point_person" | "participant";
};

function groupParticipantSummary(participants: GroupRegistrationMailParticipant[]) {
  return participants.map(participant => `${participant.position + 1}. ${participant.fullName}${participant.role === "point_person" ? " (point person)" : ""}`).join("\n");
}

function groupParticipantRows(participants: GroupRegistrationMailParticipant[]) {
  return participants.map(participant => [`${participant.position + 1}`, `${participant.fullName}${participant.role === "point_person" ? " (point person)" : ""}`] as [string, string]);
}

export async function groupRegistrationPaymentMessage(
  config: RegistrationMailConfig,
  booking: GroupRegistrationMailBooking,
  pointPerson: { fullName: string; email: string },
  participants: GroupRegistrationMailParticipant[],
  course: { title: string },
  session: { date: string; endDate: string; startTime: string; endTime: string; venueName: string; city: string },
  destinations: PaymentDestination[]
): Promise<CrmEmailPayload> {
  if (destinations.length < 1 || destinations.length > 3) throw new Error("Payment emails require 1–3 destinations.");
  const attachments = destinations.map((destination, index) => ({ ...destination.attachment,
    filename: `payment-qr-${index + 1}.${destination.attachment.contentType === "image/jpeg" ? "jpg" : (destination.attachment.contentType ?? "image/png").split("/")[1]}` }));
  const instructions = destinations.map(({ account, qrUrl }, index) => `${destinationLabel(index)}
Pay to ${account.providerName}
Account name: ${account.accountName}
Account number: ${account.accountNumber}
Payment reference: ${booking.reference}
Payment QR: ${qrUrl}
Attached QR: ${attachments[index].filename}`).join("\n\n");
  const text = `Hello ${pointPerson.fullName},

Your group workshop booking is saved and ${booking.participantCount} seats are reserved. Payment is still pending. Please follow the payment instructions below.

Please complete payment within 48 hours of registering. If payment is not received within that time, our staff will follow up with the point person about the reserved seats.

Reference: ${booking.reference}
Workshop: ${course.title}
Dates: ${formatSessionDates(session.date, session.endDate)}
Time: ${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)
Venue: ${session.venueName}, ${session.city}
Participants (${booking.participantCount}):
${groupParticipantSummary(participants)}
${amountToPayLabel(booking.priceRate)}: ${formatPesos(booking.totalPriceCentavos)}

${NO_REFUND_POLICY}

Choose one of these payment accounts:
${instructions}

${PAYMENT_PROOF_INSTRUCTION}
Our staff will check the bulk payment and send an acknowledgment once the booking is marked Paid.`;
  return { from: config.EMAIL_FROM, to: [pointPerson.email], replyTo: config.EMAIL_REPLY_TO,
    subject: `[${booking.reference}] Group booking payment information for ${course.title.replace(/[\r\n]/g, " ")}`,
    text, html: await render(<GroupRegistrationPaymentEmail booking={booking} pointPerson={pointPerson} participants={participants} course={course} session={session} destinations={destinations} />), attachments };
}

export async function groupRegistrationAcknowledgmentMessage(
  config: RegistrationMailConfig,
  booking: GroupRegistrationMailBooking & { paidAmountCentavos: number },
  pointPerson: { fullName: string; email: string },
  participants: GroupRegistrationMailParticipant[],
  course: { title: string },
  session: { date: string; endDate: string; startTime: string; endTime: string; venueName: string; city: string }
): Promise<CrmEmailPayload> {
  const text = `Hello ${pointPerson.fullName},

Our staff have verified the bulk payment for your group booking. Your ${booking.participantCount} seats are confirmed and the booking is now Paid.
Reference: ${booking.reference}
Amount verified: ${formatPesos(booking.paidAmountCentavos)}
Workshop: ${course.title}
Dates: ${formatSessionDates(session.date, session.endDate)}
Time: ${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)
Venue: ${session.venueName}, ${session.city}
Participants (${booking.participantCount}):
${groupParticipantSummary(participants)}

${NO_REFUND_POLICY}

For questions, reply to this email and include your group booking reference.`;
  return { from: config.EMAIL_FROM, to: [pointPerson.email], replyTo: config.EMAIL_REPLY_TO,
    subject: `[${booking.reference}] Group booking payment acknowledged for ${course.title.replace(/[\r\n]/g, " ")}`,
    text, html: await render(<GroupRegistrationAcknowledgmentEmail booking={booking} pointPerson={pointPerson} participants={participants} course={course} session={session} />) };
}

export function GroupRegistrationPaymentEmail({ booking, pointPerson, participants, course, session, destinations }: {
  booking: GroupRegistrationMailBooking; pointPerson: { fullName: string; email: string };
  participants: GroupRegistrationMailParticipant[]; course: { title: string };
  session: Parameters<typeof groupRegistrationPaymentMessage>[5]; destinations: Pick<PaymentDestination, "account" | "qrUrl">[];
}) {
  return <EmailLayout preview={`Group booking payment information for ${course.title}`} label="GROUP WORKSHOP REGISTRATION" title="Your group seats are reserved. Payment is pending.">
      <EmailParagraph>Hello {pointPerson.fullName},</EmailParagraph>
      <EmailParagraph>Your group workshop booking is saved and {booking.participantCount} seats are reserved. Payment is still pending. Please follow the payment instructions below.</EmailParagraph>
      <EmailDetails rows={[["Reference", booking.reference], ["Workshop", course.title],
        ["Dates", formatSessionDates(session.date, session.endDate)], ["Time", `${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)`],
        ["Venue", `${session.venueName}, ${session.city}`], ...groupParticipantRows(participants)]} />
      <EmailAmount label={amountToPayLabel(booking.priceRate)} amount={formatPesos(booking.totalPriceCentavos)} />
      <EmailParagraph>{NO_REFUND_POLICY}</EmailParagraph>
      <EmailParagraph>Choose one of these payment accounts:</EmailParagraph>
      {destinations.map(({ account, qrUrl }, index) => <div key={index}>
        <EmailParagraph><strong>{destinationLabel(index)}</strong></EmailParagraph>
        <EmailDetails rows={[["Pay to", account.providerName], ["Account name", account.accountName],
          ["Account number", account.accountNumber], ["Payment reference", booking.reference]]} />
        <Img src={qrUrl} alt={`${destinationLabel(index)} — ${account.providerName} QR code`} width="512" style={{ display: "block", margin: "0 auto 18px", width: "100%", maxWidth: "360px", height: "auto" }} />
      </div>)}
      <EmailParagraph>The payment QR images are also attached.</EmailParagraph>
      <EmailParagraph><strong>{PAYMENT_PROOF_INSTRUCTION}</strong></EmailParagraph>
      <EmailParagraph>Our staff will check the bulk payment and send an acknowledgment once the booking is marked Paid.</EmailParagraph>
    </EmailLayout>;
}

export function GroupRegistrationAcknowledgmentEmail({ booking, pointPerson, participants, course, session }: {
  booking: GroupRegistrationMailBooking & { paidAmountCentavos: number }; pointPerson: { fullName: string; email: string };
  participants: GroupRegistrationMailParticipant[]; course: { title: string };
  session: Parameters<typeof groupRegistrationAcknowledgmentMessage>[5];
}) {
  return <EmailLayout preview={`Group booking payment acknowledged for ${course.title}`} label="PAYMENT ACKNOWLEDGMENT" title="Your group seats are confirmed.">
      <EmailParagraph>Hello {pointPerson.fullName},</EmailParagraph>
      <EmailParagraph>Our staff have verified the bulk payment for your group booking. Your {booking.participantCount} seats are confirmed and the booking is now Paid.</EmailParagraph>
      <EmailAmount label="Amount verified" amount={formatPesos(booking.paidAmountCentavos)} />
      <EmailDetails rows={[["Reference", booking.reference], ["Workshop", course.title],
        ["Dates", formatSessionDates(session.date, session.endDate)], ["Time", `${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)`],
        ["Venue", `${session.venueName}, ${session.city}`], ...groupParticipantRows(participants)]} />
      <EmailParagraph>{NO_REFUND_POLICY}</EmailParagraph>
      <EmailParagraph>For questions, reply to this email and include your group booking reference.</EmailParagraph>
    </EmailLayout>;
}

export function RegistrationPaymentEmail({ registrant, course, session, destinations }: {
  registrant: Parameters<typeof registrationPaymentMessage>[1]; course: Parameters<typeof registrationPaymentMessage>[2]; session: Parameters<typeof registrationPaymentMessage>[3]; destinations: Pick<PaymentDestination, "account" | "qrUrl">[];
}) {
  return <EmailLayout preview={`Payment information for ${course.title}`} label="WORKSHOP REGISTRATION" title="Your seat is reserved. Payment is pending.">
      <EmailParagraph>Hello {registrant.fullName},</EmailParagraph>
      <EmailParagraph>Your workshop registration is saved and your seat is reserved. Payment is still pending. Please follow the payment instructions below.</EmailParagraph>
      <EmailParagraph>Please complete payment within 48 hours of registering. If payment is not received within that time, our staff will cancel your registration and release your seat.</EmailParagraph>
      <EmailDetails rows={[["Reference", registrant.reference], ["Workshop", course.title],
        ["Dates", formatSessionDates(session.date, session.endDate)], ["Time", `${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)`],
        ["Venue", `${session.venueName}, ${session.city}`]]} />
      <EmailAmount label={amountToPayLabel(registrant.priceRate)} amount={formatPesos(registrant.priceCentavos)} />
      <EmailParagraph>{NO_REFUND_POLICY}</EmailParagraph>
      <EmailParagraph>Choose one of these payment accounts:</EmailParagraph>
      {destinations.map(({ account, qrUrl }, index) => <div key={index}>
        <EmailParagraph><strong>{destinationLabel(index)}</strong></EmailParagraph>
        <EmailDetails rows={[["Pay to", account.providerName], ["Account name", account.accountName],
          ["Account number", account.accountNumber], ["Payment reference", registrant.reference]]} />
        <Img src={qrUrl} alt={`${destinationLabel(index)} — ${account.providerName} QR code`} width="512" style={{ display: "block", margin: "0 auto 18px", width: "100%", maxWidth: "360px", height: "auto" }} />
      </div>)}
      <EmailParagraph>The payment QR images are also attached.</EmailParagraph>
      <EmailParagraph><strong>{PAYMENT_PROOF_INSTRUCTION}</strong></EmailParagraph>
      <EmailParagraph>Our staff will check the payment and send an acknowledgment once it is marked Paid.</EmailParagraph>
      <EmailButton href={course.primerVideoUrl!}>Watch the workshop primer</EmailButton>
      <EmailParagraph>{course.primerBlurb}</EmailParagraph>
    </EmailLayout>;
}

export function RegistrationAcknowledgmentEmail({ registrant, course, session }: {
  registrant: Parameters<typeof registrationAcknowledgmentMessage>[1]; course: Parameters<typeof registrationAcknowledgmentMessage>[2]; session: Parameters<typeof registrationAcknowledgmentMessage>[3];
}) {
  return <EmailLayout preview={`Payment acknowledged for ${course.title}`} label="PAYMENT ACKNOWLEDGMENT" title="Your seat is confirmed.">
      <EmailParagraph>Hello {registrant.fullName},</EmailParagraph>
      <EmailParagraph>Our staff have verified your payment. Your workshop registration is now Paid and your seat is confirmed.</EmailParagraph>
      <EmailAmount label="Amount verified" amount={formatPesos(registrant.paidAmountCentavos)} />
      <EmailDetails rows={[["Reference", registrant.reference], ["Workshop", course.title],
        ["Dates", formatSessionDates(session.date, session.endDate)], ["Time", `${session.startTime.slice(0, 5)} to ${session.endTime.slice(0, 5)} (Asia/Manila)`],
        ["Venue", `${session.venueName}, ${session.city}`]]} />
      <EmailParagraph>{NO_REFUND_POLICY}</EmailParagraph>
      <EmailParagraph>For questions, reply to this email and include your registration reference.</EmailParagraph>
    </EmailLayout>;
}
