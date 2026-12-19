import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Building2, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { LogoTile } from "@/components/cms/logo-tile";
import { ContentListPage, EmptyState, FilterTabs, SearchInput } from "@/components/cms/content-list-page";
import { ContentBulkActions, ContentRowActions } from "@/components/cms/content-status-actions";
import { CreateDialogContent } from "@/components/cms/create-dialog";
import { Field } from "@/components/cms/form-section";
import { SortableTableBody } from "@/components/cms/sortable-list";
import { CONTENT_STATUS_DISPLAY, StatusBadge } from "@/components/cms/status-badge";
import { useFormErrors } from "@/components/cms/use-form-errors";
import { ReadState } from "@/components/table/read-state";
import { ActionsHead, RowActions, SelectAllHead, SelectCell, useRowSelection } from "@/components/table/row-actions";
import { SelectionBar } from "@/components/table/selection-bar";
import { cycleSort } from "@/components/table/sort-search";
import { SortableTableHead } from "@/components/table/sortable-table-head";
import { TableCard } from "@/components/table/table-card";
import { TableSkeleton } from "@/components/table/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableCell, TableHead, TableHeader, TableRow, tableRowLinkClass } from "@/components/ui/table";
import {
  $createClient,
  $reorderClients,
  $setClientStatus,
  type ClientListItem,
  clientsQueryOptions
} from "@/features/clients/functions";
import { type ClientListSort, canReorderClients, viewClientRows } from "@/features/clients/list-view";
import { clientListSort, statusFilterSchema } from "@/features/clients/schemas";
import type { ContentStatus } from "@/features/shared/content-status";
import { errorMessage } from "@/features/shared/error-message";

const NAME_FIELDS = ["name"];

const searchSchema = z.object({
  status: statusFilterSchema.catch("active").default("active"),
  search: z.string().trim().catch("").default(""),
  sort: clientListSort.optional().catch(undefined),
  direction: z.enum(["asc", "desc"]).catch("asc").default("asc")
});

type ClientSearch = z.output<typeof searchSchema>;

export const Route = createFileRoute("/_app/content/clients/")({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: "Client logos" }] }),
  component: ClientsPage
});

type StatusFilter = ClientSearch["status"];

type ClientRow = ClientListItem & { title: string };

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "active", label: "All but archived" },
  { value: "draft", label: "Draft" },
  { value: "published", label: "Published" },
  { value: "archived", label: "Archived" }
];

type Column = {
  label: string;
  sort?: ClientListSort;
  className?: string;
};

const COLUMNS: Column[] = [
  { label: "Logo", className: "w-20 sm:w-28" },
  { sort: "name", label: "Company" },
  { sort: "group", label: "Group", className: "hidden md:table-cell" },
  { label: "Status" }
];

const DESCRIPTION = "The company logos on the website's client logo wall.";

function ClientsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [text, setText] = useState(search.search);
  useEffect(() => setText(search.search), [search.search]);

  const queryClient = useQueryClient();
  const listOptions = clientsQueryOptions({ status: search.status });
  const clients = useQuery(listOptions);
  const allRows: ClientRow[] | undefined = clients.data?.map((item) => ({ ...item, title: item.name }));
  const rows = allRows && viewClientRows(allRows, search);
  const isOrderable = canReorderClients(search);
  const isUnfiltered = search.status === "active" && search.search === "";
  const columns = isOrderable ? [{ label: "", className: "w-10" }, ...COLUMNS] : COLUMNS;
  const updateSearch = (changes: Partial<ClientSearch>) => void navigate({ search: { ...search, ...changes } });
  const selection = useRowSelection(rows ?? []);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["clients"] });
  const statusProps = {
    noun: "logo",
    setStatus: (id: string, status: ContentStatus) => $setClientStatus({ data: { id, status } }),
    onDone: refresh
  };

  const reorderClients = useMutation({
    mutationFn: (ids: string[]) => $reorderClients({ data: { ids } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
    onError: (error) => toast.error(errorMessage(error))
  });

  const handleReorder = (ordered: ClientRow[]) => {
    queryClient.setQueryData(listOptions.queryKey, ordered);
    reorderClients.mutate(ordered.map((item) => item.id));
  };

  return (
    <ContentListPage
      title="Client logos"
      description={isOrderable ? `${DESCRIPTION} Drag rows to set the logo order.` : DESCRIPTION}
      action={<NewClientDialog />}
      filters={
        <>
          <FilterTabs
            label="Status"
            value={search.status}
            options={STATUS_OPTIONS}
            onChange={(status: StatusFilter) => updateSearch({ status })}
          />
          <form
            className="sm:ml-auto"
            onSubmit={(event) => {
              event.preventDefault();
              updateSearch({ search: text });
            }}
          >
            <SearchInput
              placeholder="Search by company"
              aria-label="Search logos"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </form>
        </>
      }
    >
      <ReadState
        pending={clients.isPending}
        error={clients.error}
        retry={() => void clients.refetch()}
        loadingMessage="Loading logos…"
        skeleton={<TableSkeleton columns={columns} />}
        errorMessage={errorMessage}
      />
      {rows &&
        (rows.length === 0 ? (
          <EmptyState icon={Building2}>
            {isUnfiltered ? "No client logos yet." : "No logos match this filter."}
          </EmptyState>
        ) : (
          <TableCard>
            {selection.selected.length > 0 && (
              <SelectionBar
                count={selection.selected.length}
                total={selection.total}
                onSelectAll={selection.selectAll}
                onClear={selection.clear}
              >
                <ContentBulkActions
                  items={selection.selected}
                  {...statusProps}
                  onDone={() => {
                    selection.clear();
                    refresh();
                  }}
                />
              </SelectionBar>
            )}
            <Table>
              <TableHeader>
                <TableRow>
                  {isOrderable && <TableHead className="w-10" />}
                  <SelectAllHead selection={selection} label="Select all logos" />
                  {COLUMNS.map((column) => (
                    <ClientHead key={column.label} column={column} search={search} onSort={updateSearch} />
                  ))}
                  <ActionsHead />
                </TableRow>
              </TableHeader>
              <SortableTableBody
                items={rows}
                getId={(item) => item.id}
                onReorder={handleReorder}
                disabled={!isOrderable}
                renderRow={(item) => (
                  <>
                    <SelectCell
                      checked={selection.isSelected(item.id)}
                      onChange={(checked) => selection.toggle(item.id, checked)}
                      label={`Select ${item.name}`}
                    />
                    <ClientCells item={item} />
                    <RowActions>
                      <ContentRowActions item={item} {...statusProps} />
                    </RowActions>
                  </>
                )}
              />
            </Table>
          </TableCard>
        ))}
    </ContentListPage>
  );
}

type ClientHeadProps = {
  column: Column;
  search: ClientSearch;
  onSort: (changes: Partial<ClientSearch>) => void;
};

function ClientHead({ column, search, onSort }: ClientHeadProps) {
  const { sort } = column;

  if (!sort) {
    return <TableHead className={column.className}>{column.label}</TableHead>;
  }

  return (
    <SortableTableHead
      className={column.className}
      active={search.sort === sort}
      direction={search.direction}
      onClick={() => onSort(cycleSort(search, sort))}
    >
      {column.label}
    </SortableTableHead>
  );
}

function ClientCells({ item }: { item: ClientRow }) {
  return (
    <>
      <TableCell>
        <LogoTile logo={item.logo} size="sm" />
      </TableCell>
      <TableCell className="whitespace-normal">
        <Link to="/content/clients/$id" params={{ id: item.id }} className={tableRowLinkClass}>
          {item.name}
        </Link>
        {item.isFeatured && (
          <Badge variant="info" className="ml-2">
            Home page
          </Badge>
        )}
      </TableCell>
      <TableCell className="hidden text-muted-foreground md:table-cell">
        {item.group === null ? "No group" : item.group.isArchived ? "Archived group" : item.group.name}
      </TableCell>
      <TableCell>
        <StatusBadge display={CONTENT_STATUS_DISPLAY[item.status]} />
      </TableCell>
    </>
  );
}

function NewClientDialog() {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const { fieldErrors, generalErrors, showErrors, clearFieldErrors, clearErrors } = useFormErrors(NAME_FIELDS);

  const create = useMutation({
    mutationFn: () => $createClient({ data: { name } }),
    onSuccess: async ({ id }) => {
      setIsOpen(false);
      setName("");
      await navigate({ to: "/content/clients/$id", params: { id } });
    },
    onError: showErrors
  });

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        clearErrors();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="brand">
          <Plus />
          New logo
        </Button>
      </DialogTrigger>
      <CreateDialogContent
        icon={Building2}
        title="New client logo"
        description="Start with the company name. Add the logo and group before you publish."
        submitLabel="Create draft"
        isPending={create.isPending}
        errors={generalErrors}
        onSubmit={() => create.mutate()}
      >
        <Field label="Company name" htmlFor="new-client-name" errors={fieldErrors.name}>
          <Input
            id="new-client-name"
            required
            placeholder="e.g. HSBC"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              clearFieldErrors("name");
            }}
          />
        </Field>
      </CreateDialogContent>
    </Dialog>
  );
}
