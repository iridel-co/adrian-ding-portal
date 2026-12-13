import { Hr, Section, Text } from "react-email";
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

export function WorkshopSummary({ title, dates, time, venue, reference, priceCentavos, priceRate }: {
  title: string; dates: string; time: string; venue: string; reference: string; priceCentavos?: number; priceRate?: PriceRate;
}) {
  return <Section style={{ backgroundColor: "#faf9f8", border: "1px solid #e8e5e2", padding: "16px", margin: "24px 0" }}>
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

function NonRefundable() {
  return <Text style={{ color: "#980f09", fontSize: "12px", lineHeight: "18px", margin: "-16px 0 24px", textAlign: "right" }}>*non-refundable</Text>;
}

export function GroupSummary({ participants, quote }: { participants: ParticipantSummary[]; quote: BookingQuoteSummary }) {
  return <>
    <SummaryDivider />
    <table aria-label="Group participants" width="100%" cellPadding="0" cellSpacing="0" style={{ tableLayout: "fixed", borderCollapse: "collapse", fontSize: "12px", lineHeight: "18px", backgroundColor: "#faf9f8" }}>
      <thead><tr>{["#", "Name", "Email", "Mobile"].map((label, index) => <th key={label} scope="col" style={{ textAlign: "left", padding: "10px 5px", width: ["7%", "29%", "36%", "28%"][index], backgroundColor: "#efedeb", fontWeight: 600 }}>{label}</th>)}</tr></thead>
      <tbody>{participants.map(person => <tr key={person.position}>
        {[String(person.position + 1), <>{person.fullName}{person.role === "point_person" && <span style={{ display: "block", fontSize: "10px", color: "#980f09" }}>Point person</span>}</>, person.email, person.phone].map((value, index) =>
          <td key={index} style={{ padding: "10px 5px", borderBottom: "1px solid #e8e5e2", verticalAlign: "top", overflowWrap: "anywhere", wordBreak: "break-word" }}>{value}</td>)}
      </tr>)}</tbody>
    </table>
    <Section style={{ margin: "24px 0", padding: "16px", backgroundColor: "#faf7f6" }}>
      <Text style={{ fontSize: "13px", lineHeight: "22px", margin: "0 0 10px" }}>{rateLabel(quote.priceRate)}: {formatPesos(quote.unitPriceCentavos)} × {quote.participantCount} people</Text>
      <Text style={{ fontSize: "14px", lineHeight: "24px", margin: 0 }}>
        Booking total {quote.discountPercent > 0 && <><span style={{ color: "#980f09" }}>({quote.discountPercent}% off)</span>{" "}<del style={{ color: "#746c65" }}>{formatPesos(quote.grossPriceCentavos)}</del>{" "}</>}
        <strong style={{ color: "#980f09" }}>{formatPesos(quote.totalPriceCentavos)}</strong>
      </Text>
    </Section>
    <NonRefundable />
  </>;
}
