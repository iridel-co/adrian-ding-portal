import { randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("@/features/media/r2", () => ({
  publicMediaUrl: vi.fn((key: string) => `https://media.company.test/${key}`)
}));

import { relations } from "@/db/schema";
import { clientSaveSchema } from "@/features/clients/schemas";
import {
  createClient,
  getWorkshopDefaultClients,
  listClients,
  reorderClients,
  setClientStatus,
  setGroupDefaultClient,
  updateClient
} from "@/features/clients/service";
import { listPublicClients, listPublicIndustries } from "@/features/showcase/public";
import { createWorkshop } from "@/features/workshops/service";

// Explicit opt-in only. Never use DATABASE_URL or the application's DB client.
const isolatedUrl = process.env.CRM_INTEGRATION_DATABASE_URL;
if (isolatedUrl) {
  const url = new URL(isolatedUrl);
  if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/adrian_ding_portal") {
    throw new Error("Use only the local Compose database server at 127.0.0.1:55432/adrian_ding_portal");
  }
}

const SEED_MIGRATION = "20261212101755_seed_client_industries";
const GROUPS = [
  "Multi-nationals",
  "Mega-corporations",
  "Finance",
  "Real Estate Development",
  "Hotels & Resorts",
  "Food & Retail",
  "SMEs & Family Businesses",
  "Schools & Universities",
  "Associations"
];

