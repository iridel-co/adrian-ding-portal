import { createFileRoute } from "@tanstack/react-router";
import { Layers } from "lucide-react";

import { TermsManager } from "@/components/cms/terms-manager";

export const Route = createFileRoute("/_app/content/industries")({
  head: () => ({ meta: [{ title: "Logo groups" }] }),
  component: LogoGroupsPage
});

function LogoGroupsPage() {
  return (
    <TermsManager
      kind="client_industry"
      title="Logo groups"
      description="The filter tabs on the website's client logo wall."
      itemLabel="group"
      placeholder="e.g. Finance"
      icon={Layers}
    />
  );
}
