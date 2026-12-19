import { describe, expect, it } from "vitest";

import { canReorderClients, viewClientRows } from "@/features/clients/list-view";

const banking = { name: "Banking", isArchived: false };
const retail = { name: "Retail", isArchived: false };
const oldGroup = { name: "Aviation", isArchived: true };

const rows = [
  { name: "Zenith Bank", group: banking },
  { name: "ayala land", group: retail },
  { name: "HSBC", group: null },
  { name: "BDO", group: banking },
  { name: "Cebu Pacific", group: oldGroup }
];

function names(list: { name: string }[]) {
  return list.map((row) => row.name);
}

describe("viewClientRows", () => {
  it("keeps the given order when there is no search and no sort", () => {
    const result = viewClientRows(rows, { search: "", direction: "asc" });

    expect(names(result)).toEqual(names(rows));
  });

  it("keeps rows whose company name contains the search, in any letter case", () => {
    const result = viewClientRows(rows, { search: "  BANK ", direction: "asc" });

    expect(names(result)).toEqual(["Zenith Bank"]);
  });

  it("returns no rows when nothing matches the search", () => {
    const result = viewClientRows(rows, { search: "nothing", direction: "asc" });

    expect(result).toEqual([]);
  });

  it("sorts by company name A to Z, ignoring letter case", () => {
    const result = viewClientRows(rows, { search: "", sort: "name", direction: "asc" });

    expect(names(result)).toEqual(["ayala land", "BDO", "Cebu Pacific", "HSBC", "Zenith Bank"]);
  });

  it("sorts by company name Z to A", () => {
    const result = viewClientRows(rows, { search: "", sort: "name", direction: "desc" });

    expect(names(result)).toEqual(["Zenith Bank", "HSBC", "Cebu Pacific", "BDO", "ayala land"]);
  });

  it("sorts by group A to Z with missing and archived groups last", () => {
    const result = viewClientRows(rows, { search: "", sort: "group", direction: "asc" });

    expect(names(result)).toEqual(["BDO", "Zenith Bank", "ayala land", "Cebu Pacific", "HSBC"]);
  });

  it("sorts by group Z to A with missing and archived groups still last", () => {
    const result = viewClientRows(rows, { search: "", sort: "group", direction: "desc" });

    expect(names(result)).toEqual(["ayala land", "BDO", "Zenith Bank", "Cebu Pacific", "HSBC"]);
  });

  it("applies the search before the sort", () => {
    const result = viewClientRows(rows, { search: "b", sort: "name", direction: "asc" });

    expect(names(result)).toEqual(["BDO", "Cebu Pacific", "HSBC", "Zenith Bank"]);
  });
});

describe("canReorderClients", () => {
  it("allows drag in the active tab with no search and no sort", () => {
    expect(canReorderClients({ status: "active", search: "", direction: "asc" })).toBe(true);
  });

  it("blocks drag while a search is active", () => {
    expect(canReorderClients({ status: "active", search: "bank", direction: "asc" })).toBe(false);
  });

  it("blocks drag while a sort is active", () => {
    expect(canReorderClients({ status: "active", search: "", sort: "name", direction: "asc" })).toBe(false);
  });

  it("blocks drag outside the active tab", () => {
    expect(canReorderClients({ status: "draft", search: "", direction: "asc" })).toBe(false);
  });
});
