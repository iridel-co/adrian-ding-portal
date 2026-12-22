import "@tanstack/react-start/server-only";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import type { z } from "zod";

import { client, media, taxonomyTerm, user } from "@/db/schema";
import {
  CLIENT_FIELD_LABELS,
  clientPublishSchema,
  type createInput,
  type groupDefaultInput,
  type idInput,
  type listInput,
  type reorderInput,
  type statusFilterSchema,
  type statusInput,
  type updateInput
} from "@/features/clients/schemas";
import { publicMediaUrl } from "@/features/media/r2";
import type { Actor } from "@/features/shared/actor";
import { createdByValues, diffChanges, logActivity, updatedByValues } from "@/features/shared/audit";
import { assertContentTransition, type ContentStatus, contentStatusAction } from "@/features/shared/content-status";
import type { DbOrTx } from "@/features/shared/db-types";
import { CmsValidationError } from "@/features/shared/errors";
import { nextPosition, reorder } from "@/features/shared/ordering";
import { assertPublishable } from "@/features/shared/publish";
import { isNotArchived } from "@/features/shared/visibility";

const ENTITY_TYPE = "client";

const orderedScope = ne(client.status, "archived");

const orderedTable = {
  table: client,
  idColumn: client.id,
  positionColumn: client.position,
  scope: orderedScope
};

function statusCondition(filter: z.infer<typeof statusFilterSchema>) {
  if (filter === "active") return orderedScope;
  return eq(client.status, filter);
}

async function getClientRow(db: DbOrTx, id: string) {
  const [row] = await db.select().from(client).where(eq(client.id, id));
  if (!row) throw new CmsValidationError("This client no longer exists.");
  return row;
}

/* Only an active client industry term can be a client's group. */
async function assertActiveGroup(db: DbOrTx, industryTermId: string | null) {
  if (industryTermId === null) return;
  const [term] = await db
    .select({ id: taxonomyTerm.id })
    .from(taxonomyTerm)
    .where(
      and(
        eq(taxonomyTerm.id, industryTermId),
        eq(taxonomyTerm.kind, "client_industry"),
        isNotArchived(taxonomyTerm.archivedAt)
      )
    );
  if (!term) throw new CmsValidationError("Pick a group.");
}

/* An archived group counts as no group for publishing. */
async function publishableValues(db: DbOrTx, row: { name: string; logoMediaId: string | null; industryTermId: string | null }) {
  const [term] = row.industryTermId
    ? await db
        .select({ id: taxonomyTerm.id })
        .from(taxonomyTerm)
        .where(and(eq(taxonomyTerm.id, row.industryTermId), isNotArchived(taxonomyTerm.archivedAt)))
    : [];
  return { ...row, industryTermId: term ? row.industryTermId : null };
}

export async function listClients(db: DbOrTx, data: z.infer<typeof listInput>) {
  const rows = await db
    .select({
      id: client.id,
      name: client.name,
      status: client.status,
      position: client.position,
      isFeatured: client.isFeatured,
      isWorkshopDefault: client.isWorkshopDefault,
      industryTermId: client.industryTermId,
      updatedAt: client.updatedAt,
      logoKey: media.key,
      logoAlt: media.alt,
      groupName: taxonomyTerm.name,
      groupArchivedAt: taxonomyTerm.archivedAt
    })
    .from(client)
    /* Same as the public site: an archived image shows as no logo. */
    .leftJoin(media, and(eq(media.id, client.logoMediaId), isNotArchived(media.archivedAt)))
    .leftJoin(taxonomyTerm, eq(taxonomyTerm.id, client.industryTermId))
    .where(statusCondition(data.status))
    .orderBy(asc(client.position), asc(client.createdAt));

  return rows.map(({ logoKey, logoAlt, groupName, groupArchivedAt, ...row }) => ({
    ...row,
    logo: logoKey ? { url: publicMediaUrl(logoKey), alt: logoAlt ?? "" } : null,
    group: groupName === null ? null : { name: groupName, isArchived: groupArchivedAt !== null }
  }));
}

export async function getClient(db: DbOrTx, data: z.infer<typeof idInput>) {
  const row = await getClientRow(db, data.id);

  const [logo] = row.logoMediaId ? await db.select().from(media).where(eq(media.id, row.logoMediaId)) : [];

  const [editor] = row.updatedBy
    ? await db.select({ name: user.name }).from(user).where(eq(user.id, row.updatedBy))
    : [];

  return {
    client: row,
    logo: logo ? { id: logo.id, url: publicMediaUrl(logo.key), alt: logo.alt } : null,
    updatedByName: editor?.name ?? null
  };
}

export async function createClient(db: DbOrTx, actor: Actor, data: z.infer<typeof createInput>) {
  return db.transaction(async (tx) => {
    const position = await nextPosition(tx, orderedTable);

    const [row] = await tx
      .insert(client)
      .values({ name: data.name, position, ...createdByValues(actor.id) })
      .returning({ id: client.id });

    await logActivity(tx, {
      userId: actor.id,
      action: "create",
      entityType: ENTITY_TYPE,
      entityId: row.id,
      changes: { name: { from: null, to: data.name } }
    });

    return row;
  });
}

