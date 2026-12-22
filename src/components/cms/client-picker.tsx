import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Check, ChevronDown, Plus, X } from "lucide-react";

import { LogoTile } from "@/components/cms/logo-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from "@/components/ui/command";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { clientsQueryOptions } from "@/features/clients/functions";
import type { ContentStatus } from "@/features/shared/content-status";

export type PickedClient = {
  id: string;
  name: string;
  status: ContentStatus;
  logo: { url: string; alt: string } | null;
};

const STATUS_NOTES: Partial<Record<ContentStatus, string>> = {
  draft: "(draft, not on the site)",
  archived: "(archived)"
};

type ClientMultiPickerProps = {
  value: PickedClient[];
  onChange: (clients: PickedClient[]) => void;
};

/*
  Picks several clients from the client logo list, in the order they are picked.
  The list offers draft and published clients. Only published clients show on the public site.
  A client archived after it was picked stays, marked as archived.
*/
export function ClientMultiPicker({ value, onChange }: ClientMultiPickerProps) {
  const clients = useQuery(clientsQueryOptions({ status: "active" }));
  const selectedIds = new Set(value.map((picked) => picked.id));

  const toggle = (picked: PickedClient) =>
    onChange(
      selectedIds.has(picked.id)
        ? value.filter((current) => current.id !== picked.id)
        : [...value, picked]
    );

  return (
    <Popover>
      <PopoverAnchor asChild>
        <div className="flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-md border border-input bg-card px-2 py-1.5 shadow-xs">
          {value.map((picked) => {
            const note = STATUS_NOTES[picked.status];
            return (
              <Badge
                key={picked.id}
                variant={picked.status === "published" ? "neutral" : "outline"}
                className="max-w-full gap-1.5 pr-1"
              >
                <LogoTile logo={picked.logo} size="xs" />
                <span className="truncate">{picked.name}</span>
                {note && <span className="text-muted-foreground">{note}</span>}
                <button
                  type="button"
                  aria-label={`Remove ${picked.name}`}
                  className="rounded-full p-0.5 hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => onChange(value.filter((current) => current.id !== picked.id))}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            );
          })}
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-muted-foreground">
              <Plus />
              Choose clients
              <ChevronDown className="opacity-60" />
            </Button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search" />
          <CommandList>
            <CommandEmpty>
              {clients.isPending ? "Loading…" : "No matches. Add new ones in Client logos."}
            </CommandEmpty>
            {/* The group's padding keeps the first option from touching the search box. */}
            <CommandGroup>
              {(clients.data ?? []).map((option) => {
                const isPicked = selectedIds.has(option.id);
                return (
                  <CommandItem
                    key={option.id}
                    value={`${option.name} ${option.id}`}
                    onSelect={() =>
                      toggle({
                        id: option.id,
                        name: option.name,
                        status: option.status,
                        logo: option.logo
                      })
                    }
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border",
                        isPicked ? "border-brand bg-brand text-brand-foreground" : "border-input"
                      )}
                    >
                      {isPicked && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <LogoTile logo={option.logo} size="xs" />
                    <span className="truncate">{option.name}</span>
                    {option.status === "draft" && (
                      <span className="ml-auto text-xs text-muted-foreground">Draft</span>
                    )}
                    {isPicked && <span className="sr-only">, picked</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
