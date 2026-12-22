import "@tanstack/react-start/server-only";
import { and, asc, desc, eq, gte, ilike, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { client, media, taxonomyTerm, user, workshop, workshopClient, workshopSession, workshopTag } from "@/db/schema";
import { publicMediaUrl } from "@/features/media/r2";
import type { Actor } from "@/features/shared/actor";
import {
  createdByValues,
  diffChanges,
  logActivity,
  updatedByValues
} from "@/features/shared/audit";
import {
  assertContentTransition,
  type ContentStatus,
  contentStatusAction
} from "@/features/shared/content-status";
import type { DbOrTx } from "@/features/shared/db-types";
import { CmsValidationError } from "@/features/shared/errors";
import { escapeLike, fetchPage, sortOrder } from "@/features/shared/list-query";
import { assertPublishable } from "@/features/shared/publish";
import { assertSlugAvailable } from "@/features/shared/slug";
import { manilaToday } from "@/features/shared/time";
import { isNotArchived } from "@/features/shared/visibility";
import { allocateCourseCode, courseCodeSortKey } from "@/features/workshops/course-code";
import { workshopSlug } from "@/features/workshops/course-number";
import {
  type createInput,
  type idInput,
  type listInput,
  type statusFilterSchema,
  type statusInput,
  type updateInput,
  WORKSHOP_FIELD_LABELS,
  workshopPublishSchema
} from "@/features/workshops/schemas";

const ENTITY_TYPE = "workshop";

const ACTIVE_SESSION_STATUSES = ["open", "closed"] as const;

function statusCondition(filter: z.infer<typeof statusFilterSchema>) {
  if (filter === "active") return ne(workshop.status, "archived");
  return eq(workshop.status, filter);
}

async function getWorkshopRow(db: DbOrTx, id: string) {
  const [row] = await db.select().from(workshop).where(eq(workshop.id, id));
  if (!row) throw new CmsValidationError("This workshop no longer exists.");
  return row;
}

async function getTagIds(db: DbOrTx, workshopId: string) {
  const rows = await db
    .select({ termId: workshopTag.termId })
    .from(workshopTag)
    .where(eq(workshopTag.workshopId, workshopId))
    .orderBy(asc(workshopTag.position));

  return rows.map((row) => row.termId);
}

async function getClientIds(db: DbOrTx, workshopId: string) {
  const rows = await db
    .select({ clientId: workshopClient.clientId })
    .from(workshopClient)
    .where(eq(workshopClient.workshopId, workshopId))
    .orderBy(asc(workshopClient.position));

  return rows.map((row) => row.clientId);
}

/* A newly picked client must exist and not be archived. Clients already on the workshop may stay. */
async function assertPickableClients(db: DbOrTx, clientIds: string[], keptIds: string[]) {
  const newIds = clientIds.filter((id) => !keptIds.includes(id));
  if (newIds.length === 0) return;

  const rows = await db
    .select({ id: client.id })
    .from(client)
    .where(and(inArray(client.id, newIds), ne(client.status, "archived")));
  if (rows.length !== newIds.length) {
    throw new CmsValidationError("A picked client is archived or no longer exists. Pick again.");
  }
}

async function findUpcomingActiveSessions(db: DbOrTx, workshopId: string) {
  return db
    .select({ id: workshopSession.id, date: workshopSession.date })
    .from(workshopSession)
    .where(
      and(
        eq(workshopSession.workshopId, workshopId),
        inArray(workshopSession.status, ACTIVE_SESSION_STATUSES),
        gte(workshopSession.endDate, manilaToday())
      )
    )
    .orderBy(asc(workshopSession.date));
}

type SlugSource = {
  status: ContentStatus;
  slug: string;
  courseCode: string | null;
};

/* A draft's slug follows its title. Once published or archived, the page address stays fixed. */
function draftSlug(current: SlugSource, title: string) {
  if (current.status !== "draft" || !current.courseCode) return current.slug;
  return workshopSlug(title, current.courseCode);
}

export async function listWorkshops(db: DbOrTx, data: z.infer<typeof listInput>) {
  const today = manilaToday();

  const nextSessionDate = db
    .select({
      workshopId: workshopSession.workshopId,
      date: sql<string>`min(${workshopSession.date})`.as("next_date")
    })
    .from(workshopSession)
    .where(and(eq(workshopSession.status, "open"), gte(workshopSession.endDate, today)))
    .groupBy(workshopSession.workshopId)
    .as("next_session");

  const sortColumns = {
    title: sql`lower(${workshop.title})`,
    courseCode: courseCodeSortKey,
    /* Live workshops rank highest, so newest-first (descending) shows published, then drafts, then archived. */
    status: sql`case ${workshop.status} when 'published' then 2 when 'draft' then 1 else 0 end`,
    nextSessionDate: nextSessionDate.date,
    updatedAt: workshop.updatedAt
  };

  const query = db
    .select({
      id: workshop.id,
      title: workshop.title,
      courseCode: workshop.courseCode,
      status: workshop.status,
      updatedAt: workshop.updatedAt,
      nextSessionDate: nextSessionDate.date
    })
    .from(workshop)
    .leftJoin(nextSessionDate, eq(nextSessionDate.workshopId, workshop.id))
    .where(
      and(
        statusCondition(data.status),
        data.search ? ilike(workshop.title, `%${escapeLike(data.search)}%`) : undefined
      )
    )
    .orderBy(
      sortOrder(sortColumns[data.sort], data.direction),
      /* Within one status, the most recently updated comes first. */
      ...(data.sort === "status" ? [desc(workshop.updatedAt)] : []),
      desc(workshop.id)
    )
    .$dynamic();

  const { items: rows, hasMore } = await fetchPage(query, data);

  const tagRows = await db
    .select({ workshopId: workshopTag.workshopId, name: taxonomyTerm.name })
    .from(workshopTag)
    .innerJoin(taxonomyTerm, eq(taxonomyTerm.id, workshopTag.termId))
    .where(
      inArray(
        workshopTag.workshopId,
        rows.map((row) => row.id)
      )
    )
    .orderBy(asc(workshopTag.position));

  const items = rows.map((row) => ({
    ...row,
    tags: tagRows.filter((tag) => tag.workshopId === row.id).map((tag) => tag.name)
  }));

  return { items, hasMore };
}

export async function getWorkshop(db: DbOrTx, data: z.infer<typeof idInput>) {
  const row = await getWorkshopRow(db, data.id);

  const [heroMedia] = row.heroMediaId
    ? await db.select().from(media).where(eq(media.id, row.heroMediaId))
    : [];

  const tags = await db
    .select({
      id: taxonomyTerm.id,
      name: taxonomyTerm.name,
      archivedAt: taxonomyTerm.archivedAt
    })
    .from(workshopTag)
    .innerJoin(taxonomyTerm, eq(taxonomyTerm.id, workshopTag.termId))
    .where(eq(workshopTag.workshopId, data.id))
    .orderBy(asc(workshopTag.position));

  const clients = await db
    .select({
      id: client.id,
      name: client.name,
      status: client.status,
      logoKey: media.key,
      logoAlt: media.alt
    })
    .from(workshopClient)
    .innerJoin(client, eq(client.id, workshopClient.clientId))
    /* Same as the public site: an archived image shows as no logo. */
    .leftJoin(media, and(eq(media.id, client.logoMediaId), isNotArchived(media.archivedAt)))
    .where(eq(workshopClient.workshopId, data.id))
    .orderBy(asc(workshopClient.position));

  const upcomingSessions = await db
    .select({
      id: workshopSession.id,
      date: workshopSession.date,
      endDate: workshopSession.endDate,
      startTime: workshopSession.startTime,
      endTime: workshopSession.endTime,
      venueName: workshopSession.venueName,
      status: workshopSession.status
    })
    .from(workshopSession)
    .where(
      and(eq(workshopSession.workshopId, data.id), gte(workshopSession.endDate, manilaToday()))
    )
    .orderBy(asc(workshopSession.date));

  const [editor] = row.updatedBy
    ? await db.select({ name: user.name }).from(user).where(eq(user.id, row.updatedBy))
    : [];

  return {
    workshop: row,
    heroMedia: heroMedia
      ? { id: heroMedia.id, url: publicMediaUrl(heroMedia.key), alt: heroMedia.alt }
      : null,
    tags: tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      isArchived: tag.archivedAt !== null
    })),
    clients: clients.map(({ logoKey, logoAlt, ...row }) => ({
      ...row,
      logo: logoKey ? { url: publicMediaUrl(logoKey), alt: logoAlt ?? "" } : null
    })),
    upcomingSessions,
    updatedByName: editor?.name ?? null
  };
}

