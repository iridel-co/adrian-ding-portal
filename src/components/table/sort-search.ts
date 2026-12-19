type SortDirection = "asc" | "desc";

/* The sort after a header click: a new column starts ascending, the same column flips. */
export function nextSort<K extends string>(
  current: { sort?: K; direction: SortDirection },
  column: K
) {
  const isSameColumnAscending = current.sort === column && current.direction === "asc";

  return {
    sort: column,
    direction: isSameColumnAscending ? ("desc" as const) : ("asc" as const),
    offset: 0
  };
}

/* The sort after a header click on a list with its own default order: ascending, then descending, then no sort. */
export function cycleSort<K extends string>(
  current: { sort?: K; direction: SortDirection },
  column: K
): { sort?: K; direction: SortDirection } {
  if (current.sort !== column) {
    return {
      sort: column,
      direction: "asc"
    };
  }

  if (current.direction === "asc") {
    return {
      sort: column,
      direction: "desc"
    };
  }

  return {
    sort: undefined,
    direction: "asc"
  };
}
