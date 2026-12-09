import { corporateInquiryStatus } from "@/db/schema/crm";
import { IntakeError, IntakeErrorCode } from "./errors";

export type InquiryStatus = typeof corporateInquiryStatus.enumValues[number];

export const inquiryTransitions: Record<InquiryStatus, readonly InquiryStatus[]> = {
  INQUIRY: ["TENTATIVE", "LOST", "SPAM"],
  TENTATIVE: ["DEFINITE", "LOST"],
  DEFINITE: [],
  LOST: [],
  SPAM: []
};

export const legacyInquiryStatuses = ["NEW", "CONTACTED", "PROPOSAL_SENT", "WON"] as const;
export type LegacyInquiryStatus = typeof legacyInquiryStatuses[number];
export type HistoricalInquiryStatus = InquiryStatus | LegacyInquiryStatus;

export function assertInquiryTransition(from: InquiryStatus, to: InquiryStatus) {
  if (!inquiryTransitions[from].includes(to)) throw new IntakeError(409, IntakeErrorCode.InvalidInquiryTransition);
}
