import type { z } from "zod";

import type { clientListSort } from "@/features/clients/schemas";

export type ClientListSort = z.infer<typeof clientListSort>;

type ClientListRow = {
  name: string;
  group: { name: string; isArchived: boolean } | null;
};

type ClientListView = {
  search: string;
  sort?: ClientListSort;
  direction: "asc" | "desc";
};

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function activeGroupName(row: ClientListRow) {
  if (row.group === null || row.group.isArchived) return null;

  return row.group.name;
}

function compareGroups(left: ClientListRow, right: ClientListRow, direction: 1 | -1) {
  const leftGroup = activeGroupName(left);
  const rightGroup = activeGroupName(right);

  if (leftGroup === rightGroup) return 0;
  if (leftGroup === null) return 1;
  if (rightGroup === null) return -1;

  return direction * collator.compare(leftGroup, rightGroup);
}

function matchesSearch(row: ClientListRow, search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (query === "") return true;

  return row.name.toLocaleLowerCase().includes(query);
}

/*
  The logo rows to show for a search and a column sort.
  Without a sort, rows keep their given order, which is the logo wall order.
  Logos with no group or an archived group sort last in both directions.
*/
export function viewClientRows<T extends ClientListRow>(rows: T[], view: ClientListView): T[] {
  const matching = rows.filter((row) => matchesSearch(row, view.search));
  if (view.sort === undefined) return matching;

  const direction = view.direction === "asc" ? 1 : -1;
  const byName = (left: T, right: T) => collator.compare(left.name, right.name);

  if (view.sort === "name") {
    return [...matching].sort((left, right) => direction * byName(left, right));
  }

  return [...matching].sort((left, right) => compareGroups(left, right, direction) || byName(left, right));
}

/* Drag to reorder needs the whole logo wall in its own order. */
export function canReorderClients(view: ClientListView & { status: string }) {
  return view.status === "active" && view.search.trim() === "" && view.sort === undefined;
}
