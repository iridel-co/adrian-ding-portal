import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Badge } from "@/components/ui/badge";
import { programsQueryOptions } from "@/features/corporate-trainings/functions";

/*
  Programmes show as one-line chips; hover to read a cut-off name.
  "Not sure yet, help us scope it" becomes an amber Unsure chip, since that
  inquiry still needs help choosing a programme.

  Inquiries save the programme's title, not its id, so the link is found by title.
  A renamed, archived or unknown programme stays a plain chip.
*/
export function ProgramChip({ program }: { program: string }) {
  const { data: programs } = useQuery(programsQueryOptions());
  const title = program.trim();
  const unsure = /^not sure/i.test(title);
  const match = programs?.find(item => item.title === title);
  const className = "block h-auto max-w-full truncate";

  if (match) return <Badge asChild variant="neutral" title={program} className={`${className} relative z-10 hover:text-foreground`}>
    <Link to="/content/corporate-trainings/$id" params={{ id: match.id }}>{program}</Link>
  </Badge>;
  return <Badge variant={unsure ? "warning" : "neutral"} title={program} className={className}>
    {unsure ? "Unsure" : program}
  </Badge>;
}
