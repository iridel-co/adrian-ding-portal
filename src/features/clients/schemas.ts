import { z } from "zod";

import { contentStatus } from "@/db/schema";
import type { FieldLabels } from "@/features/shared/publish";

export const CLIENT_NAME_MAX_LENGTH = 120;

const nameSchema = z
  .string()
  .trim()
  .min(1, "Enter a company name.")
  .max(CLIENT_NAME_MAX_LENGTH, `Keep the company name to ${CLIENT_NAME_MAX_LENGTH} characters.`);

/* What the editor saves. A draft needs only a company name. */
export const clientSaveSchema = z.object({
  name: nameSchema,
  logoMediaId: z.uuid().nullable(),
  industryTermId: z.uuid().nullable(),
  isFeatured: z.boolean()
});

export const clientPublishSchema = z.object({
  name: z.string().min(1),
  logoMediaId: z.string().min(1),
  industryTermId: z.string().min(1)
});

export const CLIENT_FIELD_LABELS: FieldLabels = {
  name: "Company name",
  logoMediaId: "Logo",
  industryTermId: "Group"
};

export const statusFilterSchema = z.enum(["active", ...contentStatus.enumValues]);

/* The columns the CMS logo list can sort by. Without one, the list keeps the logo wall order. */
export const clientListSort = z.enum(["name", "group"]);

export const listInput = z.object({
  status: statusFilterSchema.default("active")
});

export const idInput = z.object({
  id: z.uuid()
});

export const createInput = z.object({
  name: nameSchema
});

export const updateInput = z.object({
  id: z.uuid(),
  values: clientSaveSchema
});

export const statusInput = z.object({
  id: z.uuid(),
  status: z.enum(contentStatus.enumValues)
});

export const groupDefaultInput = z.object({
  groupId: z.uuid(),
  clientId: z.uuid().nullable()
});

export const reorderInput = z.object({
  ids: z.array(z.uuid())
});
