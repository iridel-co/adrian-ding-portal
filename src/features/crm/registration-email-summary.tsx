import { Hr, Section, Text } from "react-email";
import type { ReactNode } from "react";
import { formatPesos } from "@/features/shared/money";
import type { PriceRate } from "@/features/sessions/pricing";

export type RegistrantSummary = { fullName: string; email: string; phone?: string; occupation?: string | null };
export type ParticipantSummary = { position: number; fullName: string; email: string; phone: string; role: "point_person" | "participant" };
export type BookingQuoteSummary = {
  participantCount: number; priceRate?: PriceRate; unitPriceCentavos: number;
  grossPriceCentavos: number; discountPercent: number; totalPriceCentavos: number;
};
export const rateLabel = (rate?: PriceRate) => rate === "early_bird" ? "Early Bird rate" : "Regular rate";
export const registrantRows = (person: RegistrantSummary): [string, string][] => [
  ["Name", person.fullName], ["Occupation / role", person.occupation?.trim() || "N/A"],
  ["Mobile", person.phone || "Not recorded"], ["Email", person.email]
];
export const registrantText = (person: RegistrantSummary) => registrantRows(person).map(([key, value]) => `${key}: ${value}`).join("\n");
export const participantText = (participants: ParticipantSummary[]) => participants.map(person =>
  `${person.position + 1}. ${person.fullName}${person.role === "point_person" ? " (point person)" : ""} | ${person.email} | ${person.phone}`).join("\n");
export const quoteText = (quote: BookingQuoteSummary) => `${rateLabel(quote.priceRate)}: ${formatPesos(quote.unitPriceCentavos)} × ${quote.participantCount} people
Subtotal: ${formatPesos(quote.grossPriceCentavos)}${quote.discountPercent > 0 ? `\nGroup discount: ${quote.discountPercent}% off` : ""}
Booking total: ${formatPesos(quote.totalPriceCentavos)}
*non-refundable`;

export function SummaryDivider() {
  return <Hr style={{ borderColor: "#e8e5e2", margin: "24px 0" }} />;
}

export function IndividualSummary({ person }: { person: RegistrantSummary }) {
  const rows = registrantRows(person);
  return <>
    <SummaryDivider />
    <table role="presentation" width="100%" cellPadding="0" cellSpacing="0" style={{ tableLayout: "fixed", backgroundColor: "#faf9f8", border: "1px solid #e8e5e2", marginBottom: "24px" }}><tbody>
      {[[rows[0], rows[1]], [rows[2], rows[3]]].map((row, index) => <tr key={index}>
        {row.map(([label, value]) => <td key={label} width="50%" style={{ padding: "12px", verticalAlign: "top", overflowWrap: "anywhere", wordBreak: "break-word" }}>
          <Text style={{ color: "#746c65", fontSize: "12px", lineHeight: "18px", margin: "0 0 4px" }}>{label}</Text>
          <Text style={{ fontSize: "14px", lineHeight: "20px", margin: 0 }}>{value}</Text>
        </td>)}
      </tr>)}
    </tbody></table>
  </>;
}

export function WorkshopSummary({ title, dates, time, venue, reference, priceCentavos, priceRate, embedded = false }: {
  title: string; dates: string; time: string; venue: string; reference: string; priceCentavos?: number; priceRate?: PriceRate; embedded?: boolean;
}) {
  return <Section style={{ backgroundColor: "#faf9f8", border: embedded ? undefined : "1px solid #e8e5e2", borderRadius: "8px", padding: embedded ? "0" : "16px", margin: embedded ? "0" : "24px 0" }}>
    <table role="presentation" width="100%" cellPadding="0" cellSpacing="0" style={{ tableLayout: "fixed" }}><tbody><tr>
      <td style={{ verticalAlign: "top", overflowWrap: "anywhere" }}>
        <Text style={{ fontSize: "12px", color: "#746c65", lineHeight: "18px", margin: "0 0 4px" }}>Workshop</Text>
        <Text style={{ fontSize: "17px", fontWeight: 600, lineHeight: "24px", margin: 0 }}>{title}</Text>
      </td>
      {priceCentavos !== undefined && <td width="42%" style={{ textAlign: "right", verticalAlign: "top", paddingLeft: "12px" }}>
        <Text style={{ color: "#980f09", fontSize: "18px", lineHeight: "24px", fontWeight: 600, margin: 0 }}>{formatPesos(priceCentavos)}</Text>
        <Text style={{ fontSize: "11px", lineHeight: "16px", margin: 0 }}>{rateLabel(priceRate)}</Text>
        <Text style={{ color: "#980f09", fontSize: "11px", lineHeight: "16px", margin: 0 }}>*non-refundable</Text>
      </td>}
    </tr></tbody></table>
    <Text style={{ color: "#746c65", fontSize: "13px", lineHeight: "21px", margin: "12px 0 0", overflowWrap: "anywhere" }}>Dates: {dates}<br />Time: {time}<br />Venue: {venue}</Text>
    <Text style={{ color: "#746c65", fontSize: "12px", lineHeight: "18px", margin: "10px 0 0" }}>Reference: {reference}</Text>
  </Section>;
}

