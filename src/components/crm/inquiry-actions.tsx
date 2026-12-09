import { IntakeErrorCode } from "@/features/crm/errors";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, CircleX, FileText, MailCheck, Trophy, type LucideIcon } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";
import { MoneyField } from "@/components/cms/money-field";
import { ACTION_TONES, type ActionTone } from "@/components/quick-action";
import { RowAction } from "@/components/table/row-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { $changeInquiry, $recordInquiryMilestone } from "@/features/crm/functions";
import { inquiryTransitions, type InquiryStatus } from "@/features/crm/lifecycle";
import { inquiryActionLabels, inquiryErrorMessage, inquiryStatusLabels, isCrmAccessError } from "@/features/crm/presentation";
import { inquiryQueryKey } from "@/features/crm/queries";
import { inquiryMilestoneSchema, inquiryTransitionSchema } from "@/features/crm/schemas";

type ActionStatus = Exclude<InquiryStatus, "INQUIRY">;
type Milestone = "first_reply" | "proposal_sent";
type Action = ActionStatus | Milestone;
export const ACTION_ICONS: Record<ActionStatus, LucideIcon> = { TENTATIVE: FileText, DEFINITE: Trophy, LOST: CircleX, SPAM: Ban };
export const ACTION_TONE: Record<ActionStatus, ActionTone> = { TENTATIVE: "info", DEFINITE: "success", LOST: "warning", SPAM: "destructive" };
const MILESTONE_ICONS: Record<Milestone, LucideIcon> = { first_reply: MailCheck, proposal_sent: FileText };
const MILESTONE_LABELS: Record<Milestone, string> = { first_reply: "Record first reply", proposal_sent: "Record sent proposal" };
const MILESTONE_TONES: Record<Milestone, ActionTone> = { first_reply: "info", proposal_sent: "info" };
const isClosingAction = (status: InquiryStatus) => status === "LOST" || status === "SPAM";
export type InquiryDraft = {
  selected: Action | null; expectedStatus: InquiryStatus; value: number | null; reason: string; validation: string;
};
/* compact shows every action as a small icon button, for a table row. */
export function InquiryActions({ inquiry, draft, setDraft, compact = false }: {
  inquiry: { id: string; status: InquiryStatus; contactedAt?: Date | string | null; proposalSentAt?: Date | string | null };
  draft: InquiryDraft; setDraft: Dispatch<SetStateAction<InquiryDraft>>; compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const { selected, expectedStatus, value, reason, validation } = draft;
  const updateDraft = (patch: Partial<InquiryDraft>) => setDraft(current => ({ ...current, ...patch }));
  const change = useMutation({
    mutationFn: (data: Parameters<typeof $changeInquiry>[0]["data"]) => $changeInquiry({ data }),
    onSuccess: async () => { updateDraft({ selected: null }); toast.success("Inquiry status updated."); await queryClient.invalidateQueries({ queryKey: inquiryQueryKey }); },
    onError: async error => {
      if (error.message === IntakeErrorCode.InquiryStatusChanged || error.message === IntakeErrorCode.InvalidInquiryTransition || isCrmAccessError(error)) {
        await queryClient.invalidateQueries({ queryKey: inquiryQueryKey });
      }
    }
  });
  const allowed = inquiryTransitions[inquiry.status];
  const stale = expectedStatus !== inquiry.status;
  const actionAvailable = selected
    ? selected === "first_reply" ? inquiry.contactedAt == null
      : selected === "proposal_sent" ? inquiry.proposalSentAt == null && inquiry.status !== "DEFINITE" && inquiry.status !== "LOST" && inquiry.status !== "SPAM"
      : allowed.includes(selected)
    : false;
  /* The next step forward is the brand-red call to action; closing it as lost or spam stays quiet. */
  const nextStep = allowed.find(status => !isClosingAction(status));
  const choose = (action: Action) => {
    updateDraft({ selected: action, expectedStatus: inquiry.status, value: null, reason: "", validation: "" }); change.reset();
  };
  return <div role="group" aria-label="Record progress" className={compact ? "flex items-center gap-0.5" : "flex min-w-0 flex-wrap items-center gap-2"}>
    {[...(!inquiry.contactedAt ? ["first_reply" as const] : []),
      ...(!inquiry.proposalSentAt && !["DEFINITE", "LOST", "SPAM"].includes(inquiry.status) ? ["proposal_sent" as const] : [])].map(milestone => {
      const Icon = MILESTONE_ICONS[milestone];
      const label = MILESTONE_LABELS[milestone];
      if (compact) return <RowAction key={milestone} icon={Icon} label={label} tone={MILESTONE_TONES[milestone]} onClick={() => choose(milestone)} />;
      return <Button key={milestone} variant="outline" onClick={() => choose(milestone)}><Icon data-icon="inline-start" />{label}</Button>;
    })}
    {allowed.map(status => {
      const actionStatus = status as ActionStatus;
      const Icon = ACTION_ICONS[actionStatus];
      const label = inquiryActionLabels[status] ?? status;
      if (compact) return <RowAction key={status} icon={Icon} label={label} tone={ACTION_TONE[actionStatus]} onClick={() => choose(actionStatus)} />;
      if (!isClosingAction(status)) return <Button key={status} variant={status === nextStep ? "brand" : "outline"} onClick={() => choose(actionStatus)}>
        <Icon data-icon="inline-start" />{label}
      </Button>;
      /* Lost and spam are icon buttons, named by a tooltip and by hidden text for screen readers. */
      return <Tooltip key={status}>
        <TooltipTrigger asChild>
          <Button variant="outline" size="icon" className={ACTION_TONES[ACTION_TONE[actionStatus]]} onClick={() => choose(actionStatus)}><Icon /><span className="sr-only">{label}</span></Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>;
    })}
    <Dialog open={selected !== null} onOpenChange={open => { if (!open && !change.isPending) updateDraft({ selected: null }); }}>
      <DialogContent><form className="space-y-5" onSubmit={event => {
        event.preventDefault();
        if (!selected || stale || !actionAvailable || change.isPending) return;
        if (selected === "first_reply" || selected === "proposal_sent") {
          const parsed = inquiryMilestoneSchema.safeParse({ expectedStatus, milestone: selected,
            ...(selected === "proposal_sent" ? { estimatedValueCentavos: value ?? undefined } : {}) });
          if (!parsed.success) { updateDraft({ validation: parsed.error.issues[0].message }); return; }
          updateDraft({ validation: "" });
          $recordInquiryMilestone({ data: { id: inquiry.id, ...parsed.data } }).then(() => {
            updateDraft({ selected: null }); toast.success("Inquiry milestone recorded."); void queryClient.invalidateQueries({ queryKey: inquiryQueryKey });
          }).catch(error => { updateDraft({ validation: inquiryErrorMessage(error) }); });
        } else {
          const parsed = inquiryTransitionSchema.safeParse({ expectedStatus, status: selected,
            ...(selected === "LOST" ? { lostReason: reason } : {}) });
          if (!parsed.success) { updateDraft({ validation: parsed.error.issues[0].message }); return; }
          updateDraft({ validation: "" });
          change.mutate({ id: inquiry.id, ...parsed.data });
        }
      }}>
        <DialogHeader><DialogTitle>{selected ? (selected === "first_reply" || selected === "proposal_sent" ? MILESTONE_LABELS[selected] : inquiryActionLabels[selected]) : "Record progress"}</DialogTitle>
          <DialogDescription>{selected === "first_reply" ? "Confirm that the first human reply has been sent. The automatic acknowledgement does not count." : selected === "proposal_sent" ? "Confirm that the written proposal has been sent and enter its value." : selected === "TENTATIVE" ? "Move this inquiry into negotiation." : selected === "DEFINITE" ? "Confirm that the contract has been signed." : selected === "LOST" ? "Record why this inquiry will not proceed." : "Confirm that this inquiry is spam. The record will remain available in the Spam filter."} This action will be recorded in history and <strong className="font-semibold text-foreground">cannot be undone</strong>.</DialogDescription></DialogHeader>
        {selected === "proposal_sent" && <div className="space-y-2"><Label htmlFor="proposal-value">Proposal value in pesos</Label><MoneyField id="proposal-value" value={value} onChange={value => updateDraft({ value })} /></div>}
        {selected === "LOST" && <div className="space-y-2"><Label htmlFor="loss-reason">Loss reason</Label><Textarea id="loss-reason" value={reason} onChange={event => updateDraft({ reason: event.target.value })} required maxLength={2000} /></div>}
        {(validation || change.error) && <p role="alert" className="text-sm text-destructive">{validation || inquiryErrorMessage(change.error)}</p>}
        {stale && <div role="alert" className="space-y-2 text-sm"><p>The latest status is {inquiryStatusLabels[inquiry.status]}. Your input has been kept.</p>
          {actionAvailable ? <Button type="button" variant="outline" onClick={() => { updateDraft({ expectedStatus: inquiry.status }); change.reset(); }}>Use latest status</Button> : <p>This action is no longer available. Close this dialog and choose an available action.</p>}</div>}
        <DialogFooter><Button type="button" variant="outline" disabled={change.isPending} onClick={() => updateDraft({ selected: null })}>Cancel</Button><Button type="submit" disabled={change.isPending || stale || !actionAvailable}>{change.isPending ? "Saving…" : "Confirm change"}</Button></DialogFooter>
      </form></DialogContent>
    </Dialog>
  </div>;
}