export async function updateClient(db: DbOrTx, actor: Actor, data: z.infer<typeof updateInput>) {
  const { values } = data;

  await db.transaction(async (tx) => {
    const before = await getClientRow(tx, data.id);

    if (values.industryTermId !== before.industryTermId) {
      await assertActiveGroup(tx, values.industryTermId);
    }

    if (before.status === "published") {
      assertPublishable(clientPublishSchema, await publishableValues(tx, values), CLIENT_FIELD_LABELS);
    }

    const leavesGroup = values.industryTermId !== before.industryTermId;
    await tx
      .update(client)
      .set({
        ...values,
        ...(leavesGroup && { isWorkshopDefault: false }),
        ...updatedByValues(actor.id)
      })
      .where(eq(client.id, data.id));

    const changes = diffChanges(before, values);
    if (Object.keys(changes).length > 0) {
      await logActivity(tx, {
        userId: actor.id,
        action: "update",
        entityType: ENTITY_TYPE,
        entityId: data.id,
        changes
      });
    }
  });
}

export async function setClientStatus(db: DbOrTx, actor: Actor, data: z.infer<typeof statusInput>) {
  await db.transaction(async (tx) => {
    const before = await getClientRow(tx, data.id);
    const from: ContentStatus = before.status;
    assertContentTransition(from, data.status);

    if (data.status === "published") {
      assertPublishable(clientPublishSchema, await publishableValues(tx, before), CLIENT_FIELD_LABELS);
    }

    const isRestore = from === "archived";
    const position = isRestore ? await nextPosition(tx, orderedTable) : before.position;

    await tx
      .update(client)
      .set({ status: data.status, position, ...updatedByValues(actor.id) })
      .where(eq(client.id, data.id));

    await logActivity(tx, {
      userId: actor.id,
      action: contentStatusAction(from, data.status),
      entityType: ENTITY_TYPE,
      entityId: data.id,
      changes: { status: { from, to: data.status } }
    });
  });
}

export async function reorderClients(db: DbOrTx, actor: Actor, data: z.infer<typeof reorderInput>) {
  await db.transaction(async (tx) => {
    await reorder(tx, orderedTable, data.ids);

    await logActivity(tx, {
      userId: actor.id,
      action: "reorder",
      entityType: ENTITY_TYPE,
      entityId: ENTITY_TYPE,
      changes: { order: { from: null, to: data.ids } }
    });
  });
}

/* Makes one published client the group's pick for new workshops, or clears the pick with null. */
export async function setGroupDefaultClient(db: DbOrTx, actor: Actor, data: z.infer<typeof groupDefaultInput>) {
  await db.transaction(async (tx) => {
    if (data.clientId !== null) {
      const [picked] = await tx
        .select({ id: client.id })
        .from(client)
        .where(
          and(
            eq(client.id, data.clientId),
            eq(client.industryTermId, data.groupId),
            eq(client.status, "published")
          )
        );
      if (!picked) throw new CmsValidationError("Pick a published client from this group.");
    }

    const [before] = await tx
      .select({ id: client.id })
      .from(client)
      .where(and(eq(client.industryTermId, data.groupId), eq(client.isWorkshopDefault, true)));

    await tx
      .update(client)
      .set({ isWorkshopDefault: false, ...updatedByValues(actor.id) })
      .where(and(eq(client.industryTermId, data.groupId), eq(client.isWorkshopDefault, true)));

    if (data.clientId !== null) {
      await tx
        .update(client)
        .set({ isWorkshopDefault: true, ...updatedByValues(actor.id) })
        .where(eq(client.id, data.clientId));
    }

    await logActivity(tx, {
      userId: actor.id,
      action: "update",
      entityType: "client_industry",
      entityId: data.groupId,
      changes: { workshopDefaultClientId: { from: before?.id ?? null, to: data.clientId } }
    });
  });
}

/*
  The client logos a new workshop starts with: one published client per active group, in group order.
  A group's pick comes first. Without a published pick, the group's first published client in wall order is used.
*/
export async function getWorkshopDefaultClients(db: DbOrTx) {
  const rows = await db
    .select({
      id: client.id,
      name: client.name,
      status: client.status,
      isWorkshopDefault: client.isWorkshopDefault,
      groupId: taxonomyTerm.id,
      logoKey: media.key,
      logoAlt: media.alt
    })
    .from(client)
    .innerJoin(taxonomyTerm, eq(taxonomyTerm.id, client.industryTermId))
    .leftJoin(media, and(eq(media.id, client.logoMediaId), isNotArchived(media.archivedAt)))
    .where(
      and(
        eq(client.status, "published"),
        eq(taxonomyTerm.kind, "client_industry"),
        isNotArchived(taxonomyTerm.archivedAt)
      )
    )
    .orderBy(asc(taxonomyTerm.position), desc(client.isWorkshopDefault), asc(client.position), asc(client.createdAt));

  const seenGroups = new Set<string>();
  const picks = rows.filter((row) => {
    if (seenGroups.has(row.groupId)) return false;
    seenGroups.add(row.groupId);
    return true;
  });

  return picks.map(({ id, name, status, logoKey, logoAlt }) => ({
    id,
    name,
    status,
    logo: logoKey ? { url: publicMediaUrl(logoKey), alt: logoAlt ?? "" } : null
  }));
}
