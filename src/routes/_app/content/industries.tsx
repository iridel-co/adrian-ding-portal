import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Layers } from "lucide-react";
import { toast } from "sonner";

import { TermsManager } from "@/components/cms/terms-manager";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import { $setGroupDefaultClient, type ClientListItem, clientsQueryOptions } from "@/features/clients/functions";
import { errorMessage } from "@/features/shared/error-message";
import type { TaxonomyTerm } from "@/features/taxonomy/functions";

export const Route = createFileRoute("/_app/content/industries")({
  head: () => ({ meta: [{ title: "Logo groups" }] }),
  component: LogoGroupsPage
});

function LogoGroupsPage() {
  const clients = useQuery(clientsQueryOptions({ status: "active" }));

  return (
    <TermsManager
      kind="client_industry"
      title="Logo groups"
      description="The filter tabs on the website's client logo wall. Each group gives one logo to new workshops."
      itemLabel="group"
      placeholder="e.g. Finance"
      icon={Layers}
      extraColumn={{
        label: "Logo for new workshops",
        render: (group) => <GroupDefaultSelect group={group} clients={clients.data} />
      }}
    />
  );
}

const FIRST_IN_ORDER = "first";

type GroupDefaultSelectProps = {
  group: TaxonomyTerm;
  clients: ClientListItem[] | undefined;
};

/* Picks the group's client for new workshops. Without a pick, the group's first published client in logo wall order is used. */
function GroupDefaultSelect({ group, clients }: GroupDefaultSelectProps) {
  const queryClient = useQueryClient();
  const options = (clients ?? []).filter(
    (option) => option.industryTermId === group.id && option.status === "published"
  );
  const picked = options.find((option) => option.isWorkshopDefault);

  const setDefault = useMutation({
    mutationFn: (clientId: string | null) =>
      $setGroupDefaultClient({ data: { groupId: group.id, clientId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
    onError: (error) => toast.error(errorMessage(error))
  });

  if (!clients) return <span className="text-sm text-muted-foreground">Loading…</span>;
  if (options.length === 0) {
    return <span className="text-sm text-muted-foreground">No published clients</span>;
  }

  return (
    <Select
      value={picked?.id ?? FIRST_IN_ORDER}
      disabled={setDefault.isPending}
      onValueChange={(value) => setDefault.mutate(value === FIRST_IN_ORDER ? null : value)}
    >
      <SelectTrigger aria-label={`Logo for new workshops from ${group.name}`} className="w-52 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={FIRST_IN_ORDER}>First in order: {options[0].name}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