export async function createWorkshop(db: DbOrTx, actor: Actor, data: z.infer<typeof createInput>) {
  return db.transaction(async (tx) => {
    const courseCode = await allocateCourseCode(tx);
    const slug = workshopSlug(data.title, courseCode);
    await assertSlugAvailable(tx, {
      table: workshop,
      idColumn: workshop.id,
      slugColumn: workshop.slug,
      slug
    });

    const [row] = await tx
      .insert(workshop)
      .values({ title: data.title, slug, courseCode, ...createdByValues(actor.id) })
      .returning({ id: workshop.id });

    const clientIds = [...new Set(data.clientIds)];
    await assertPickableClients(tx, clientIds, []);
    if (clientIds.length > 0) {
      await tx
        .insert(workshopClient)
        .values(clientIds.map((clientId, position) => ({ workshopId: row.id, clientId, position })));
    }

    await logActivity(tx, {
      userId: actor.id,
      action: "create",
      entityType: ENTITY_TYPE,
      entityId: row.id,
      changes: {
        title: { from: null, to: data.title },
        slug: { from: null, to: slug },
        courseCode: { from: null, to: courseCode },
        ...(clientIds.length > 0 && { clientIds: { from: null, to: clientIds } })
      }
    });

    return row;
  });
}

export async function updateWorkshop(db: DbOrTx, actor: Actor, data: z.infer<typeof updateInput>) {
  const { tagIds, clientIds: pickedClientIds, ...content } = data.values;
  const clientIds = [...new Set(pickedClientIds)];

  await db.transaction(async (tx) => {
    // Registration intake locks the workshop before its session and counter.
    const [before] = await tx.select().from(workshop).where(eq(workshop.id, data.id)).for("update");
    if (!before) throw new CmsValidationError("This workshop no longer exists.");

    const slug = draftSlug(before, content.title);
    await assertSlugAvailable(tx, {
      table: workshop,
      idColumn: workshop.id,
      slugColumn: workshop.slug,
      slug,
      excludeId: data.id
    });
    const values = { ...content, slug };

    const beforeTagIds = await getTagIds(tx, data.id);
    const beforeClientIds = await getClientIds(tx, data.id);
    await assertPickableClients(tx, clientIds, beforeClientIds);
    if (before.status === "published") {
      assertPublishable(workshopPublishSchema, { ...values, tagIds }, WORKSHOP_FIELD_LABELS);
    }

    await tx
      .update(workshop)
      .set({ ...values, ...updatedByValues(actor.id) })
      .where(eq(workshop.id, data.id));

    await tx.delete(workshopTag).where(eq(workshopTag.workshopId, data.id));
    if (tagIds.length > 0) {
      await tx
        .insert(workshopTag)
        .values(tagIds.map((termId, position) => ({ workshopId: data.id, termId, position })));
    }

    await tx.delete(workshopClient).where(eq(workshopClient.workshopId, data.id));
    if (clientIds.length > 0) {
      await tx
        .insert(workshopClient)
        .values(clientIds.map((clientId, position) => ({ workshopId: data.id, clientId, position })));
    }

    const changes = diffChanges(
      { ...before, tagIds: beforeTagIds, clientIds: beforeClientIds },
      { ...values, tagIds, clientIds }
    );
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

export async function setWorkshopStatus(
  db: DbOrTx,
  actor: Actor,
  data: z.infer<typeof statusInput>
) {
  await db.transaction(async (tx) => {
    const before = await getWorkshopRow(tx, data.id);
    const from: ContentStatus = before.status;
    assertContentTransition(from, data.status);

    if (data.status === "published") {
      const tagIds = await getTagIds(tx, data.id);
      assertPublishable(workshopPublishSchema, { ...before, tagIds }, WORKSHOP_FIELD_LABELS);
    }

    if (data.status !== "published") {
      const [session] = await findUpcomingActiveSessions(tx, data.id);
      if (session) {
        throw new CmsValidationError(
          `This workshop has an upcoming session on ${session.date}. Cancel that session first.`
        );
      }
    }

    // New workshops get a code on create. Older drafts without one get it here.
    const isFirstPublish = data.status === "published" && !before.courseCode;
    const courseCode = isFirstPublish ? await allocateCourseCode(tx) : before.courseCode;
    const slug = draftSlug({ ...before, courseCode }, before.title);
    if (slug !== before.slug) {
      await assertSlugAvailable(tx, {
        table: workshop,
        idColumn: workshop.id,
        slugColumn: workshop.slug,
        slug,
        excludeId: data.id
      });
    }

    await tx
      .update(workshop)
      .set({ status: data.status, courseCode, slug, ...updatedByValues(actor.id) })
      .where(eq(workshop.id, data.id));

    await logActivity(tx, {
      userId: actor.id,
      action: contentStatusAction(from, data.status),
      entityType: ENTITY_TYPE,
      entityId: data.id,
      changes: {
        status: { from, to: data.status },
        ...(isFirstPublish && { courseCode: { from: null, to: courseCode } }),
        ...(slug !== before.slug && { slug: { from: before.slug, to: slug } })
      }
    });
  });
}
