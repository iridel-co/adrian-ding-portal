import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Archive, FileText, Globe, House, ImageIcon, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { EditorShell, EditorSkeleton, type StatusAction } from "@/components/cms/editor-shell";
import { Field, FormSection } from "@/components/cms/form-section";
import { LogoTile } from "@/components/cms/logo-tile";
import { MediaField } from "@/components/cms/media-field";
import type { PickedMedia } from "@/components/cms/media-picker";
import { PublishChecklist } from "@/components/cms/publish-checklist";
import { CONTENT_STATUS_DISPLAY } from "@/components/cms/status-badge";
import { useEditorForm } from "@/components/cms/use-editor-form";
import { Crumb } from "@/components/crm/detail-parts";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { $setClientStatus, $updateClient, type ClientDetail, clientQueryOptions } from "@/features/clients/functions";
import { CLIENT_FIELD_LABELS, CLIENT_NAME_MAX_LENGTH, clientPublishSchema } from "@/features/clients/schemas";
import { CONTENT_STATUS_ACTIONS, type ContentStatus } from "@/features/shared/content-status";
import type { FieldAliases } from "@/features/shared/error-message";
import { publishChecklist } from "@/features/shared/publish";
import { termsQueryOptions } from "@/features/taxonomy/functions";

export const Route = createFileRoute("/_app/content/clients/$id")({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(clientQueryOptions(params.id)),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.client.name ?? "Client logo" }] }),
  pendingComponent: EditorSkeleton,
  component: ClientEditorPage
});

type ClientForm = {
  name: string;
  logo: PickedMedia | null;
  industryTermId: string | null;
  isFeatured: boolean;
};

const FIELD_ALIASES: FieldAliases = {
  logoMediaId: "logo"
};

function toForm(detail: ClientDetail): ClientForm {
  const { client } = detail;
  return {
    name: client.name,
    logo: detail.logo,
    industryTermId: client.industryTermId,
    isFeatured: client.isFeatured
  };
}

function toSaveInput(form: ClientForm) {
  const { logo, ...values } = form;
  return { ...values, logoMediaId: logo?.id ?? null };
}

function ClientEditorPage() {
  const { id } = Route.useParams();
  const { data } = useSuspenseQuery(clientQueryOptions(id));
  return <ClientEditor key={data.client.updatedAt.toString()} detail={data} />;
}

const CONTENT_ACTION_ICONS = { published: Globe, archived: Archive, draft: Undo2 } as const;

function ClientEditor({ detail }: { detail: ClientDetail }) {
  const queryClient = useQueryClient();
  const { client } = detail;
  const { values, setField, isDirty, markSaved, errors } = useEditorForm(toForm(detail), FIELD_ALIASES);
  const { fieldErrors, generalErrors, showErrors } = errors;
  const groups = useQuery(termsQueryOptions({ kind: "client_industry" }));
  const activeGroupIds = new Set((groups.data ?? []).map((group) => group.id));
  const hasArchivedGroup =
    values.industryTermId !== null && groups.data !== undefined && !activeGroupIds.has(values.industryTermId);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["clients"] });

  const save = useMutation({
    mutationFn: () => $updateClient({ data: { id: client.id, values: toSaveInput(values) } }),
    onSuccess: async () => {
      markSaved();
      toast.success("Logo saved.");
      await refresh();
    },
    onError: showErrors
  });

  const setStatus = useMutation({
    mutationFn: (status: ContentStatus) => $setClientStatus({ data: { id: client.id, status } }),
    onSuccess: async () => {
      toast.success("Status updated.");
      await refresh();
    },
    onError: showErrors
  });

  const statusActions: StatusAction[] = CONTENT_STATUS_ACTIONS[client.status].map((action) => ({
    label: action.label,
    icon: CONTENT_ACTION_ICONS[action.to],
    isDestructive: action.to === "archived",
    onSelect: () => {
      if (isDirty) {
        toast.error("Save your changes first.");
        return;
      }
      setStatus.mutate(action.to);
    }
  }));

  const checklistValues = { ...toSaveInput(values), industryTermId: hasArchivedGroup ? null : values.industryTermId };

  return (
    <EditorShell
      title={values.name}
      back={
        <Link to="/content/clients">
          <Crumb>Client logos</Crumb>
        </Link>
      }
      status={CONTENT_STATUS_DISPLAY[client.status]}
      statusActions={statusActions}
      isLive={client.status === "published"}
      isSaving={save.isPending}
      isDirty={isDirty}
      errors={generalErrors}
      onSave={() => save.mutate()}
      aside={
        <>
          {client.status === "draft" && (
            <PublishChecklist
              title="Ready to Publish"
              checks={publishChecklist(clientPublishSchema, checklistValues, CLIENT_FIELD_LABELS)}
            />
          )}
          <FormSection icon={ImageIcon} title="Logo" errors={fieldErrors.logo}>
            <MediaField value={values.logo} onChange={(media) => setField("logo", media)} aspectClassName="aspect-[2/1]" />
            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted-foreground">On the logo wall</p>
              <LogoTile logo={values.logo} size="lg" />
              <p className="text-xs text-muted-foreground">
                Use a WEBP logo that shows the company name, on a transparent background. PNG and SVG files
                still work.
              </p>
            </div>
          </FormSection>
        </>
      }
    >
      <FormSection icon={FileText} title="Basics">
        <Field
          label="Company name"
          htmlFor="name"
          errors={fieldErrors.name}
          hint="Shows as hover text on the website."
        >
          <Input
            id="name"
            maxLength={CLIENT_NAME_MAX_LENGTH}
            value={values.name}
            onChange={(event) => setField("name", event.target.value)}
          />
        </Field>
        <Field
          label="Group"
          htmlFor="group"
          errors={fieldErrors.industryTermId}
          hint="The filter tab this logo shows under on the website."
        >
          <Select
            value={values.industryTermId ?? ""}
            onValueChange={(value) => setField("industryTermId", value === "" ? null : value)}
          >
            <SelectTrigger id="group" className="w-full">
              <SelectValue placeholder={groups.isPending ? "Loading groups…" : "Pick a group"} />
            </SelectTrigger>
            <SelectContent>
              {hasArchivedGroup && values.industryTermId !== null && (
                <SelectItem value={values.industryTermId} disabled>
                  Archived group
                </SelectItem>
              )}
              {(groups.data ?? []).map((group) => (
                <SelectItem key={group.id} value={group.id}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </FormSection>
      <FormSection icon={House} title="Home Page">
        <div className="flex items-start gap-2">
          <Checkbox
            id="isFeatured"
            checked={values.isFeatured}
            onCheckedChange={(checked) => setField("isFeatured", checked === true)}
          />
          <div className="flex flex-col gap-1">
            <Label htmlFor="isFeatured" className="font-normal">
              Show on the home page
            </Label>
            <p className="text-xs text-muted-foreground">The home page logo section shows only these logos.</p>
          </div>
        </div>
      </FormSection>
    </EditorShell>
  );
}
