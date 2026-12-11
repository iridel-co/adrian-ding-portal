import { CrmEmailState } from "@/db/schema/crm-email-state";
import { corporateInquiryStatus } from "@/db/schema/crm";
import { AccessErrorCode } from "@/lib/access-errors";
import { commonErrorMessages, fallbackErrorMessage } from "./error-presentation";
import { CrmErrorCode, IntakeErrorCode } from "./errors";
import type { HistoricalInquiryStatus, InquiryStatus } from "./lifecycle";

export const inquiryStatusLabels: Record<HistoricalInquiryStatus, string> = {
  INQUIRY: "Inquiry", TENTATIVE: "Tentative", DEFINITE: "Definite", LOST: "Lost", SPAM: "Spam",
  NEW: "New", CONTACTED: "Contacted", PROPOSAL_SENT: "Proposal sent", WON: "Won"
};
/* Badge colors: amber still needs a first reply, blue is in progress, green is won, gray is closed. */
export const inquiryStatusVariants: Record<HistoricalInquiryStatus, "warning" | "info" | "success" | "neutral"> = {
  INQUIRY: "warning", TENTATIVE: "info", DEFINITE: "success", LOST: "neutral", SPAM: "neutral",
  NEW: "warning", CONTACTED: "info", PROPOSAL_SENT: "info", WON: "success"
};
export const inquiryActionLabels: Partial<Record<HistoricalInquiryStatus, string>> = {
  TENTATIVE: "Mark tentative", DEFINITE: "Mark definite", LOST: "Mark lost", SPAM: "Mark spam",
  CONTACTED: "Record first reply", PROPOSAL_SENT: "Record sent proposal", WON: "Mark won"
};
export const inquiryStatusOptions = [
  { value: "all" as const, label: "All" }, { value: "non-spam" as const, label: "Non-spam" },
  ...corporateInquiryStatus.enumValues.map(status => ({ value: status, label: inquiryStatusLabels[status] }))
];

export function isInquiryOverdue(inquiry: { status: InquiryStatus; slaDueAt: Date | string; contactedAt?: Date | string | null; hasContactRoute?: boolean }, now = Date.now()) {
  return inquiry.status === "INQUIRY" && inquiry.contactedAt == null && inquiry.hasContactRoute !== false && new Date(inquiry.slaDueAt).getTime() < now;
}

export function canRetryEmail(job: { state: string; leaseExpiresAt: Date | string | null }, now = Date.now()) {
  return job.state === CrmEmailState.Pending || job.state === CrmEmailState.Failed
    || (job.state === CrmEmailState.Sending && (!job.leaseExpiresAt || new Date(job.leaseExpiresAt).getTime() <= now));
}

export function formatCrmTime(value: Date | string | null) {
  return value ? new Date(value).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" }) : "Not recorded";
}

export const emailStateLabels: Record<string, string> = {
  [CrmEmailState.Pending]: "Awaiting attempt", [CrmEmailState.Sending]: "Sending", [CrmEmailState.Failed]: "Attempt failed", [CrmEmailState.Sent]: "Accepted by email provider",
  [CrmEmailState.Skipped]: "Skipped", [CrmEmailState.NeedsReconciliation]: "Needs manual reconciliation"
};

const messages: Record<string, string> = {
  ...commonErrorMessages,
  [AccessErrorCode.StaffAccessRequired]: "Your account does not have inquiry access. Contact your portal administrator.",
  [AccessErrorCode.AdminAccessRequired]: "This action is available only to portal administrators.",
  [AccessErrorCode.AccessUnavailable]: "Unable to check inquiry access. Try again.",
  [CrmErrorCode.Unavailable]: "Unable to load or save this inquiry. Try again.",
  [IntakeErrorCode.InquiryNotFound]: "This inquiry could not be found.",
  [IntakeErrorCode.InquiryContactNotFound]: "This contact could not be found on this inquiry. Refresh and try again.",
  [IntakeErrorCode.InquiryContactChanged]: "Another staff member edited this contact. Your input has been kept. Close and reopen the editor to review the latest details.",
  [IntakeErrorCode.InquiryStatusChanged]: "Another staff member changed this inquiry. Review the latest status before trying again. Your input has been kept.",
  [IntakeErrorCode.InvalidInquiryTransition]: "This action is no longer available. Refresh and review the inquiry.",
  [IntakeErrorCode.EmailUnavailable]: "Email sending is disabled or the saved message contains placeholders. Contact your portal administrator.",
  [IntakeErrorCode.EmailNotRetryable]: "This email cannot be retried right now. Refresh to check its latest state.",
  [IntakeErrorCode.EmailJobNotFound]: "This email could not be found for the inquiry."
};
export function inquiryErrorMessage(error: unknown) {
  return error instanceof Error && messages[error.message] ? messages[error.message] : fallbackErrorMessage;
}
export function isCrmAccessError(error: unknown) {
  return error instanceof Error && [AccessErrorCode.Unauthorized, AccessErrorCode.StaffAccessRequired, AccessErrorCode.AdminAccessRequired].some(code => code === error.message);
}
