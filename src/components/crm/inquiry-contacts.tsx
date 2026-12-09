import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { $addInquiryContact, $editInquiryContact, type $getInquiry } from "@/features/crm/functions";
import { IntakeErrorCode } from "@/features/crm/errors";
import { inquiryContactSchema } from "@/features/crm/schemas";
import { inquiryQueryKey } from "@/features/crm/queries";
import { formatCrmTime, inquiryErrorMessage } from "@/features/crm/presentation";

type Contact = Awaited<ReturnType<typeof $getInquiry>>["contacts"][number];
export function InquiryContacts({ inquiryId, contacts = [] }: { inquiryId: string; contacts?: Contact[] }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [values, setValues] = useState({ name: "", email: "", phone: "" });
  const [validation, setValidation] = useState("");
  const save = useMutation({
    mutationFn: (values: { name: string; email: string; phone: string }) => editing
      ? $editInquiryContact({ data: { inquiryId, contactId: editing.id, ...values,
        expected: { name: editing.name, email: editing.email, phone: editing.phone } } })
      : $addInquiryContact({ data: { inquiryId, ...values } }),
    onSuccess: async () => {
      setOpen(false); setValues({ name: "", email: "", phone: "" });
      toast.success(editing ? "Contact updated." : "Contact added.");
      await queryClient.invalidateQueries({ queryKey: inquiryQueryKey });
    },
    onError: async error => {
      if (error.message === IntakeErrorCode.InquiryContactChanged || error.message === IntakeErrorCode.InquiryContactNotFound) {
        await queryClient.invalidateQueries({ queryKey: inquiryQueryKey });
      }
    }
  });
  const start = (contact: Contact | null) => {
    setEditing(contact);
    setValues({ name: contact?.name ?? "", email: contact?.email ?? "", phone: contact?.phone ?? "" });
    setValidation(""); save.reset(); setOpen(true);
  };
  return <section className="mt-5 space-y-3 border-t pt-4" aria-label="Additional company contacts">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">Additional company contacts</h3>
      <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => start(null)}><Plus />Add contact</Button></div>
    {contacts.length ? <ul className="space-y-4">{contacts.map(contact => <li key={contact.id} className="flex items-start gap-3 text-sm">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon" variant="outline" className="shrink-0" disabled={save.isPending} aria-label={`Edit contact ${contact.name}`} onClick={() => start(contact)}><Pencil aria-hidden="true" /></Button>
        </TooltipTrigger>
        <TooltipContent>Edit contact</TooltipContent>
      </Tooltip>
      <div className="min-w-0 flex-1 space-y-1">
      <p className="flex items-center gap-2 font-medium"><UserRound className="size-4 shrink-0" /><span className="break-words">{contact.name}</span></p>
      <p>{contact.email ? <a className="break-all text-brand hover:underline" href={`mailto:${contact.email}`}>{contact.email}</a> : "Email not supplied"}</p>
      <p>{contact.phone ? <a className="text-brand hover:underline" href={`tel:${contact.phone}`}>{contact.phone}</a> : "Phone not supplied"}</p>
      <p className="text-xs text-muted-foreground">Added {formatCrmTime(contact.createdAt)}</p>
      </div>
    </li>)}</ul> : <p className="text-sm text-muted-foreground">No additional contacts.</p>}
    <Dialog open={open} onOpenChange={next => { if (!save.isPending) setOpen(next); }}>
      <DialogContent><form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (save.isPending) return;
        const parsed = inquiryContactSchema.safeParse(values);
        if (!parsed.success) { setValidation(parsed.error.issues[0].message); return; }
        setValidation(""); save.mutate(values);
      }}><DialogHeader><DialogTitle>{editing ? "Edit company contact" : "Add company contact"}</DialogTitle>
        <DialogDescription>This contact is saved with this inquiry. Name is required; email and phone are optional.</DialogDescription></DialogHeader>
        {(["name", "email", "phone"] as const).map(field => <div key={field} className="space-y-2">
          <Label htmlFor={`contact-${field}`}>{field === "name" ? "Name" : field === "email" ? "Email (optional)" : "Phone (optional)"}</Label>
          <Input id={`contact-${field}`} type={field === "email" ? "email" : field === "phone" ? "tel" : "text"}
            required={field === "name"} disabled={save.isPending} maxLength={field === "email" ? 254 : field === "phone" ? 40 : 200}
            value={values[field]} onChange={event => setValues(current => ({ ...current, [field]: event.target.value }))} />
        </div>)}
        {(validation || save.error) && <p role="alert" className="text-sm text-destructive">{validation || inquiryErrorMessage(save.error)}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={save.isPending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : editing ? "Save changes" : "Add contact"}</Button></DialogFooter>
      </form></DialogContent>
    </Dialog>
  </section>;
}
