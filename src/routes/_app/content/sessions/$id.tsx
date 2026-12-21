import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  Ban,
  BookOpen,
  CalendarClock,
  Lock,
  LockOpen,
  MapPin,
  Ticket,
  Undo2,
  type LucideIcon
} from "lucide-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { EditorShell, EditorSkeleton, type StatusAction } from "@/components/cms/editor-shell";
import { Crumb, Fact } from "@/components/crm/detail-parts";
import { Field, FormSection } from "@/components/cms/form-section";
import { MoneyField } from "@/components/cms/money-field";
import { PreviewButton } from "@/components/cms/preview-dialog";
import { PromoSummary } from "@/components/cms/promo-summary";
import {
  EARLY_BIRD_STATE_DISPLAY,
  PAST_DISPLAY,
  SESSION_STATUS_DISPLAY,
  StatusBadge
} from "@/components/cms/status-badge";
import { VenueSuggestInput } from "@/components/cms/suggest-input";
import { PublishChecklist } from "@/components/cms/publish-checklist";
import { useEditorForm } from "@/components/cms/use-editor-form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  buildSessionPreview,
  type PreviewContent,
  type WorkshopPreviewSource
} from "@/features/preview/model";
import { formatDateRange, formatMonthDay } from "@/features/shared/format";
import { manilaToday } from "@/features/shared/time";
import { earlyBirdState, type EarlyBirdState } from "@/features/sessions/pricing";
import { earlyBirdSavingText } from "@/features/sessions/promo-summary";
import { type WorkshopDetail, workshopQueryOptions } from "@/features/workshops/functions";
import { allowedSessionTransitions, type SessionStatus } from "@/features/sessions/status";
import {
  $setSessionStatus,
  $updateSession,
  type SessionDetail,
  sessionQueryOptions
} from "@/features/sessions/functions";
import { validationError } from "@/features/shared/error-message";
import { publishChecklist } from "@/features/shared/publish";
import { SESSION_FIELD_LABELS, sessionOpenSchema } from "@/features/sessions/schemas";

export const Route = createFileRoute("/_app/content/sessions/$id")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(sessionQueryOptions(params.id)),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.workshop.title ?? "Session" }] }),
  pendingComponent: EditorSkeleton,
  component: SessionEditorPage
});

type SessionForm = {
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venueName: string;
  city: string;
  venueMapUrl: string;
  registrationCutoff: string;
  priceCentavos: number | null;
  priceNote: string;
  hasEarlyBird: boolean;
  earlyBirdPriceCentavos: number | null;
  earlyBirdStartsOn: string;
  earlyBirdEndsOn: string;
  capacity: number | null;
};

const EARLY_BIRD_STATE_PREFIX: Record<EarlyBirdState, string> = {
  upcoming: "Starts",
  active: "Ends",
  ended: "Ended"
};

const PRICE_MISSING_ISSUE = {
  path: ["priceCentavos"],
  message: "Enter a price."
};

const CAPACITY_MISSING_ISSUE = {
  path: ["capacity"],
  message: "Enter a capacity."
};

/* Open shows an open lock, Close a closed lock, Cancel a stop sign, and back to draft an undo arrow. */
const STATUS_ACTION_ICONS: Record<SessionStatus, LucideIcon> = {
  draft: Undo2,
  open: LockOpen,
  closed: Lock,
  cancelled: Ban
};

const STATUS_ACTION_LABELS: Record<SessionStatus, string> = {
  draft: "Back to draft",
  open: "Open registration",
  closed: "Close registration",
  cancelled: "Cancel session"
};

function toForm(detail: SessionDetail): SessionForm {
  const { session } = detail;
  return {
    date: session.date,
    endDate: session.endDate === session.date ? "" : session.endDate,
    startTime: session.startTime.slice(0, 5),
    endTime: session.endTime.slice(0, 5),
    venueName: session.venueName,
    city: session.city,
    venueMapUrl: session.venueMapUrl ?? "",
    registrationCutoff: detail.registrationCutoff,
    priceCentavos: session.priceCentavos,
    priceNote: session.priceNote,
    hasEarlyBird: session.earlyBirdPriceCentavos !== null,
    earlyBirdPriceCentavos: session.earlyBirdPriceCentavos,
    earlyBirdStartsOn: session.earlyBirdStartsOn ?? "",
    earlyBirdEndsOn: session.earlyBirdEndsOn ?? "",
    capacity: session.capacity
  };
}

