import { describe, expect, it } from "vitest";

import { cycleSort, nextSort } from "@/components/table/sort-search";

describe("nextSort", () => {
  it("starts a new column ascending on the first page", () => {
    expect(nextSort({ sort: "title", direction: "desc" }, "status")).toEqual({
      sort: "status",
      direction: "asc",
      offset: 0
    });
  });

  it("flips an ascending column to descending", () => {
    expect(nextSort({ sort: "title", direction: "asc" }, "title")).toMatchObject({
      direction: "desc"
    });
  });

  it("flips a descending column to ascending", () => {
    expect(nextSort({ sort: "title", direction: "desc" }, "title")).toMatchObject({
      direction: "asc"
    });
  });

  it("starts ascending when nothing is sorted yet", () => {
    expect(nextSort({ direction: "desc" }, "date")).toMatchObject({ direction: "asc" });
  });
});

describe("cycleSort", () => {
  it("starts a new column ascending", () => {
    expect(cycleSort({ sort: "name", direction: "desc" }, "group")).toEqual({
      sort: "group",
      direction: "asc"
    });
  });

  it("flips an ascending column to descending", () => {
    expect(cycleSort({ sort: "name", direction: "asc" }, "name")).toEqual({
      sort: "name",
      direction: "desc"
    });
  });

  it("clears the sort after a descending column", () => {
    expect(cycleSort({ sort: "name", direction: "desc" }, "name")).toEqual({
      sort: undefined,
      direction: "asc"
    });
  });

  it("starts ascending when nothing is sorted yet", () => {
    expect(cycleSort({ direction: "asc" }, "name")).toEqual({
      sort: "name",
      direction: "asc"
    });
  });
});
