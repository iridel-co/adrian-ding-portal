import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { IntakeErrorCode } from "@/features/crm/errors";
import { $replaceGroupParticipant, type $getGroupRegistration } from "@/features/crm/functions";
import { isCrmAccessError } from "@/features/crm/presentation";
import { registrationErrorMessage } from "@/features/crm/registration-presentation";
import { registrationQueryKey } from "@/features/crm/registration-queries";
import { groupParticipantReplacementSchema } from "@/features/crm/registration-staff-schemas";

type GroupBooking = Awaited<ReturnType<typeof $getGroupRegistration>>;
type Participant = GroupBooking["participants"][number];

export function GroupParticipantReplacement({ booking, participant, enabled, onAccessError, onChanged }: {
  booking: Pick<GroupBooking, "id" | "updatedAt" | "cancelledAt">;
  participant: Participant;
  enabled: boolean;
  onAccessError: (error: Error) => void;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ fullName: "", email: "", phone: "" });
  const [validation, setValidation] = useState("");
  const replace = useMutation({
    mutationFn: (data: Parameters<typeof $replaceGroupParticipant>[0]["data"]) => $replaceGroupParticipant({ data }),
    retry: false,
    onSuccess: async () => {
      setOpen(false);
      onChanged();
      toast.success("Participant replaced. The group price and seat count are unchanged.");
      await queryClient.invalidateQueries({ queryKey: registrationQueryKey });
    },
    onError: error => { if (isCrmAccessError(error)) onAccessError(error); }
  });
  if (!enabled || participant.role !== "participant" || booking.cancelledAt) return null;
  const start = () => {
    setValues({ fullName: "", email: "", phone: "" });
    setValidation("");
    replace.reset();
    setOpen(true);
  };
  return <>
    <Button type="button" size="sm" variant="outline" aria-label={`Replace participant ${participant.fullName}`} disabled={replace.isPending} onClick={start}>
      <Pencil aria-hidden="true" />Replace
    </Button>
    <Dialog open={open} onOpenChange={next => { if (!replace.isPending) setOpen(next); }}>
      <DialogContent><form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (replace.isPending) return;
        const parsed = groupParticipantReplacementSchema.safeParse({ bookingId: booking.id, participantId: participant.id,
          expectedUpdatedAt: new Date(booking.updatedAt).toISOString(), ...values });
        if (!parsed.success) { setValidation(parsed.error.issues[0]?.message ?? "Complete all participant fields."); return; }
        setValidation("");
        replace.mutate(parsed.data);
      }}>
        <DialogHeader><DialogTitle>Replace participant</DialogTitle>
          <DialogDescription>Enter the replacement participant's details. The point person, participant count, saved group discount and total price stay unchanged.</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">Replacing: {participant.fullName} · {participant.email}</p>
        <div className="space-y-2"><Label htmlFor={`replace-${participant.id}-name`}>Full name</Label>
          <Input id={`replace-${participant.id}-name`} required maxLength={200} value={values.fullName}
            onChange={event => setValues(current => ({ ...current, fullName: event.target.value }))} /></div>
        <div className="space-y-2"><Label htmlFor={`replace-${participant.id}-email`}>Email</Label>
          <Input id={`replace-${participant.id}-email`} type="email" required maxLength={254} value={values.email}
            onChange={event => setValues(current => ({ ...current, email: event.target.value }))} /></div>
        <div className="space-y-2"><Label htmlFor={`replace-${participant.id}-phone`}>Phone</Label>
          <Input id={`replace-${participant.id}-phone`} type="tel" required maxLength={40} value={values.phone}
            onChange={event => setValues(current => ({ ...current, phone: event.target.value }))} /></div>
        {(validation || replace.error) && <p role="alert" className="text-sm text-destructive">{validation || registrationErrorMessage(replace.error)}</p>}
        {replace.error?.message === IntakeErrorCode.RegistrationStatusChanged && <p role="alert" className="text-sm">The booking changed while this form was open. Close it and refresh before replacing anyone.</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={replace.isPending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" disabled={replace.isPending}>{replace.isPending ? "Saving…" : "Replace participant"}</Button></DialogFooter>
      </form></DialogContent>
    </Dialog>
  </>;
}