/* An unticked early bird checkbox keeps the typed values in the form but saves no early bird rate. */
function earlyBirdValues(values: SessionForm) {
  if (!values.hasEarlyBird) {
    return { earlyBirdPriceCentavos: null, earlyBirdStartsOn: "", earlyBirdEndsOn: "" };
  }
  return {
    earlyBirdPriceCentavos: values.earlyBirdPriceCentavos,
    earlyBirdStartsOn: values.earlyBirdStartsOn,
    earlyBirdEndsOn: values.earlyBirdEndsOn
  };
}

function toWorkshopPreviewSource(detail: WorkshopDetail): WorkshopPreviewSource {
  const { workshop } = detail;
  return {
    ...workshop,
    tags: detail.tags,
    clients: detail.clients,
    heroMedia: detail.heroMedia,
    primerVideoUrl: workshop.primerVideoUrl ?? "",
    defaultVenueMapUrl: workshop.defaultVenueMapUrl ?? ""
  };
}

function SessionEditorPage() {
  const { id } = Route.useParams();
  const { data } = useSuspenseQuery(sessionQueryOptions(id));
  return <SessionEditor key={data.session.updatedAt.toString()} detail={data} />;
}

function SessionEditor({ detail }: { detail: SessionDetail }) {
  const queryClient = useQueryClient();
  const { session } = detail;
  const { values, setField, isDirty, markSaved, errors } = useEditorForm(toForm(detail));
  const { fieldErrors, generalErrors, showErrors } = errors;
  const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
  const isLocked = session.status === "cancelled";
  const savedEarlyBirdState = earlyBirdState(session);
  const savedEarlyBirdDate =
    savedEarlyBirdState === "upcoming" ? session.earlyBirdStartsOn : session.earlyBirdEndsOn;
  const { data: parent } = useQuery(workshopQueryOptions(detail.workshop.id));

  const previewContent = useMemo((): PreviewContent | null => {
    if (!parent) return null;

    return {
      kind: "workshop",
      model: buildSessionPreview(toWorkshopPreviewSource(parent), { ...values, ...earlyBirdValues(values) })
    };
  }, [parent, values]);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["sessions"] }),
      queryClient.invalidateQueries({ queryKey: ["workshops"] })
    ]);

  const save = useMutation({
    mutationFn: () => {
      const { priceCentavos, capacity } = values;
      if (priceCentavos === null || capacity === null) {
        throw validationError(
          [
            priceCentavos === null && PRICE_MISSING_ISSUE,
            capacity === null && CAPACITY_MISSING_ISSUE
          ].filter((issue) => issue !== false)
        );
      }

      const { hasEarlyBird: _hasEarlyBird, ...fields } = values;

      return $updateSession({
        data: {
          id: session.id,
          values: { ...fields, ...earlyBirdValues(values), priceCentavos, capacity }
        }
      });
    },
    onSuccess: async () => {
      markSaved();
      toast.success("Session saved.");
      await refresh();
    },
    onError: showErrors
  });

  const setStatus = useMutation({
    mutationFn: (status: SessionStatus) =>
      $setSessionStatus({ data: { id: session.id, status } }),
    onSuccess: async () => {
      toast.success("Status updated.");
      await refresh();
    },
    onError: showErrors
  });

  const nextStatuses = allowedSessionTransitions(session.status, {
    hasStarted: detail.hasStarted,
    hasEnded: detail.isPast
  });

  const statusActions: StatusAction[] = nextStatuses.map((status) => ({
    label: STATUS_ACTION_LABELS[status],
    icon: STATUS_ACTION_ICONS[status],
    isDestructive: status === "cancelled",
    onSelect: () => {
      if (isDirty) {
        toast.error("Save your changes first.");
        return;
      }
      if (status === "cancelled") {
        setIsCancelDialogOpen(true);
        return;
      }
      setStatus.mutate(status);
    }
  }));

  return (
    <>
      <EditorShell
        title={`${detail.workshop.title}, ${formatDateRange(session.date, session.endDate)}`}
        back={
          <Link to="/content/sessions">
            <Crumb>Sessions</Crumb>
          </Link>
        }
        status={SESSION_STATUS_DISPLAY[session.status]}
        statusActions={statusActions}
        isLive={session.status === "open" && !detail.isPast}
        liveNote="Registration is open. Changes show on the site when you save."
        isSaving={save.isPending}
        isDirty={isDirty && !isLocked}
        errors={generalErrors}
        onSave={() => save.mutate()}
        preview={previewContent && <PreviewButton content={previewContent} />}
        statusNote={detail.isPast && <StatusBadge display={PAST_DISPLAY} />}
        facts={
          <Fact icon={BookOpen} label="Workshop">
            <Link
              to="/content/workshops/$id"
              params={{ id: detail.workshop.id }}
              className="underline decoration-muted-foreground/40 underline-offset-4 hover:decoration-foreground"
            >
              {detail.workshop.title}
            </Link>
            {detail.workshop.status !== "published" && (
              <span className="font-normal text-amber-700 dark:text-amber-300">
                Not published yet. Publish it before you open this session.
              </span>
            )}
          </Fact>
        }
        aside={
          session.status === "draft" && (
            <PublishChecklist
              title="Ready to Open"
              checks={publishChecklist(sessionOpenSchema, values, SESSION_FIELD_LABELS)}
            />
          )
        }
      >
        <fieldset disabled={isLocked} className="flex flex-col gap-6">
          <FormSection icon={CalendarClock} title="Date and Time">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="First day" htmlFor="date" errors={fieldErrors.date}>
                <Input
                  id="date"
                  type="date"
                  value={values.date}
                  onChange={(event) => setField("date", event.target.value)}
                />
              </Field>
              <Field
                label="Last day"
                htmlFor="endDate"
                errors={fieldErrors.endDate}
                hint="Leave empty for a one-day session."
              >
                <Input
                  id="endDate"
                  type="date"
                  min={values.date}
                  value={values.endDate}
                  onChange={(event) => setField("endDate", event.target.value)}
                />
              </Field>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Starts each day" htmlFor="startTime" errors={fieldErrors.startTime}>
                <Input
                  id="startTime"
                  type="time"
                  value={values.startTime}
                  onChange={(event) => setField("startTime", event.target.value)}
                />
              </Field>
              <Field label="Ends each day" htmlFor="endTime" errors={fieldErrors.endTime}>
                <Input
                  id="endTime"
                  type="time"
                  value={values.endTime}
                  onChange={(event) => setField("endTime", event.target.value)}
                />
              </Field>
            </div>
            {/* Same grid as the rows above, so this field is as wide as "Starts each day". */}
            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                label="Registration closes"
                htmlFor="registrationCutoff"
                errors={fieldErrors.registrationCutoff}
                hint="Leave empty to close registration when the session starts."
              >
                <Input
                  id="registrationCutoff"
                  type="datetime-local"
                  value={values.registrationCutoff}
                  onChange={(event) => setField("registrationCutoff", event.target.value)}
                />
              </Field>
            </div>
          </FormSection>

          <FormSection icon={MapPin} title="Venue">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Venue" htmlFor="venueName" errors={fieldErrors.venueName}>
                <VenueSuggestInput
                  id="venueName"
                  field="venueName"
                  value={values.venueName}
                  onChange={(value) => setField("venueName", value)}
                />
              </Field>
              <Field label="City" htmlFor="city" errors={fieldErrors.city}>
                <VenueSuggestInput
                  id="city"
                  field="city"
                  value={values.city}
                  onChange={(value) => setField("city", value)}
                />
              </Field>
            </div>
            <Field
              label="Map link"
              htmlFor="venueMapUrl"
              errors={fieldErrors.venueMapUrl}
              hint="A full https:// link."
            >
              <Input
                id="venueMapUrl"
                type="url"
                placeholder="https://maps.google.com/…"
                value={values.venueMapUrl}
                onChange={(event) => setField("venueMapUrl", event.target.value)}
              />
            </Field>
          </FormSection>

          <FormSection icon={Ticket} title="Price and Seats">
            <div className="grid gap-5 sm:grid-cols-3">
              <Field label="Regular price" htmlFor="price" errors={fieldErrors.priceCentavos}>
                <MoneyField
                  id="price"
                  value={values.priceCentavos}
                  onChange={(centavos) => setField("priceCentavos", centavos)}
                />
              </Field>
              <Field
                label="Price note"
                htmlFor="priceNote"
                errors={fieldErrors.priceNote}
                hint="e.g. VAT exclusive"
              >
                <Input
                  id="priceNote"
                  value={values.priceNote}
                  onChange={(event) => setField("priceNote", event.target.value)}
                />
              </Field>
              <Field label="Capacity" htmlFor="capacity" errors={fieldErrors.capacity}>
                <Input
                  id="capacity"
                  type="number"
                  min={1}
                  value={values.capacity ?? ""}
                  onChange={(event) =>
                    setField(
                      "capacity",
                      event.target.value === "" ? null : Number(event.target.value)
                    )
                  }
                />
              </Field>
            </div>

            <Separator />

            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-muted-foreground">Early bird rate</h3>
                {savedEarlyBirdState && savedEarlyBirdDate && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <StatusBadge display={EARLY_BIRD_STATE_DISPLAY[savedEarlyBirdState]} />
                    <span>
                      {EARLY_BIRD_STATE_PREFIX[savedEarlyBirdState]} {formatMonthDay(savedEarlyBirdDate)}
                    </span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="hasEarlyBird"
                  checked={values.hasEarlyBird}
                  onCheckedChange={(checked) => {
                    const isOn = checked === true;
                    setField("hasEarlyBird", isOn);
                    if (isOn && values.earlyBirdStartsOn === "") {
                      setField("earlyBirdStartsOn", manilaToday());
                    }
                  }}
                />
                <Label htmlFor="hasEarlyBird" className="font-normal">
                  Offer an early bird rate
                </Label>
              </div>
              {values.hasEarlyBird && (
                <div className="grid gap-5 sm:grid-cols-3">
                  <Field
                    label="Early bird price"
                    htmlFor="earlyBirdPrice"
                    errors={fieldErrors.earlyBirdPriceCentavos}
                    hint={
                      earlyBirdSavingText(values.priceCentavos, values.earlyBirdPriceCentavos) ??
                      "Lower than the regular price."
                    }
                  >
                    <MoneyField
                      id="earlyBirdPrice"
                      value={values.earlyBirdPriceCentavos}
                      onChange={(centavos) => setField("earlyBirdPriceCentavos", centavos)}
                    />
                  </Field>
                  <Field
                    label="Early bird starts"
                    htmlFor="earlyBirdStartsOn"
                    errors={fieldErrors.earlyBirdStartsOn}
                  >
                    <Input
                      id="earlyBirdStartsOn"
                      type="date"
                      max={values.earlyBirdEndsOn || values.date}
                      value={values.earlyBirdStartsOn}
                      onChange={(event) => setField("earlyBirdStartsOn", event.target.value)}
                    />
                  </Field>
                  <Field
                    label="Early bird ends"
                    htmlFor="earlyBirdEndsOn"
                    errors={fieldErrors.earlyBirdEndsOn}
                    hint={values.date ? `On or before ${formatMonthDay(values.date)}.` : undefined}
                  >
                    <Input
                      id="earlyBirdEndsOn"
                      type="date"
                      min={values.earlyBirdStartsOn || undefined}
                      max={values.date}
                      value={values.earlyBirdEndsOn}
                      onChange={(event) => setField("earlyBirdEndsOn", event.target.value)}
                    />
                  </Field>
                </div>
              )}
              {session.status === "open" && (
                <p className="text-xs text-muted-foreground">
                  Rate changes apply to new registrations only. Saved registrations keep their price.
                </p>
              )}
            </div>

            <Separator />

            <PromoSummary
              regularCentavos={values.priceCentavos}
              earlyBirdCentavos={values.hasEarlyBird ? values.earlyBirdPriceCentavos : null}
            />
          </FormSection>
        </fieldset>
      </EditorShell>

      <AlertDialog open={isCancelDialogOpen} onOpenChange={setIsCancelDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this session?</AlertDialogTitle>
            <AlertDialogDescription>
              Registration closes for good. The CRM notifies everyone who registered. You can't
              undo this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep session</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => setStatus.mutate("cancelled")}
            >
              Cancel session
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
