import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RegistrationPaymentFields } from "@/components/crm/registration-payment-fields";
import { IntakeErrorCode } from "@/features/crm/errors";
import { $changeGroupRegistration, type $getGroupRegistration } from "@/features/crm/functions";
import { formatCrmTime, isCrmAccessError } from "@/features/crm/presentation";
import { emptyRegistrationDraft, registrationErrorMessage, type RegistrationDraft } from "@/features/crm/registration-presentation";
import { registrationQueryKey } from "@/features/crm/registration-queries";
import { RegistrationAction, groupRegistrationActionSchema } from "@/features/crm/registration-staff-schemas";

type GroupBooking = Awaited<ReturnType<typeof $getGroupRegistration>>;
type GroupAction = RegistrationAction.MarkPaid | RegistrationAction.Cancel;

const actionMessages: Record<GroupAction, { label: string; description: string; success: string }> = {
  [RegistrationAction.MarkPaid]: {
    label: "Mark Paid",
    description: "Confirm only after checking the single bulk payment from the point person. This records payment and queues the acknowledgment email; email delivery is separate.",
    success: "Group booking marked Paid. Check email delivery separately."
  },
  [RegistrationAction.Cancel]: {
    label: "Cancel group booking",
    description: "This cancels the unpaid group booking and releases all reserved seats. The record and reason remain available. No cancellation email is sent.",
    success: "Group booking cancelled. Its reserved seats have been released."
  }
};

export function GroupRegistrationActions({ booking, draft, setDraft, onAccessError, onChanged }: {
  booking: GroupBooking;
  draft: RegistrationDraft;
  setDraft: Dispatch<SetStateAction<RegistrationDraft>>;
  onAccessError: (error: Error) => void;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const submitting = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const updateDraft = (patch: Partial<RegistrationDraft>) => setDraft(current => ({ ...current, ...patch }));
  const change = useMutation({
    mutationFn: (data: Parameters<typeof $changeGroupRegistration>[0]["data"]) => $changeGroupRegistration({ data }),
    retry: false,
    onSuccess: async (_result, input) => {
      setDraft(emptyRegistrationDraft);
      onChanged();
      toast.success(actionMessages[input.action].success);
      await queryClient.invalidateQueries({ queryKey: registrationQueryKey });
    },
    onError: async error => {
      if (isCrmAccessError(error)) { onAccessError(error); return; }
      if ([IntakeErrorCode.RegistrationStatusChanged, IntakeErrorCode.RegistrationCancelled].some(code => code === error.message)) {
        updateDraft({ needsReview: true });
        await queryClient.invalidateQueries({ queryKey: registrationQueryKey });
      }
    },
    onSettled: () => { submitting.current = false; }
  });
  const allowed: GroupAction[] = booking.cancelledAt || booking.isPaid ? [] : [RegistrationAction.MarkPaid, RegistrationAction.Cancel];
  const stale = !!booking.cancelledAt || draft.needsReview || draft.expectedIsPaid !== booking.isPaid
    || draft.expectedUpdatedAt !== new Date(booking.updatedAt).toISOString();
  const available = draft.action !== null && allowed.includes(draft.action as GroupAction);
  const markPaid = draft.action === RegistrationAction.MarkPaid;
  const close = () => { if (!submitting.current && !change.isPending) updateDraft({ open: false }); };

  return <section ref={section} tabIndex={-1} className="space-y-3" aria-label="Group booking actions">
    <h2 className="text-xl font-medium">Manage group booking</h2>
    <div className="flex flex-wrap gap-2">
      {allowed.map(action => <Button key={action} variant={action === RegistrationAction.Cancel ? "destructive" : "outline"}
        disabled={change.isPending} onClick={event => {
          opener.current = event.currentTarget;
          updateDraft({ ...emptyRegistrationDraft, action, open: true, expectedIsPaid: booking.isPaid,
            expectedUpdatedAt: new Date(booking.updatedAt).toISOString() });
          change.reset();
        }}>{actionMessages[action].label}</Button>)}
    </div>
    {booking.cancelledAt && <p className="text-sm text-muted-foreground">This group booking is cancelled. No payment or cancellation actions are available.</p>}
    {booking.isPaid && !booking.cancelledAt && <p className="text-sm text-muted-foreground">This group booking is Paid. No further payment actions are available in this slice.</p>}
    <Dialog open={draft.open} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!change.isPending} onCloseAutoFocus={event => {
        event.preventDefault();
        const target = opener.current?.isConnected && !opener.current.disabled ? opener.current : section.current;
        target?.focus();
      }}>
        <form className="space-y-5" onSubmit={event => {
          event.preventDefault();
          if (!draft.action || stale || !available || submitting.current || change.isPending) return;
          const parsed = groupRegistrationActionSchema.safeParse({ id: booking.id, action: draft.action,
            expectedIsPaid: draft.expectedIsPaid, expectedUpdatedAt: draft.expectedUpdatedAt,
            ...(markPaid ? { paymentMethod: draft.paymentMethod, paidAmountCentavos: draft.amount,
              payerName: draft.payerName, providerTransactionReference: draft.transactionReference } : { reason: draft.reason }) });
          if (!parsed.success) { updateDraft({ validation: markPaid ? "Complete all payment fields. Enter the verified amount, including zero for a free booking." : "Enter a cancellation reason before confirming." }); return; }
          updateDraft({ validation: "" });
          submitting.current = true;
          change.mutate(parsed.data);
        }}>
          <DialogHeader><DialogTitle>{draft.action ? actionMessages[draft.action as GroupAction].label : "Manage group booking"}</DialogTitle>
            <DialogDescription>{draft.action === RegistrationAction.Cancel
              ? `This cancels the unpaid group booking and releases ${booking.participantCount} reserved seats. The record and reason remain available. No cancellation email is sent.`
              : draft.action ? actionMessages[draft.action as GroupAction].description : "Manage this group booking."}</DialogDescription>
          </DialogHeader>
          <fieldset disabled={change.isPending} className="space-y-4">
            {markPaid ? <RegistrationPaymentFields registration={{ id: booking.id, priceCentavos: booking.totalPriceCentavos, priceRate: booking.priceRate }}
              priceLabel="Saved group booking total" draft={draft} updateDraft={updateDraft} /> :
              <div className="space-y-2"><Label htmlFor="group-cancellation-reason">Reason</Label>
                <Textarea id="group-cancellation-reason" required maxLength={2000} value={draft.reason}
                  onChange={event => updateDraft({ reason: event.target.value })} /></div>}
          </fieldset>
          {(draft.validation || change.error) && <p role="alert" className="text-sm text-destructive">{draft.validation || registrationErrorMessage(change.error)}</p>}
          {stale && <p role="alert" className="text-sm">The booking changed. Its latest state is {booking.cancelledAt ? "Cancelled" : booking.isPaid ? "Paid" : "Unpaid"}, updated {formatCrmTime(booking.updatedAt)}. Close this dialog and review the latest record.</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={change.isPending} onClick={close}>Close</Button>
            <Button type="submit" variant={draft.action === RegistrationAction.Cancel ? "destructive" : "default"}
              disabled={change.isPending || stale || !available}>{change.isPending ? "Saving…" : draft.action ? actionMessages[draft.action as GroupAction].label : "Confirm"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