describe.skipIf(!isolatedUrl)("client logos", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const databaseNames = [`clients_${suffix}`, `clients_seeded_${suffix}`];
  const admin = postgres(isolatedUrl ?? "postgres://unused@127.0.0.1:55432/adrian_ding_portal", { max: 1 });
  const connections: ReturnType<typeof postgres>[] = [];
  const createdDatabases: string[] = [];
  const actor = { id: `staff-${suffix}` };
  let beforeSeedFolder: string | undefined;
  let sql: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let presetSql: ReturnType<typeof postgres>;

  function connect(name: string) {
    const url = new URL(isolatedUrl ?? "");
    url.pathname = `/${name}`;
    const raw = postgres(url.toString(), { max: 4, onnotice: () => {} });
    connections.push(raw);
    return { raw, database: drizzle({ client: raw, relations }) };
  }

  async function addLogo() {
    const [row] = await sql<{ id: string }[]>`insert into media (key, file_name, content_type, size_bytes)
      values (${`logos/${randomUUID()}.png`}, 'logo.png', 'image/png', 100) returning id`;
    return row.id;
  }

  async function groupId(name: string) {
    const [row] = await sql<{ id: string }[]>`select id from taxonomy_term
      where kind = 'client_industry' and name = ${name} and archived_at is null`;
    return row.id;
  }

  async function publishClient(name: string, group: string) {
    const { id } = await createClient(db, actor, { name });
    await updateClient(db, actor, {
      id,
      values: { name, logoMediaId: await addLogo(), industryTermId: await groupId(group), isFeatured: false }
    });
    await setClientStatus(db, actor, { id, status: "published" });
    return id;
  }

  async function defaultFor(group: string) {
    const groupClients = await sql<{ id: string }[]>`select id from client where industry_term_id = ${await groupId(group)}`;
    const groupIds = groupClients.map((row) => row.id);
    return (await getWorkshopDefaultClients(db)).filter((picked) => groupIds.includes(picked.id)).map((picked) => picked.name);
  }

  beforeAll(async () => {
    const migrations = path.resolve("drizzle");
    beforeSeedFolder = await mkdtemp(path.join(tmpdir(), "client-migrations-"));
    for (const name of (await readdir(migrations)).sort()) {
      if (name >= SEED_MIGRATION) continue;
      await mkdir(path.join(beforeSeedFolder, name));
      await cp(path.join(migrations, name), path.join(beforeSeedFolder, name), { recursive: true });
    }

    for (const name of databaseNames) {
      await admin`create database ${admin(name)}`;
      createdDatabases.push(name);
    }

    const main = connect(databaseNames[0]);
    sql = main.raw;
    db = main.database;
    await migrate(db, { migrationsFolder: migrations });
    await sql`insert into "user" (id, name, email, email_verified) values (${actor.id}, 'Synthetic Staff', 'staff@company.test', true)`;

    const preset = connect(databaseNames[1]);
    presetSql = preset.raw;
    await migrate(preset.database, { migrationsFolder: beforeSeedFolder });
    await presetSql`insert into taxonomy_term (kind, name, position) values ('client_industry', 'finance', 40)`;
    await migrate(preset.database, { migrationsFolder: migrations });
    await migrate(preset.database, { migrationsFolder: migrations });
  }, 60_000);

  afterAll(async () => {
    await Promise.all(connections.map((connection) => connection.end()));
    try {
      for (const name of createdDatabases) await admin`drop database ${admin(name)}`;
    } finally {
      await admin.end();
      if (beforeSeedFolder) await rm(beforeSeedFolder, { recursive: true });
    }
  });

  it("seeds the 9 groups in order", async () => {
    expect((await listPublicIndustries(db)).map((group) => group.name)).toEqual(GROUPS);
  });

  it("keeps an existing group and adds only the missing ones", async () => {
    const rows = await presetSql<{ name: string }[]>`select name from taxonomy_term
      where kind = 'client_industry' and archived_at is null order by position, created_at`;
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => row.name.toLowerCase() === "finance")).toEqual([{ name: "finance" }]);
  });

  it("creates a draft at the end of the order and logs it", async () => {
    const first = await createClient(db, actor, { name: "HSBC" });
    const second = await createClient(db, actor, { name: "Unilever" });
    const list = await listClients(db, { status: "active" });
    expect(list.map((item) => item.id).slice(-2)).toEqual([first.id, second.id]);
    expect(list.find((item) => item.id === first.id)).toMatchObject({ status: "draft", logo: null, group: null });
    const [log] = await sql`select action, changes from activity_log where entity_type = 'client' and entity_id = ${first.id}`;
    expect(log).toMatchObject({ action: "create", changes: { name: { from: null, to: "HSBC" } } });
  });

  it("publishes only a client with a name, a logo and a group", async () => {
    const { id } = await createClient(db, actor, { name: "AXA Philippines" });
    await expect(setClientStatus(db, actor, { id, status: "published" })).rejects.toThrow(/Logo.*Group/);

    const values = clientSaveSchema.parse({
      name: "AXA Philippines",
      logoMediaId: await addLogo(),
      industryTermId: await groupId("Finance"),
      isFeatured: true
    });
    await updateClient(db, actor, { id, values });
    await setClientStatus(db, actor, { id, status: "published" });

    const published = await listPublicClients(db, { featured: false });
    expect(published.find((item) => item.id === id)).toMatchObject({
      name: "AXA Philippines",
      industry: { name: "Finance" },
      isFeatured: true
    });

    await expect(updateClient(db, actor, { id, values: { ...values, industryTermId: null } })).rejects.toThrow(/Group/);
  });

  it("rejects a group that is not an active client industry term", async () => {
    const { id } = await createClient(db, actor, { name: "Petron" });
    const [tag] = await sql<{ id: string }[]>`insert into taxonomy_term (kind, name) values ('workshop_tag', 'Leadership') returning id`;
    const values = { name: "Petron", logoMediaId: null, industryTermId: tag.id, isFeatured: false };
    await expect(updateClient(db, actor, { id, values })).rejects.toThrow("Pick a group.");

    const [archived] = await sql<{ id: string }[]>`insert into taxonomy_term (kind, name, archived_at)
      values ('client_industry', 'Old group', now()) returning id`;
    await expect(updateClient(db, actor, { id, values: { ...values, industryTermId: archived.id } })).rejects.toThrow("Pick a group.");
  });

  it("archives instead of deleting and restores as a draft at the end", async () => {
    const { id } = await createClient(db, actor, { name: "Nestle" });
    const values = { name: "Nestle", logoMediaId: await addLogo(), industryTermId: await groupId("Multi-nationals"), isFeatured: false };
    await updateClient(db, actor, { id, values });
    await setClientStatus(db, actor, { id, status: "published" });
    await setClientStatus(db, actor, { id, status: "archived" });

    expect((await listPublicClients(db, { featured: false })).some((item) => item.id === id)).toBe(false);
    expect(await sql`select status from client where id = ${id}`).toEqual([{ status: "archived" }]);

    await setClientStatus(db, actor, { id, status: "draft" });
    const list = await listClients(db, { status: "active" });
    expect(list.at(-1)).toMatchObject({ id, status: "draft" });
  });

  it("uses the saved order on the logo wall", async () => {
    const ids: string[] = [];
    for (const name of ["Toyota", "PLDT"]) {
      const { id } = await createClient(db, actor, { name });
      await updateClient(db, actor, {
        id,
        values: { name, logoMediaId: await addLogo(), industryTermId: await groupId("Mega-corporations"), isFeatured: false }
      });
      await setClientStatus(db, actor, { id, status: "published" });
      ids.push(id);
    }

    const active = (await listClients(db, { status: "active" })).map((item) => item.id);
    const reordered = [ids[1], ids[0], ...active.filter((id) => !ids.includes(id))];
    await reorderClients(db, actor, { ids: reordered });

    const wall = (await listPublicClients(db, { featured: false })).map((item) => item.id).filter((id) => ids.includes(id));
    expect(wall).toEqual([ids[1], ids[0]]);
  });

  it("gives new workshops the group's pick, else its first published client", async () => {
    await publishClient("Shangri-La", "Hotels & Resorts");
    const second = await publishClient("Marriott", "Hotels & Resorts");
    await createClient(db, actor, { name: "Draft Hotel" });
    expect(await defaultFor("Hotels & Resorts")).toEqual(["Shangri-La"]);

    await setGroupDefaultClient(db, actor, { groupId: await groupId("Hotels & Resorts"), clientId: second });
    expect(await defaultFor("Hotels & Resorts")).toEqual(["Marriott"]);

    await setGroupDefaultClient(db, actor, { groupId: await groupId("Hotels & Resorts"), clientId: null });
    expect(await defaultFor("Hotels & Resorts")).toEqual(["Shangri-La"]);
    expect(await sql`select count(*)::int as n from client where is_workshop_default`).toEqual([{ n: 0 }]);
  });

  it("accepts only a published client from the same group as the pick", async () => {
    const elsewhere = await publishClient("Jollibee", "Food & Retail");
    const draft = await createClient(db, actor, { name: "Draft Bank" });
    const finance = await groupId("Finance");
    await expect(setGroupDefaultClient(db, actor, { groupId: finance, clientId: elsewhere })).rejects.toThrow(/published client/);
    await expect(setGroupDefaultClient(db, actor, { groupId: finance, clientId: draft.id })).rejects.toThrow(/published client/);
  });

  it("drops the pick when the client moves to another group", async () => {
    const id = await publishClient("Ayala Land", "Real Estate Development");
    await setGroupDefaultClient(db, actor, { groupId: await groupId("Real Estate Development"), clientId: id });

    const values = { name: "Ayala Land", logoMediaId: await addLogo(), industryTermId: await groupId("Associations"), isFeatured: false };
    await updateClient(db, actor, { id, values });
    expect(await sql`select is_workshop_default from client where id = ${id}`).toEqual([{ is_workshop_default: false }]);
  });

  it("saves the picked clients on a new workshop and refuses archived ones", async () => {
    const kept = await publishClient("Globe", "SMEs & Family Businesses");
    const archived = await publishClient("Old Corp", "SMEs & Family Businesses");
    await setClientStatus(db, actor, { id: archived, status: "archived" });

    const { id } = await createWorkshop(db, actor, { title: "Synthetic workshop", clientIds: [kept] });
    expect(await sql`select client_id, position from workshop_client where workshop_id = ${id}`).toEqual([
      { client_id: kept, position: 0 }
    ]);

    await expect(createWorkshop(db, actor, { title: "Another workshop", clientIds: [archived] })).rejects.toThrow(/archived/);
  });
});
