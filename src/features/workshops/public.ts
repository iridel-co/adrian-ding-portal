import "@tanstack/react-start/server-only";
import { and, asc, eq, getTableColumns, inArray, lte, sql } from "drizzle-orm";

import {
  client,
  media,
  registration,
  registrationBooking,
  taxonomyTerm,
  workshop,
  workshopClient,
  workshopSession,
  workshopTag
} from "@/db/schema";
import type { DbOrTx } from "@/features/shared/db-types";
import { NotFoundError } from "@/features/shared/errors";
import { earlyBirdState, GROUP_DISCOUNT_TIERS } from "@/features/sessions/pricing";
import { toPrice, toPublicMedia } from "@/features/shared/public-api";
import { hasSessionEnded, MANILA_TIME_ZONE, manilaToday } from "@/features/shared/time";
import {
  isNotArchived,
  PUBLIC_SESSION_STATUSES,
  isPublished,
  isRegistrationOpen,
  isUpcomingSession,
  upcomingPublicSessionCondition
} from "@/features/shared/visibility";

type SessionRow = typeof workshopSession.$inferSelect & { reserved: number };

const PUBLIC_GROUP_DISCOUNTS = GROUP_DISCOUNT_TIERS.map(({ id, minApplicants, maxApplicants, percent }) => ({
  id,
  minApplicants,
  maxApplicants,
  percent
}));

function toPublicEarlyBird(session: SessionRow, now: Date) {
  const { earlyBirdPriceCentavos, earlyBirdStartsOn, earlyBirdEndsOn } = session;
  if (earlyBirdPriceCentavos === null || earlyBirdStartsOn === null || earlyBirdEndsOn === null) {
    return null;
  }

  return {
    price: toPrice(earlyBirdPriceCentavos, session.priceNote),
    startsOn: earlyBirdStartsOn,
    endsOn: earlyBirdEndsOn,
    isActive: earlyBirdState(session, now) === "active"
  };
}

export function toPublicSession(session: SessionRow, now: Date = new Date()) {
  return {
    id: session.id,
    date: session.date,
    endDate: session.endDate,
    startTime: session.startTime.slice(0, 5),
    endTime: session.endTime.slice(0, 5),
    timezone: MANILA_TIME_ZONE,
    venueName: session.venueName,
    city: session.city,
    venueMapUrl: session.venueMapUrl,
    registrationCutoffAt: session.registrationCutoffAt?.toISOString() ?? null,
    price: toPrice(session.priceCentavos, session.priceNote),
    earlyBird: toPublicEarlyBird(session, now),
    groupDiscounts: PUBLIC_GROUP_DISCOUNTS,
    capacity: session.capacity,
    seatsLeft: Math.max(session.capacity - session.reserved, 0),
    status: session.status,
    isRegistrationOpen: isRegistrationOpen(session, now)
  };
}

export type PublicSession = ReturnType<typeof toPublicSession>;

/* Upcoming open or closed sessions for each workshop, sorted by start. */
export function groupUpcomingSessions(sessions: SessionRow[], now: Date = new Date()) {
  const byWorkshop = new Map<string, PublicSession[]>();
  const sorted = sessions
    .filter((session) => isUpcomingSession(session, now))
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));

  for (const session of sorted) {
    const list = byWorkshop.get(session.workshopId) ?? [];
    list.push(toPublicSession(session, now));
    byWorkshop.set(session.workshopId, list);
  }
  return byWorkshop;
}

/* The most recent ended open or closed session for each workshop. */
export function findLastSessions(sessions: SessionRow[], now: Date = new Date()) {
  const byWorkshop = new Map<string, PublicSession>();
  const sorted = sessions
    .filter(
      (session) =>
        (PUBLIC_SESSION_STATUSES as readonly string[]).includes(session.status) &&
        hasSessionEnded(session, now)
    )
    .sort((a, b) => `${b.date}T${b.startTime}`.localeCompare(`${a.date}T${a.startTime}`));

  for (const session of sorted) {
    if (!byWorkshop.has(session.workshopId)) {
      byWorkshop.set(session.workshopId, toPublicSession(session, now));
    }
  }
  return byWorkshop;
}

export function findNextSession(sessions: PublicSession[] = []) {
  return sessions.find((session) => session.status === "open") ?? null;
}

async function loadWorkshops(db: DbOrTx, slug?: string) {
  return db
    .select({ workshop, heroMedia: media })
    .from(workshop)
    .leftJoin(media, and(eq(media.id, workshop.heroMediaId), isNotArchived(media.archivedAt)))
    .where(and(isPublished(workshop.status), slug ? eq(workshop.slug, slug) : undefined))
    .orderBy(asc(workshop.title));
}

async function loadTags(db: DbOrTx, workshopIds: string[]) {
  if (workshopIds.length === 0) return new Map<string, string[]>();

  const rows = await db
    .select({ workshopId: workshopTag.workshopId, name: taxonomyTerm.name })
    .from(workshopTag)
    .innerJoin(taxonomyTerm, eq(taxonomyTerm.id, workshopTag.termId))
    .where(
      and(inArray(workshopTag.workshopId, workshopIds), isNotArchived(taxonomyTerm.archivedAt))
    )
    .orderBy(asc(workshopTag.position));

  const byWorkshop = new Map<string, string[]>();
  for (const row of rows) {
    byWorkshop.set(row.workshopId, [...(byWorkshop.get(row.workshopId) ?? []), row.name]);
  }
  return byWorkshop;
}

