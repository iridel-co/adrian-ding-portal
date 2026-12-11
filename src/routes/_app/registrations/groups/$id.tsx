import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Armchair, CalendarDays, ChevronLeft, Clock, HistoryIcon, Mail, MapPin, Phone, Users, Wallet, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { StatusBadge, SESSION_STATUS_DISPLAY, EARLY_BIRD_DISPLAY } from "@/components/cms/status-badge";
import { CrmReadState } from "@/components/crm/read-state";
import { GroupRegistrationActions } from "@/components/crm/group-registration-actions";
import { GroupRegistrationEmails } from "@/components/crm/group-registration-emails";
import { GroupParticipantReplacement } from "@/components/crm/group-participant-replacement";
import { RegistrationStatus } from "@/components/crm/registration-status";
import { DetailSkeleton } from "@/components/table/detail-skeleton";
import { RefreshButton } from "@/components/refresh-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { crmAccessQueryOptions } from "@/features/crm/queries";
import { groupRegistrationQueryOptions } from "@/features/crm/registration-queries";
import type { $getGroupRegistration } from "@/features/crm/functions";
import { formatCrmTime, isCrmAccessError } from "@/features/crm/presentation";
import { registrationErrorMessage } from "@/features/crm/registration-presentation";
import { emptyRegistrationDraft, type RegistrationDraft } from "@/features/crm/registration-presentation";
import { formatDateRange, formatTimeRange } from "@/features/shared/format";
import { formatPesos } from "@/features/shared/money";

export const Route = createFileRoute("/_app/registrations/groups/$id")({
  head: () => ({ meta: [{ title: "Group booking" }] }),
  component: GroupRegistrationPage
});

