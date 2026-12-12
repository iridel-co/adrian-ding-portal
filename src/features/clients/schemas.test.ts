import { describe, expect, it } from "vitest";

import {
  CLIENT_FIELD_LABELS,
  CLIENT_NAME_MAX_LENGTH,
  clientPublishSchema,
  clientSaveSchema,
  createInput
} from "@/features/clients/schemas";
import { findMissingFields } from "@/features/shared/publish";

const LOGO_ID = "6f1c2b9e-3d4a-4b5c-8d7e-9f0a1b2c3d4e";
const GROUP_ID = "0b6d6c8e-2a4f-4c1b-9e3d-5f7a8b9c0d1e";

describe("clientSaveSchema", () => {
  it("trims the company name and saves a draft with only a name", () => {
    const parsed = clientSaveSchema.parse({ name: "  HSBC ", logoMediaId: null, industryTermId: null, isFeatured: false });
    expect(parsed).toEqual({ name: "HSBC", logoMediaId: null, industryTermId: null, isFeatured: false });
  });

  it("rejects an empty company name", () => {
    const result = clientSaveSchema.safeParse({ name: "  ", logoMediaId: null, industryTermId: null, isFeatured: false });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe("Enter a company name.");
  });

  it("rejects a company name over the limit", () => {
    const result = clientSaveSchema.safeParse({
      name: "x".repeat(CLIENT_NAME_MAX_LENGTH + 1),
      logoMediaId: null,
      industryTermId: null,
      isFeatured: false
    });
    expect(result.success).toBe(false);
  });
});

describe("createInput", () => {
  it("asks for a company name", () => {
    expect(createInput.safeParse({ name: "" }).error?.issues[0].message).toBe("Enter a company name.");
  });
});

describe("clientPublishSchema", () => {
  it("passes with a name, a logo and a group", () => {
    const item = { name: "HSBC", logoMediaId: LOGO_ID, industryTermId: GROUP_ID };
    expect(findMissingFields(clientPublishSchema, item, CLIENT_FIELD_LABELS)).toEqual([]);
  });

  it("names the missing logo and group", () => {
    const item = { name: "HSBC", logoMediaId: null, industryTermId: null };
    expect(findMissingFields(clientPublishSchema, item, CLIENT_FIELD_LABELS)).toEqual(["Logo", "Group"]);
  });
});