export function GroupSummary({ participants, quote, workshop }: { participants: ParticipantSummary[]; quote: BookingQuoteSummary; workshop?: ReactNode }) {
  return <>
    <Section style={{ backgroundColor: "#faf9f8", border: "1px solid #e8e5e2", borderRadius: "8px", padding: "16px", margin: "24px 0 12px" }}>
    {workshop}
    <Hr style={{ borderColor: "#e8e5e2", margin: "16px 0" }} />
    <Text style={{ fontSize: "14px", lineHeight: "20px", margin: "0 0 12px" }}>Registrant details</Text>
    <table aria-label="Group participants" width="100%" cellPadding="0" cellSpacing="0" style={{ tableLayout: "fixed", borderCollapse: "collapse", fontSize: "12px", lineHeight: "18px", backgroundColor: "#faf9f8" }}>
      <thead><tr>{["#", "Name", "Email", "Mobile"].map((label, index) => <th key={label} scope="col" style={{ textAlign: "left", padding: "10px 5px", width: ["7%", "29%", "36%", "28%"][index], backgroundColor: "#efedeb", fontWeight: 600 }}>{label}</th>)}</tr></thead>
      <tbody>{participants.map(person => <tr key={person.position}>
        {[String(person.position + 1), <>{person.fullName}{person.role === "point_person" && <span style={{ display: "inline-block", padding: "1px 5px", borderRadius: "10px", backgroundColor: "#f4e6e3", fontSize: "10px", color: "#980f09" }}>Point person</span>}</>, person.email, person.phone].map((value, index) =>
          <td key={index} style={{ padding: "10px 5px", borderBottom: "1px solid #e8e5e2", verticalAlign: "top", overflowWrap: "anywhere", wordBreak: "break-word" }}>{value}</td>)}
      </tr>)}</tbody>
    </table>
    </Section>
    <Section style={{ margin: "0 0 24px", padding: "12px 16px", backgroundColor: "#faf9f8", border: "1px solid #e8e5e2", borderRadius: "8px" }}>
      <table role="presentation" width="100%" cellPadding="0" cellSpacing="0" style={{ fontSize: "13px", lineHeight: "22px" }}><tbody>
        <tr><td style={{ paddingBottom: "8px" }}>{rateLabel(quote.priceRate)}</td><td style={{ textAlign: "right", paddingBottom: "8px" }}>{formatPesos(quote.unitPriceCentavos)} × {quote.participantCount} people</td></tr>
        <tr><td style={{ borderTop: "1px solid #e8e5e2", paddingTop: "8px", verticalAlign: "top" }}>Booking total {quote.discountPercent > 0 && <span style={{ backgroundColor: "#f4e6e3", color: "#980f09", borderRadius: "10px", padding: "2px 5px", fontSize: "11px", display: "inline-block" }}>{quote.discountPercent}% off</span>}</td>
        <td style={{ borderTop: "1px solid #e8e5e2", paddingTop: "8px", textAlign: "right", verticalAlign: "top" }}>
          {quote.discountPercent > 0 && <><del style={{ color: "#746c65", fontSize: "12px" }}>{formatPesos(quote.grossPriceCentavos)}</del>{" "}</>}
          <strong style={{ color: "#980f09", fontSize: "16px" }}>{formatPesos(quote.totalPriceCentavos)}</strong>
          <Text style={{ fontSize: "11px", lineHeight: "16px", color: "#746c65", margin: 0 }}>*non-refundable</Text>
        </td></tr>
      </tbody></table>
    </Section>
  </>;
}