async function loadClients(db: DbOrTx, workshopId: string) {
  const rows = await db
    .select({ client, logo: media })
    .from(workshopClient)
    .innerJoin(client, eq(client.id, workshopClient.clientId))
    .leftJoin(media, and(eq(media.id, client.logoMediaId), isNotArchived(media.archivedAt)))
    .where(and(eq(workshopClient.workshopId, workshopId), isPublished(client.status)))
    .orderBy(asc(workshopClient.position));

  return rows.map((row) => ({
    id: row.client.id,
    name: row.client.name,
    logo: toPublicMedia(row.logo)
  }));
}

const sessionColumns = {
  ...getTableColumns(workshopSession),
  reserved: sql<number>`(select count(*) from ${registration}
    where ${registration.workshopSessionId} = ${workshopSession.id}
      and ${registration.cancelledAt} is null)
    + (select coalesce(sum(${registrationBooking.participantCount}), 0) from ${registrationBooking}
      where ${registrationBooking.workshopSessionId} = ${workshopSession.id}
        and ${registrationBooking.cancelledAt} is null)`.mapWith(Number)
};

async function loadSessions(db: DbOrTx, workshopIds: string[], now: Date) {
  if (workshopIds.length === 0) return new Map<string, PublicSession[]>();

  const rows = await db
    .select(sessionColumns)
    .from(workshopSession)
    .where(
      and(inArray(workshopSession.workshopId, workshopIds), upcomingPublicSessionCondition(now))
    );

  return groupUpcomingSessions(rows, now);
}

async function loadLastSessions(db: DbOrTx, workshopIds: string[], now: Date) {
  if (workshopIds.length === 0) return new Map<string, PublicSession>();

  const rows = await db
    .select(sessionColumns)
    .from(workshopSession)
    .where(
      and(
        inArray(workshopSession.workshopId, workshopIds),
        inArray(workshopSession.status, PUBLIC_SESSION_STATUSES),
        lte(workshopSession.endDate, manilaToday(now))
      )
    );

  return findLastSessions(rows, now);
}

type ListFilters = {
  tag?: string;
  upcoming: boolean;
  past?: boolean;
};

export async function listPublicWorkshops(db: DbOrTx, filters: ListFilters) {
  const now = new Date();
  const rows = await loadWorkshops(db);
  const ids = rows.map((row) => row.workshop.id);
  const [tags, sessions, lastSessions] = await Promise.all([
    loadTags(db, ids),
    loadSessions(db, ids, now),
    loadLastSessions(db, ids, now)
  ]);
  const tagFilter = filters.tag?.toLowerCase();

  const items = rows.map(({ workshop: row, heroMedia }) => ({
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    heroImage: toPublicMedia(heroMedia),
    tags: tags.get(row.id) ?? [],
    defaultPrice: toPrice(row.defaultPriceCentavos, row.defaultPriceNote),
    nextSession: findNextSession(sessions.get(row.id)),
    lastSession: lastSessions.get(row.id) ?? null
  }));

  const filtered = items
    .filter((item) => !tagFilter || item.tags.some((tag) => tag.toLowerCase() === tagFilter))
    .filter((item) => !filters.upcoming || item.nextSession !== null)
    .filter((item) => !filters.past || item.lastSession !== null);

  if (filters.past) {
    return filtered.sort((a, b) => compareSessionStart(b.lastSession, a.lastSession));
  }

  return filtered.sort((a, b) => {
    if (a.nextSession && b.nextSession)
      return a.nextSession.date.localeCompare(b.nextSession.date);
    if (a.nextSession) return -1;
    if (b.nextSession) return 1;
    return a.title.localeCompare(b.title);
  });
}

function compareSessionStart(a: PublicSession | null, b: PublicSession | null) {
  return `${a?.date ?? ""}T${a?.startTime ?? ""}`.localeCompare(
    `${b?.date ?? ""}T${b?.startTime ?? ""}`
  );
}

export async function getPublicWorkshopBySlug(db: DbOrTx, slug: string) {
  const now = new Date();
  const [found] = await loadWorkshops(db, slug);
  if (!found) throw new NotFoundError("Workshop not found.");

  const { workshop: row, heroMedia } = found;
  const [tags, sessions, clients] = await Promise.all([
    loadTags(db, [row.id]),
    loadSessions(db, [row.id], now),
    loadClients(db, row.id)
  ]);

  return {
    slug: row.slug,
    courseCode: row.courseCode,
    title: row.title,
    summary: row.summary,
    problem: row.problem,
    intro: row.intro,
    audience: row.audience,
    format: row.format,
    heroImage: toPublicMedia(heroMedia),
    primerVideoUrl: row.primerVideoUrl,
    primerBlurb: "",
    defaultVenue: {
      name: row.defaultVenueName,
      city: row.defaultCity,
      mapUrl: row.defaultVenueMapUrl
    },
    defaultPrice: toPrice(row.defaultPriceCentavos, row.defaultPriceNote),
    defaultCapacity: row.defaultCapacity,
    outcomes: row.outcomes,
    curriculum: row.curriculum,
    inclusions: row.inclusions,
    whatToExpect: row.whatToExpect,
    tags: tags.get(row.id) ?? [],
    clients,
    sessions: sessions.get(row.id) ?? []
  };
}