function GroupRegistrationPage() {
  const { id } = Route.useParams();
  const [historyOffset, setHistoryOffset] = useState(0);
  const result = useQuery(groupRegistrationQueryOptions(id, historyOffset));
  const access = useQuery(crmAccessQueryOptions());
  const refresh = () => void result.refetch();
  const accessError = isCrmAccessError(result.error) ? result.error : null;
  const [actionAccessError, setActionAccessError] = useState<Error | null>(null);
  const [draft, setDraft] = useState<RegistrationDraft>(emptyRegistrationDraft);
  const booking = result.data;
  const pointPerson = booking?.participants.find(participant => participant.role === "point_person");
  const error = actionAccessError || accessError || result.error;

  return <div className="mx-auto flex max-w-5xl flex-col gap-6">
    <div className="flex items-center justify-between gap-3">
      {booking && <Link to="/registrations/sessions/$sessionId" params={{ sessionId: booking.workshopSessionId }} search={{
        tab: "registrations", filter: "all", search: "", sort: "createdAt", direction: "desc",
        runWhen: "upcoming", runStatus: "all", runOffset: 0, runSort: "status", runDirection: "asc", runLimit: 25, limit: 25, offset: 0
      }}
        className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft aria-hidden="true" className="size-4" />Back to registrations</Link>}
      <div className="ml-auto"><RefreshButton isRefreshing={result.isFetching} onClick={refresh} /></div>
    </div>
    <CrmReadState pending={result.isPending && !actionAccessError && !accessError} error={error} retry={refresh}
      loadingMessage="Loading group booking…" accessTitle="Registration access unavailable" errorMessage={registrationErrorMessage}
      skeleton={<DetailSkeleton />} />
    {booking && !error && <>
      <header className="space-y-3">
        <p className="text-sm text-muted-foreground">{booking.reference}</p>
        <div className="flex flex-wrap items-center gap-3"><h1 className="font-display text-3xl sm:text-4xl">{pointPerson?.fullName ?? "Group booking"}</h1>
          <RegistrationStatus isPaid={booking.isPaid} cancelledAt={booking.cancelledAt} /></div>
        <p className="text-sm text-muted-foreground">{booking.participantCount} participants · payment is handled through the point person</p>
      </header>
      <section className="space-y-3 rounded-lg border bg-card p-5 shadow-xs" aria-labelledby="group-session">
        <h2 id="group-session" className="text-xl font-medium">Scheduled workshop</h2>
        <p className="text-lg">{booking.workshopTitle}</p>
        <p className="text-sm text-muted-foreground">{booking.courseCode || "No course code"}</p>
        <StatusBadge display={SESSION_STATUS_DISPLAY[booking.sessionStatus]} />
        <div className="grid gap-3 text-sm sm:grid-cols-2"><Info icon={CalendarDays} label="Dates">{formatDateRange(booking.date, booking.endDate)}</Info>
          <Info icon={Clock} label="Time">{formatTimeRange(booking.startTime, booking.endTime)}</Info>
          <Info icon={MapPin} label="Venue">{booking.venueName || "Venue not set"}{booking.city && ` · ${booking.city}`}</Info>
          <Info icon={Armchair} label="Seats held">{booking.participantCount} of {booking.capacity}</Info></div>
      </section>
      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-xs" aria-labelledby="group-participants">
        <h2 id="group-participants" className="flex items-center gap-2 text-xl font-medium"><Users aria-hidden="true" className="size-5" />Participants</h2>
        <Table><TableHeader><TableRow><TableHead>#</TableHead><TableHead>Name</TableHead><TableHead>Contact</TableHead><TableHead>Role / details</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
          <TableBody>{booking.participants.map(participant => <TableRow key={participant.id}>
            <TableCell className="tabular-nums">{participant.position + 1}</TableCell>
            <TableCell className="font-medium">{participant.fullName}</TableCell>
            <TableCell className="whitespace-normal"><p className="flex items-center gap-1 break-all"><Mail aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{participant.email}</p><p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground"><Phone aria-hidden="true" className="size-3.5 shrink-0" />{participant.phone}</p></TableCell>
            <TableCell className="whitespace-normal">{participant.role === "point_person" ? <><p>Point person</p><p className="text-sm text-muted-foreground">{participant.occupation}{participant.city && ` · ${participant.city}`}</p></> : "Participant"}</TableCell>
            <TableCell className="text-right"><GroupParticipantReplacement booking={booking} participant={participant} enabled={access.data?.role === "admin"}
              onAccessError={setActionAccessError} onChanged={refresh} /></TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </section>
      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-xs" aria-labelledby="group-pricing">
        <h2 id="group-pricing" className="flex items-center gap-2 text-xl font-medium"><Wallet aria-hidden="true" className="size-5" />Pricing and payment</h2>
        <dl className="grid gap-4 sm:grid-cols-2"><Info label="Rate">{booking.priceRate === "early_bird" ? <span className="flex items-center gap-2">Early bird <StatusBadge display={EARLY_BIRD_DISPLAY} /></span> : "Regular"}</Info>
          <Info label="Unit price">{formatPesos(booking.unitPriceCentavos)}</Info><Info label="Gross price">{formatPesos(booking.grossPriceCentavos)}</Info>
          <Info label={`Group discount (${booking.discountPercent}%)`}>{formatPesos(booking.discountCentavos)}</Info><Info label="Total due">{formatPesos(booking.totalPriceCentavos)}</Info>
          <Info label="Payment status">{booking.cancelledAt ? "Cancelled" : booking.isPaid ? "Paid" : "Payment pending"}</Info><Info label="Consent recorded">{formatCrmTime(booking.consentAt)}</Info></dl>
        {booking.cancelledAt && <div className="rounded-md border border-destructive/20 bg-destructive/5 p-3 text-sm"><p className="font-medium text-destructive">Cancelled {formatCrmTime(booking.cancelledAt)}{booking.cancelledByName ? ` by ${booking.cancelledByName}` : ""}</p><p className="mt-1 whitespace-pre-wrap">{booking.cancellationReason}</p></div>}
        {!booking.isPaid && !booking.cancelledAt && <p className="text-sm text-muted-foreground">The point person submits one bulk payment for the group. Confirmation records the verified payment and queues an acknowledgment email.</p>}
        {booking.isPaid && <dl className="grid gap-4 border-t pt-4 sm:grid-cols-2"><Info label="Payment method">{booking.paymentMethod ?? "Not recorded"}</Info><Info label="Verified amount">{booking.paidAmountCentavos === null ? "Not recorded" : formatPesos(booking.paidAmountCentavos)}</Info><Info label="Payer name">{booking.payerName ?? "Not recorded"}</Info><Info label="Provider reference">{booking.providerTransactionReference ?? "Not recorded"}</Info><Info label="Verified at">{formatCrmTime(booking.verifiedAt)}</Info><Info label="Verified by">{booking.verifiedByName ?? "Staff identity not available"}</Info></dl>}
      </section>
      <GroupRegistrationActions booking={booking} draft={draft} setDraft={setDraft} onAccessError={setActionAccessError} onChanged={refresh} />
      <GroupRegistrationEmails booking={booking} onAccessError={setActionAccessError} onChanged={refresh} />
      <GroupHistory booking={booking} fetching={result.isFetching} onPage={setHistoryOffset} />
    </>}
  </div>;
}

type GroupBooking = Awaited<ReturnType<typeof $getGroupRegistration>>;

function GroupHistory({ booking, fetching, onPage }: { booking: GroupBooking; fetching: boolean; onPage: (offset: number) => void }) {
  return <section className="space-y-4" aria-labelledby="group-history">
    <h2 id="group-history" className="flex items-center gap-2 text-xl font-medium"><HistoryIcon aria-hidden="true" className="size-5" />History</h2>
    <p className="text-sm text-muted-foreground">Staff changes, participant replacements and cancellation details.</p>
    {booking.history.length ? <ol className="space-y-3">{booking.history.map(entry => <GroupHistoryEntry key={entry.id} entry={entry} />)}</ol>
      : <p className="text-sm text-muted-foreground">No staff actions recorded.</p>}
    <div className="flex items-center justify-between gap-3"><Button variant="outline" disabled={booking.historyOffset === 0 || fetching}
      onClick={() => onPage(Math.max(0, booking.historyOffset - 20))}>Newer history</Button>
      <p className="text-sm" aria-live="polite">Page {Math.floor(booking.historyOffset / 20) + 1}</p>
      <Button variant="outline" disabled={!booking.historyHasMore || fetching} onClick={() => onPage(booking.historyOffset + 20)}>Older history</Button></div>
  </section>;
}

function GroupHistoryEntry({ entry }: { entry: GroupBooking["history"][number] }) {
  const changes = entry.changes as Record<string, { from?: unknown; to?: unknown }>;
  const actor = changes.actor?.to as { name?: string; email?: string } | undefined;
  const replacement = changes.participantReplaced?.to as { fullName?: string; email?: string; phone?: string } | undefined;
  const replaced = changes.participantReplaced?.from as { fullName?: string; email?: string; phone?: string } | undefined;
  const title = replacement ? "Participant replaced" : changes.cancelledAt?.to ? "Group booking cancelled"
    : changes.isPaid?.to === true ? "Marked Paid" : "Group booking updated";
  return <li className="space-y-2 rounded-lg border bg-card p-5 shadow-xs"><h3 className="font-medium">{title}</h3>
    <p className="text-sm text-muted-foreground">{formatCrmTime(entry.createdAt)} · {actor ? `${actor.name ?? "Staff"}${actor.email ? ` (${actor.email})` : ""}` : "Staff identity not recorded"}</p>
    {replacement && <div className="space-y-1 text-sm"><p>Previous participant: <span className="font-medium">{replaced?.fullName ?? ""}</span> · {replaced?.email ?? ""} · {replaced?.phone ?? ""}</p><p>Replacement participant: <span className="font-medium">{replacement.fullName ?? ""}</span> · {replacement.email ?? ""} · {replacement.phone ?? ""}</p></div>}
    {changes.cancellationReason?.to !== undefined && <p className="whitespace-pre-wrap text-sm">Reason: {String(changes.cancellationReason.to)}</p>}
  </li>;
}

function Info({ icon: Icon, label, children }: { icon?: LucideIcon; label: string; children: ReactNode }) {
  return <div><dt className="flex items-center gap-1 text-sm text-muted-foreground">{Icon && <Icon aria-hidden="true" className="size-3.5" />}{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words">{children}</dd></div>;
}
