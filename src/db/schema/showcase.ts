import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, primaryKey, smallint, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { auditColumns, position, status, stringList } from "./columns";
import { media } from "./media";
import { taxonomyTerm } from "./taxonomy";
import { workshop } from "./workshops";

/*
  A corporate training program run in-house for a company.
  imageFocusX/Y is the spot on the card photo (in % from the top-left) that
  must stay in view however the card crops it. 50/50 is the centre.
*/
export const inhouseProgram = pgTable("inhouse_program", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  summary: text("summary").default("").notNull(),
  overview: text("overview").default("").notNull(),
  imageMediaId: uuid("image_media_id").references(() => media.id, { onDelete: "restrict" }),
  imageFocusX: smallint("image_focus_x").default(50).notNull(),
  imageFocusY: smallint("image_focus_y").default(50).notNull(),
  usefulFor: stringList("useful_for"),
  position: position(),
  status: status(),
  ...auditColumns()
}, (table) => [
  check("inhouse_program_image_focus_range", sql`${table.imageFocusX} BETWEEN 0 AND 100 AND ${table.imageFocusY} BETWEEN 0 AND 100`)
]);

export const testimonial = pgTable("testimonial", {
  id: uuid("id").primaryKey().defaultRandom(),
  quote: text("quote").default("").notNull(),
  personName: text("person_name").notNull(),
  photoMediaId: uuid("photo_media_id").references(() => media.id, { onDelete: "restrict" }),
  role: text("role").default("").notNull(),
  company: text("company").default("").notNull(),
  workshopId: uuid("workshop_id").references(() => workshop.id, { onDelete: "set null" }),
  isFeatured: boolean("is_featured").default(false).notNull(),
  position: position(),
  status: status(),
  ...auditColumns()
});

/*
  A company on the client logo wall.
  isWorkshopDefault marks at most one client per group as the group's pick for new workshops.
*/
export const client = pgTable(
  "client",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    logoMediaId: uuid("logo_media_id").references(() => media.id, { onDelete: "restrict" }),
    industryTermId: uuid("industry_term_id").references(() => taxonomyTerm.id, {
      onDelete: "restrict"
    }),
    isFeatured: boolean("is_featured").default(false).notNull(),
    isWorkshopDefault: boolean("is_workshop_default").default(false).notNull(),
    position: position(),
    status: status(),
    ...auditColumns()
  },
  (table) => [
    uniqueIndex("client_workshop_default_per_group_idx")
      .on(table.industryTermId)
      .where(sql`${table.isWorkshopDefault}`)
  ]
);

export const workshopClient = pgTable(
  "workshop_client",
  {
    workshopId: uuid("workshop_id")
      .notNull()
      .references(() => workshop.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => client.id, { onDelete: "restrict" }),
    position: position()
  },
  (table) => [
    primaryKey({ columns: [table.workshopId, table.clientId] }),
    index("workshop_client_clientId_idx").on(table.clientId)
  ]
);
