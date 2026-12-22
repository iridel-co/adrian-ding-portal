import { randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { z } from "zod";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";

vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("@/db", () => ({ getDb: vi.fn() }));
vi.mock("@/features/media/r2", () => ({
  publicMediaUrl: vi.fn((key: string) => `https://media.company.test/${key}`),
  readPaymentQr: vi.fn(async () => ({ filename: "payment-qr.png", content: "synthetic-base64", contentType: "image/png" }))
}));
import { getDb } from "@/db";
import { handleRegistration } from "./registration-intake";
import { updateSession, setSessionStatus } from "@/features/sessions/service";
import { sessionSaveSchema } from "@/features/sessions/schemas";
import { getPublicWorkshopBySlug, listPublicWorkshops } from "@/features/workshops/public";
import { readPaymentQr } from "@/features/media/r2";
import { queueOverdueInquiries, runCorporateScheduler } from "./scheduler";
import { relations, registration, workshop, workshopSession } from "@/db/schema";
import { allocateRegistrationReference } from "./registration-reference";
import { allocateCourseCode } from "@/features/workshops/course-code";
import { createWorkshop, updateWorkshop } from "@/features/workshops/service";
import { workshopSaveSchema } from "@/features/workshops/schemas";
import { acceptRegistration as saveRegistrationIntake } from "./registration-service";
import { registrationSchema } from "./schemas";
import { acceptGroupRegistration } from "./group-registration-service";
import { groupRegistrationContractSchema } from "./registration-pricing";
import { changeGroupRegistration, groupRegistrationDetail, listGroupRegistrations, replaceGroupParticipant } from "./group-registration-staff";
import { acceptCorporateInquiry } from "./service";
import { corporateInquirySchema } from "./schemas";
import { corporateInquiryV2Schema, inquiryContactSchema } from "./schemas";
import { addInquiryContact, editInquiryContact } from "./inquiry-contacts";
import { sendEmailJob, type EmailTransport } from "./email";
import { changeInquiry, inquiryDetail, listInquiries, recordInquiryMilestone, retryInquiryEmail } from "./staff";
import { inquiryListSchema, inquiryPageSchema, inquiryTransitionSchema } from "./schemas";
import { changeRegistration as saveRegistrationChange, listRegistrations, listRegistrationSessions, registrationDetail,
  registrationSessionDetail, retryRegistrationEmail } from "./registration-staff";
import { RegistrationAction, groupRegistrationActionSchema, groupRegistrationListSchema, registrationActionSchema, registrationDetailSchema, registrationListSchema, registrationSessionListSchema } from "./registration-staff-schemas";
import { authorizePortalUser, type PortalActor } from "@/lib/access";
import { getCrmContactSettings, readCrmContactOverrides, saveCrmContactSettings } from "./contact-settings";
import { activatePaymentAccount, archivePaymentAccount, createPaymentAccount, deactivatePaymentAccount,
  listPaymentAccounts, makePrimaryPaymentAccount, restorePaymentAccount, setPaymentSelection, updatePaymentAccount } from "./payment-accounts";
import { paymentAccountListInput } from "./payment-accounts-schemas";
import { getCorporateMailConfig, getRegistrationMailConfig } from "./config";

// Explicit opt-in only. Never use DATABASE_URL or the application's DB client.
const isolatedUrl = process.env.CRM_INTEGRATION_DATABASE_URL;
if (isolatedUrl) {
  const url = new URL(isolatedUrl);
  if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/adrian_ding_portal") {
    throw new Error("Use only the local Compose database server at 127.0.0.1:55432/adrian_ding_portal");
  }
}

describe.skipIf(!isolatedUrl)("CRM database foundation", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const databaseNames = [`corp_clean_${suffix}`, `corp_baseline_${suffix}`, `workshop_baseline_${suffix}`];
  const admin = postgres(isolatedUrl ?? "postgres://unused@127.0.0.1:55432/adrian_ding_portal", { max: 1 });
  const clients: ReturnType<typeof postgres>[] = [];
  let sql: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let baselineFolder: string | undefined;
  let corporateFolder: string | undefined;
  let paymentFolder: string | undefined;
  const createdDatabases: string[] = [];
  const actor: PortalActor = { id: `staff-${suffix}`, name: "Synthetic Staff", email: "staff@company.test", role: "staff" };
  const config = { EMAIL_FROM: "Test <test@example.invalid>", EMAIL_REPLY_TO: "sales@example.invalid",
    CORPORATE_INQUIRY_RECIPIENTS: ["primary@example.invalid", "secondary@example.invalid"] };
  const registrationConfig = { EMAIL_FROM: "Team <registrations@company.test>", EMAIL_REPLY_TO: "registrations@company.test",
    REGISTRATION_PAYMENT_ACCOUNT_ID: randomUUID(), REGISTRATION_EMAIL_ENABLED: false, RESEND_API_KEY: "" };
  function changeRegistration(database: Parameters<typeof saveRegistrationChange>[0], actor: PortalActor,
    input: Parameters<typeof saveRegistrationChange>[2]) {
    return saveRegistrationChange(database, actor, input, registrationConfig);
  }
  const qrMediaId = randomUUID();
  async function acceptRegistration(database: Parameters<typeof saveRegistrationIntake>[0], data: Parameters<typeof saveRegistrationIntake>[1],
    key: string, instant?: Date) {
    return (await saveRegistrationIntake(database, data, key, registrationConfig, instant)).response;
  }
  const now = new Date("2026-10-16T10:00:00+08:00");
  const input = () => corporateInquirySchema.parse({ fullName: "Synthetic Lead", email: `${randomUUID()}@example.invalid`,
    phone: "+63 917 123 4567", consent: true, company: "Synthetic Company", role: "HR Manager", program: "Leadership",
    attendees: "16 to 30", targetDateFrom: "2027-01-12", targetDateTo: "2027-01-14", venue: "Our office", context: "<script>test</script>" });
  const deliveryConfig = { ...config, EMAIL_FROM: "Test <test@company.test>", EMAIL_REPLY_TO: "sales@company.test",
    CORPORATE_INQUIRY_RECIPIENTS: ["primary@company.test", "secondary@company.test"],
    CORPORATE_TEAM_PHONE: "+639171234567", CORPORATE_CREDIBILITY_LINE: "Synthetic approved wording" };
  const deliveryInput = () => ({ ...input(), email: `${randomUUID()}@company.test` });
  const code = (error: unknown) => {
    const failure = error as { code?: string; cause?: { code?: string } };
    return failure.code ?? failure.cause?.code;
  };

  beforeAll(async () => {
    baselineFolder = await mkdtemp(path.join(tmpdir(), "corporate-migrations-"));
    paymentFolder = await mkdtemp(path.join(tmpdir(), "payment-migrations-"));
    corporateFolder = await mkdtemp(path.join(tmpdir(), "workshop-migrations-"));
    const migrations = path.resolve("drizzle");
    const migrationNames = (await readdir(migrations)).sort();
    for (const name of migrationNames) {
      for (const [folder, cutoff] of [[baselineFolder, "20261013135747"], [corporateFolder, "20261016132854"], [paymentFolder, "20261209103654"]]) {
        if (name >= cutoff!) continue;
        const destination = path.join(folder!, name);
        await mkdir(destination);
        await cp(path.join(migrations, name), destination, { recursive: true });
      }
    }
    for (const [index, name] of databaseNames.entries()) {
      await admin`create database ${admin(name)}`;
      createdDatabases.push(name);
      const url = new URL(isolatedUrl!);
      url.pathname = `/${name}`;
      // Raw checks and Drizzle use separate clients because of JSON serializers.
      const raw = postgres(url.toString(), { max: 2, onnotice: () => {} });
      const client = postgres(url.toString(), { max: 8, onnotice: () => {} });
      clients.push(raw, client);
      const database = drizzle({ client, relations });
      if (index === 1) {
        await migrate(database, { migrationsFolder: baselineFolder });
        expect((await raw`select to_regclass('public.corporate_inquiry') as table_name`)[0].table_name).toBeNull();
        await raw`insert into workshop (slug, title) values ('corporate-migration-sentinel', 'Preserved workshop')`;
      }
      const sentinelKey = randomUUID();
      let savedInquiry: { id: string } | undefined;
      let savedJob: { id: string } | undefined;
      if (index === 2) {
        await migrate(database, { migrationsFolder: corporateFolder });
        [savedInquiry] = await raw<{ id: string }[]>`insert into corporate_inquiry
          (full_name, email, phone, idempotency_key, payload_hash, company, role, program, attendees,
            target_date, venue, sla_due_at)
          values ('Preserved Lead', 'preserved@example.invalid', '09171234567', ${sentinelKey}, ${"a".repeat(64)},
            'Preserved Company', 'HR', 'Leadership', '10', 'Next year', 'Office', now() + interval '2 days') returning *`;
        [savedJob] = await raw<{ id: string }[]>`insert into crm_email_job (corporate_inquiry_id, kind, payload)
          values (${savedInquiry!.id}, 'corporate_acknowledgment', '{"subject":"Preserved snapshot"}'::jsonb) returning *`;
        await raw`insert into crm_submission_key (key, payload_hash, corporate_inquiry_id)
          values (${sentinelKey}, ${"a".repeat(64)}, ${savedInquiry!.id})`;
      }
      const migratedAccountId = randomUUID();
      if (index === 1) {
        await migrate(database, { migrationsFolder: paymentFolder });
        await raw`insert into payment_account (id, method, provider_name, account_name, account_number, is_active)
          values (${migratedAccountId}, 'bank', 'Preserved bank', 'Preserved team', '1234567890', true)`;
      }
      if (index === 2) {
        await raw`insert into corporate_inquiry
          (full_name, email, phone, idempotency_key, payload_hash, company, role, program, attendees,
            target_date, venue, sla_due_at, status, contacted_at, proposal_sent_at, estimated_value_centavos, closed_at)
          select 'Fixture', 'fixture@example.invalid', '09171234567', gen_random_uuid(), repeat('b', 64),
            stage, 'HR', 'Leadership', '10', 'Next year', 'Office', now() + interval '2 days',
            stage::corporate_inquiry_status, now(),
            case when stage <> 'CONTACTED' then now() end,
            case when stage <> 'CONTACTED' then 12345 end,
            case when stage = 'WON' then now() end
          from unnest(array['CONTACTED', 'PROPOSAL_SENT', 'WON']) as stage`;
        const fixturesBefore = await raw`select * from corporate_inquiry order by id`;
        await migrate(database, { migrationsFolder: migrations });
        const mapped = await raw`select * from corporate_inquiry order by id`;
        const mapping: Record<string, string> = { NEW: 'INQUIRY', CONTACTED: 'INQUIRY', PROPOSAL_SENT: 'TENTATIVE', WON: 'DEFINITE' };
        expect(mapped).toEqual(fixturesBefore.map(row => ({ ...row, status: mapping[row.status], programs: null, duration: null })));
      } else {
        await migrate(database, { migrationsFolder: migrations });
      }
      await migrate(database, { migrationsFolder: migrations });
      const [ledger] = await raw`select count(*)::int as count from drizzle.__drizzle_migrations`;
      expect(ledger.count).toBe(migrationNames.length);
      expect((await raw`select to_regclass('public.registration') as table_name`)[0].table_name).toBe("registration");
      expect(await raw`select typname from pg_type where typname = 'registration_payment_status'`).toHaveLength(0);
      const [column] = await raw`select data_type, column_default, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'registration' and column_name = 'is_paid'`;
      expect(column).toMatchObject({ data_type: 'boolean', column_default: 'false', is_nullable: 'NO' });
      expect(await raw`select column_name from information_schema.columns where table_schema = 'public'
        and table_name = 'registration' and column_name = 'payment_status'`).toHaveLength(0);
      if (index === 1) {
        expect((await raw`select title from workshop where slug = 'corporate-migration-sentinel'`)[0].title).toBe("Preserved workshop");
        expect((await raw`select is_active, is_primary from payment_account where id = ${migratedAccountId}`)[0])
          .toEqual({ is_active: true, is_primary: true });
      } else if (index === 2) {
        expect((await raw`select * from corporate_inquiry where id = ${savedInquiry!.id}`)[0]).toEqual({ ...savedInquiry, status: "INQUIRY", programs: null, duration: null });
        expect((await raw`select * from crm_email_job where id = ${savedJob!.id}`)[0]).toEqual({
          ...savedJob, registration_id: null, registration_booking_id: null
        });
        expect((await raw`select * from crm_submission_key where key = ${sentinelKey}`)[0])
          .toMatchObject({ corporate_inquiry_id: savedInquiry!.id, registration_id: null, payload_hash: "a".repeat(64) });
      } else { sql = raw; db = database; }
    }
    await sql`insert into media (id, key, file_name, content_type, size_bytes)
      values (${qrMediaId}, 'media/synthetic-payment-qr.png', 'qr.png', 'image/png', 8)`;
    await sql`insert into payment_account (id, method, provider_name, account_name, account_number, qr_media_id, is_active, is_primary)
      values (${registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID}, 'bank', 'Synthetic Bank', 'Synthetic Team', '1234567890', ${qrMediaId}, true, true)`;
    await sql`insert into "user" (id, name, email, email_verified) values (${actor.id}, ${actor.name}, ${actor.email}, true)`;
    await sql`insert into account (id, account_id, provider_id, user_id, updated_at) values (${`google-${suffix}`}, ${`google-${suffix}`}, 'google', ${actor.id}, now())`;
  }, 30000);

  afterAll(async () => {
    await Promise.all(clients.map(client => client.end()));
    try {
      for (const name of createdDatabases) await admin`drop database ${admin(name)}`;
    } finally {
      await admin.end();
      if (baselineFolder) await rm(baselineFolder, { recursive: true });
      if (corporateFolder) await rm(corporateFolder, { recursive: true });
      if (paymentFolder) await rm(paymentFolder, { recursive: true });
    }
  });

  it("sorts every CRM column before pagination, with stable ties and active filters", async () => {
    const assertPages = async <T extends { id: string }>(
      read: (extra: Record<string, unknown>) => Promise<{ items: T[]; hasMore: boolean }>,
      sorts: string[], value: (row: T, key: string) => string | number
    ) => {
      const all = await read({ limit: 100 });
      expect(all.hasMore).toBe(false);
      for (const sort of sorts) for (const direction of ["asc", "desc"]) {
        const expected = [...all.items].sort((a, b) => {
          const left = value(a, sort), right = value(b, sort);
          const comparison = left < right ? -1 : left > right ? 1 : 0;
          return (direction === "asc" ? comparison : -comparison) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
        });
        const pages: T[] = [];
        for (let offset = 0; offset < expected.length; offset += 2) {
          const page = await read({ sort, direction, limit: 2, offset });
          expect(page.hasMore).toBe(offset + 2 < expected.length);
          pages.push(...page.items);
        }
        expect(pages.map(row => row.id)).toEqual(expected.map(row => row.id));
      }
    };
    const marker = `Sorting-${suffix}`;
    for (const [index, name] of ["Zulu", "alpha", "Mike", "alpha"].entries()) {
      const saved = await savedInquiry({ ...input(), company: `${marker} ${name}`, program: name });
      await sql`update corporate_inquiry set created_at = now() - ${index}::int * interval '1 day',
        sla_due_at = now() + ${index + 1}::int * interval '1 day' where id = ${saved.id}`;
      if (index === 1) await changeInquiry(db, saved.id, actor, transition("INQUIRY", "TENTATIVE"));
      if (index === 2) await changeInquiry(db, saved.id, actor, transition("INQUIRY", "SPAM"));
    }
    await assertPages(extra => listInquiries(db, inquiryListSchema.parse({ search: marker, status: "non-spam", ...extra })),
      ["company", "program", "status", "createdAt", "slaDueAt"], (row, key) =>
        ({ company: row.company.toLowerCase(), program: row.program.toLowerCase(), status: row.status.toLowerCase(),
          createdAt: row.createdAt.getTime(), slaDueAt: row.slaDueAt.getTime() } as Record<string, string | number>)[key]!);

    const fixture = await workshopFixture();
    for (const [index, name] of ["Zulu", "alpha", "Mike", "alpha"].entries()) {
      const row = await saveRegistration(fixture.sessions[0], fixture.courseCode, { fullName: name,
        priceCentavos: [10000, 20000, 3000, 20000][index], createdAt: new Date(now.getTime() + index * 60000) });
      if (index === 1) await changeRegistration(db, actor, staffInput({ ...row, updated_at: row.updatedAt }, RegistrationAction.MarkPaid));
      if (index === 2) await changeRegistration(db, actor, staffInput({ ...row, updated_at: row.updatedAt }, RegistrationAction.Cancel));
    }
    await assertPages(extra => listRegistrations(db, registrationListSchema.parse({ workshopSessionId: fixture.sessions[0], filter: "all", ...extra })),
      ["fullName", "status", "priceCentavos", "createdAt"], (row, key) => key === "status"
        ? row.cancelledAt ? "Cancelled" : row.isPaid ? "Paid" : "Unpaid"
        : key === "createdAt" ? row.createdAt.getTime() : key === "fullName" ? row.fullName.toLowerCase() : row.priceCentavos);
    const active = await listRegistrations(db, registrationListSchema.parse({ workshopSessionId: fixture.sessions[0], sort: "fullName", direction: "asc" }));
    expect(active.items.map(row => row.fullName)).toEqual(["alpha", "alpha", "Zulu"]);
    await sql`update workshop_session set status = 'open' where id = ${fixture.sessions[0]}`;

    for (const [index, name] of ["Zulu", "alpha"].entries()) {
      const other = await workshopFixture();
      await sql`update workshop set title = ${name} where id = ${other.courseId}`;
      await sql`update workshop_session set venue_name = ${name} where workshop_id = ${other.courseId}`;
      for (let count = 0; count < (index ? 10 : 2); count++) {
        const row = await saveRegistration(other.sessions[0], other.courseCode);
        if (count < index + 1) await changeRegistration(db, actor, staffInput({ ...row, updated_at: row.updatedAt }, RegistrationAction.MarkPaid));
      }
      await sql`update workshop_session set status = ${index ? "cancelled" : "draft"} where id = ${other.sessions[0]}`;
      await sql`update workshop_session set status = 'closed' where id = ${other.sessions[1]}`;
    }
    await assertPages(extra => listRegistrationSessions(db, registrationSessionListSchema.parse({ when: "all", ...extra })),
      ["workshopTitle", "status", "date", "venueName", "reserved", "paid"], (row, key) => ({ status: ["open", "draft", "cancelled", "closed"].indexOf(row.status), reserved: row.counts.reserved, paid: row.counts.paid, workshopTitle: row.workshopTitle.toLowerCase(),
          date: row.date, venueName: (row.venueName || "Venue not set").toLowerCase() } as Record<string, string | number>)[key]!);
    const defaultPage = await listRegistrationSessions(db, registrationSessionListSchema.parse({ when: "all", limit: 100 }));
    const ranks = defaultPage.items.map(row => ["open", "draft", "cancelled", "closed"].indexOf(row.status));
    expect(new Set(ranks).size).toBe(4);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it("extends mail kinds and still requires exactly one matching owner", async () => {
    const kinds = await sql`select enumlabel from pg_enum where enumtypid = 'crm_email_kind'::regtype order by enumsortorder`;
    expect(kinds.map(row => row.enumlabel)).toEqual(["corporate_acknowledgment", "corporate_notification", "corporate_overdue",
      "payment_instructions", "payment_acknowledgment"]);
    const columns = await sql`select column_name from information_schema.columns
      where table_name in ('crm_email_job', 'crm_submission_key') and column_name = 'registration_id'`;
    expect(columns).toHaveLength(2);
    await expect(sql`insert into crm_email_job (kind, payload) values ('corporate_notification', '{}'::jsonb)`)
      .rejects.toSatisfy(error => code(error) === "23514");
    await expect(sql`insert into crm_submission_key (key, payload_hash) values (${randomUUID()}, ${"a".repeat(64)})`)
      .rejects.toSatisfy(error => code(error) === "23514");
  });

  it("saves an inquiry, its deadline, receipt and email snapshots atomically", async () => {
    const answers = input();
    const key = randomUUID();
    const ids = await acceptCorporateInquiry(db, answers, key, config, now);
    expect(ids).toHaveLength(2);
    const [row] = await sql`select * from corporate_inquiry where idempotency_key = ${key}`;
    expect(row.status).toBe("INQUIRY");
    expect(row.sla_due_at.toISOString()).toBe(new Date("2026-10-20T10:00:00+08:00").toISOString());
    expect(row).not.toHaveProperty("consent_at");
    expect(row.created_at.toISOString()).toBe(now.toISOString());
    expect(row.email).toBe(answers.email);
    expect(row.context).toBe(answers.context);
    expect(row.target_date_from.toISOString().slice(0, 10)).toBe("2027-01-12");
    expect(row.target_date_to.toISOString().slice(0, 10)).toBe("2027-01-14");
    expect(row.target_date).toBeNull();
    const jobs = await sql`select * from crm_email_job where corporate_inquiry_id = ${row.id}`;
    expect(jobs.map(job => job.kind).sort()).toEqual(["corporate_acknowledgment", "corporate_notification"]);
    expect(jobs.every(job => job.state === "pending" && job.attempt_count === 0)).toBe(true);
    expect(jobs.find(job => job.kind === "corporate_notification")!.payload.html).toContain("&lt;script&gt;");
    expect((await sql`select corporate_inquiry_id from crm_submission_key where key = ${key}`)[0].corporate_inquiry_id).toBe(row.id);
  });

  it("serializes concurrent retries, rejects changed answers, and permits a new intended inquiry", async () => {
    const answers = input();
    const key = randomUUID();
    const attempts = await Promise.all([0, 1].map(() => acceptCorporateInquiry(db, answers, key, config, now)));
    expect(attempts.map(ids => ids.length).sort()).toEqual([0, 2]);
    expect((await sql`select id from corporate_inquiry where email = ${answers.email}`)).toHaveLength(1);
    await expect(acceptCorporateInquiry(db, { ...answers, company: "Changed" }, key, config, now))
      .rejects.toMatchObject({ status: 409, code: "idempotency_key_mismatch" });
    expect(await acceptCorporateInquiry(db, answers, randomUUID(), config, now)).toHaveLength(2);
  });

  it("rolls back the inquiry and first email when storing the second email fails", async () => {
    const answers = input();
    const key = randomUUID();
    await sql`alter table crm_email_job add constraint corporate_test_reject_notification check (kind <> 'corporate_notification') not valid`;
    try {
      await expect(acceptCorporateInquiry(db, answers, key, config, now)).rejects.toSatisfy(error => code(error) === "23514");
      expect(await sql`select id from corporate_inquiry where email = ${answers.email}`).toHaveLength(0);
      expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
    } finally {
      await sql`alter table crm_email_job drop constraint corporate_test_reject_notification`;
    }
  });

  it("enforces the new terminal and loss fields in the database", async () => {
    const key = randomUUID();
    await acceptCorporateInquiry(db, input(), key, config, now);
    const [row] = await sql`select id from corporate_inquiry where idempotency_key = ${key}`;
    await expect(sql`update corporate_inquiry set status = 'LOST', closed_at = now() where id = ${row.id}`).rejects.toSatisfy(error => code(error) === "23514");
    await expect(sql`update corporate_inquiry set target_date_to = '2027-01-11' where id = ${row.id}`).rejects.toSatisfy(error => code(error) === "23514");
    await sql`update corporate_inquiry set status = 'TENTATIVE' where id = ${row.id}`;
    await expect(sql`update corporate_inquiry set estimated_value_centavos = -1 where id = ${row.id}`).rejects.toSatisfy(error => code(error) === "23514");
    await sql`update corporate_inquiry set status = 'DEFINITE', closed_at = now() where id = ${row.id}`;
    expect((await sql`select status from corporate_inquiry where id = ${row.id}`)[0].status).toBe("DEFINITE");
  });

  it("claims delivery once and retries the original saved message and identity after failure", async () => {
    const [ack, notice] = await acceptCorporateInquiry(db, deliveryInput(), randomUUID(), deliveryConfig);
    const capture = vi.fn<EmailTransport>(async (_payload, id) => ({ id: `captured-${id}` }));
    await Promise.all([sendEmailJob(db, ack, "unused", capture), sendEmailJob(db, ack, "unused", capture)]);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0][0].to).toHaveLength(1);
    expect(capture.mock.calls[0][1]).toBe(ack);
    expect((await sql`select state from crm_email_job where id = ${ack}`)[0].state).toBe("sent");
    const [original] = await sql`select id, corporate_inquiry_id, kind, payload, created_at from crm_email_job where id = ${notice}`;
    const fail = vi.fn<EmailTransport>(async () => { throw new Error("private provider details"); });
    await sendEmailJob(db, notice, "unused", fail);
    expect(fail.mock.calls[0]).toEqual([original.payload, original.id]);
    const [failed] = await sql`select * from crm_email_job where id = ${notice}`;
    expect(failed.state).toBe("failed");
    expect(failed.last_error_code).toBe("provider_request_failed");
    expect(failed.lease_expires_at).toBeNull();
    await sql`update corporate_inquiry set company = 'Changed after submission' where id = ${original.corporate_inquiry_id}`;
    await sendEmailJob(db, notice, "unused", capture);
    expect(capture.mock.calls[1]).toEqual(fail.mock.calls[0]);
    const [retried] = await sql`select id, corporate_inquiry_id, kind, payload, created_at from crm_email_job where id = ${notice}`;
    expect(retried).toEqual(original);
    expect(capture.mock.calls[1][0].to).toEqual(deliveryConfig.CORPORATE_INQUIRY_RECIPIENTS);
    expect(capture.mock.calls[1][1]).toBe(notice);
    expect((await sql`select attempt_count from crm_email_job where id = ${notice}`)[0].attempt_count).toBe(2);
  });

  it("recovers expired leases with the same key and stops retries after the provider window", async () => {
    const [recoverable, expired] = await acceptCorporateInquiry(db, deliveryInput(), randomUUID(), deliveryConfig);
    for (const id of [recoverable, expired]) {
      await sql`update crm_email_job set state = 'sending', attempt_count = 1,
        first_attempt_at = now() - interval '1 hour', last_attempt_at = now() - interval '1 hour',
        lease_expires_at = now() - interval '1 minute' where id = ${id}`;
    }
    await sql`update crm_email_job set first_attempt_at = now() - interval '25 hours' where id = ${expired}`;
    const capture = vi.fn<EmailTransport>(async (_payload, id) => ({ id: `captured-${id}` }));
    await sendEmailJob(db, recoverable, "unused", capture);
    await sendEmailJob(db, expired, "unused", capture);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0][1]).toBe(recoverable);
    expect((await sql`select state from crm_email_job where id = ${expired}`)[0].state).toBe("needs_reconciliation");
  });

  const savedInquiry = async (answers = input(), mail = config) => {
    const key = randomUUID();
    const jobs = await acceptCorporateInquiry(db, answers, key, mail);
    const [row] = await sql`select id from corporate_inquiry where idempotency_key = ${key}`;
    return { id: row.id as string, jobs };
  };
  const transition = (expectedStatus: string, status: string, extra = {}) => inquiryTransitionSchema.parse({ expectedStatus, status, ...extra });

  it("stores v2 contactless inquiries, preserves retry keys and adds independently audited contacts without mail", async () => {
    const { fullName: _name, email: _email, phone: _phone, program: _program, targetDateText: _targetDateText, ...training } = input();
    const answers = corporateInquiryV2Schema.parse({ ...training, schemaVersion: 2, programs: ["Leadership", "Coaching"], duration: "pocket" });
    const key = randomUUID();
    const jobs = await acceptCorporateInquiry(db, answers, key, config);
    expect(jobs).toHaveLength(1);
    const [before] = await sql`select * from corporate_inquiry where idempotency_key = ${key}`;
    expect(before).toMatchObject({ full_name: null, email: null, phone: null, programs: ["Leadership", "Coaching"], duration: "pocket" });
    expect(await acceptCorporateInquiry(db, answers, key, config)).toEqual([]);
    await expect(acceptCorporateInquiry(db, { ...answers, duration: "full_day" }, key, config)).rejects.toMatchObject({ code: "idempotency_key_mismatch" });
    await sql`update corporate_inquiry set created_at = now() - interval '7 days', sla_due_at = now() - interval '5 days' where id = ${before.id}`;
    await queueOverdueInquiries(db, schedulerConfig);
    expect(await sql`select id from crm_email_job where corporate_inquiry_id = ${before.id} and kind = 'corporate_overdue'`).toHaveLength(0);
    const [snapshot] = await sql`select payload from crm_email_job where id = ${jobs[0]}`;
    const contact = await addInquiryContact(db, before.id, actor, inquiryContactSchema.parse({ name: "New Person", email: " NEW@COMPANY.TEST " }));
    const detail = await inquiryDetail(db, before.id, inquiryPageSchema.parse({}));
    expect(detail.contacts.map(row => row.id)).toEqual([contact.id]);
    expect(detail.history[0].changes.contactAdded?.to).toMatchObject({ name: "New Person", email: "new@company.test" });
    expect(detail.history[0].changes.actor?.to?.id).toBe(actor.id);
    expect(detail.hasContactRoute).toBe(true);
    expect(detail.email).toBeNull();
    expect(await sql`select payload from crm_email_job where id = ${jobs[0]}`).toEqual([snapshot]);
    expect(await sql`select id from crm_email_job where corporate_inquiry_id = ${before.id}`).toHaveLength(1);
    const other = await savedInquiry();
    expect((await inquiryDetail(db, other.id, inquiryPageSchema.parse({}))).contacts).toHaveLength(0);
    await expect(addInquiryContact(db, randomUUID(), actor, inquiryContactSchema.parse({ name: "Missing" }))).rejects.toMatchObject({ code: "inquiry_not_found" });
  });

  it("rolls back contact additions when their audit entry fails", async () => {
    const { id } = await savedInquiry();
    await sql`alter table activity_log add constraint contact_test_reject_audit check (entity_type <> 'corporate_inquiry') not valid`;
    try {
      await expect(addInquiryContact(db, id, actor, inquiryContactSchema.parse({ name: "Rollback Person" }))).rejects.toSatisfy(error => code(error) === "23514");
      expect((await inquiryDetail(db, id, inquiryPageSchema.parse({}))).contacts).toHaveLength(0);
    } finally { await sql`alter table activity_log drop constraint contact_test_reject_audit`; }
  });

  it("audits contact edits, prevents cross-inquiry and stale updates, and preserves submission/mail snapshots", async () => {
    const { id, jobs } = await savedInquiry();
    const other = await savedInquiry();
    const contact = await addInquiryContact(db, id, actor, inquiryContactSchema.parse({ name: "Original Person", email: "original@company.test" }));
    const [submission] = await sql`select * from corporate_inquiry where id = ${id}`;
    const mail = await sql`select * from crm_email_job where corporate_inquiry_id = ${id} order by id`;
    const expected = { name: contact.name, email: contact.email, phone: contact.phone };
    const edit = { inquiryId: id, contactId: contact.id, name: "Updated Person", email: null, phone: "+639171234567", expected };
    await expect(editInquiryContact(db, actor, { ...edit, inquiryId: other.id })).rejects.toMatchObject({ code: "inquiry_contact_not_found" });
    const after = await editInquiryContact(db, actor, edit);
    expect(after).toMatchObject({ name: "Updated Person", email: null, phone: "+639171234567", createdAt: contact.createdAt, createdBy: contact.createdBy });
    await expect(editInquiryContact(db, actor, { ...edit, name: "Stale Writer" })).rejects.toMatchObject({ status: 409, code: "inquiry_contact_changed" });
    const detail = await inquiryDetail(db, id, inquiryPageSchema.parse({}));
    expect(detail.history[0].changes.contactEdited).toMatchObject({ from: expected, to: { name: "Updated Person", email: null, phone: "+639171234567" } });
    expect(detail.history[0].changes.actor?.to?.id).toBe(actor.id);
    const unchanged = { name: after.name, email: after.email, phone: after.phone };
    await editInquiryContact(db, actor, { ...edit, expected: unchanged });
    expect((await inquiryDetail(db, id, inquiryPageSchema.parse({}))).history).toHaveLength(2);
    expect((await sql`select * from corporate_inquiry where id = ${id}`)[0]).toEqual(submission);
    expect(await sql`select * from crm_email_job where corporate_inquiry_id = ${id} order by id`).toEqual(mail);
    expect(jobs).toHaveLength(2);
  });

  it("rolls back contact edits when saving history fails", async () => {
    const { id } = await savedInquiry();
    const contact = await addInquiryContact(db, id, actor, inquiryContactSchema.parse({ name: "Original Person" }));
    await sql`alter table activity_log add constraint contact_edit_reject_audit check (entity_type <> 'corporate_inquiry') not valid`;
    try {
      await expect(editInquiryContact(db, actor, { inquiryId: id, contactId: contact.id, name: "Changed Person", email: null, phone: null,
        expected: { name: contact.name, email: contact.email, phone: contact.phone } })).rejects.toSatisfy(error => code(error) === "23514");
      expect((await inquiryDetail(db, id, inquiryPageSchema.parse({}))).contacts).toEqual([contact]);
    } finally { await sql`alter table activity_log drop constraint contact_edit_reject_audit`; }
  });

  it("applies status/search filters before pagination and includes closed inquiries in Non-spam", async () => {
    const marker = `Filter_${suffix}%`;
    const ids: string[] = [];
    for (const status of ["INQUIRY", "TENTATIVE", "LOST", "DEFINITE", "SPAM"] as const) {
      const { id } = await savedInquiry({ ...input(), company: marker });
      ids.push(id);
      if (status === "TENTATIVE" || status === "DEFINITE") await changeInquiry(db, id, actor, transition("INQUIRY", "TENTATIVE"));
      if (status === "DEFINITE") await changeInquiry(db, id, actor, transition("TENTATIVE", "DEFINITE"));
      if (status === "LOST") await changeInquiry(db, id, actor, transition("INQUIRY", "LOST", { lostReason: "Not a fit" }));
      if (status === "SPAM") await changeInquiry(db, id, actor, transition("INQUIRY", "SPAM"));
    }
    await savedInquiry({ ...input(), company: marker.replace("_", "X").replace("%", "anything") });
    const all = await listInquiries(db, inquiryListSchema.parse({ search: marker, status: "all" }));
    expect(all.items.map(row => row.id).sort()).toEqual(ids.sort());
    const first = await listInquiries(db, inquiryListSchema.parse({ search: marker, status: "non-spam", limit: 2 }));
    const second = await listInquiries(db, inquiryListSchema.parse({ search: marker, status: "non-spam", limit: 2, offset: 2 }));
    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(false);
    expect([...first.items, ...second.items].map(row => row.status).sort()).toEqual(["DEFINITE", "INQUIRY", "LOST", "TENTATIVE"]);
    expect(new Set([...first.items, ...second.items].map(row => row.id)).size).toBe(4);
    const spam = await listInquiries(db, inquiryListSchema.parse({ search: marker, status: "SPAM" }));
    expect(spam.items).toHaveLength(1);
    expect(spam.items[0].status).toBe("SPAM");
  });

  it("serializes conflicting changes and saves one audit entry with the actor and actual timestamps", async () => {
    const { id } = await savedInquiry();
    const outcomes = await Promise.allSettled([
      changeInquiry(db, id, actor, transition("INQUIRY", "TENTATIVE")),
      changeInquiry(db, id, actor, transition("INQUIRY", "SPAM"))
    ]);
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const failure = outcomes.find(result => result.status === "rejected") as PromiseRejectedResult;
    expect(failure.reason).toMatchObject({ status: 409, code: "inquiry_status_changed" });
    const history = await sql`select * from activity_log where entity_type = 'corporate_inquiry' and entity_id = ${id}`;
    expect(history).toHaveLength(1);
    expect(history[0].changes.status.from).toBe("INQUIRY");
    expect(history[0].changes.actor.to).toEqual({ id: actor.id, name: actor.name, email: actor.email });
  });

  it("rolls back the state change when saving its audit entry fails", async () => {
    const { id } = await savedInquiry();
    await sql`alter table activity_log add constraint corporate_test_reject_audit check (entity_type <> 'corporate_inquiry') not valid`;
    try {
      await expect(changeInquiry(db, id, actor, transition("INQUIRY", "TENTATIVE"))).rejects.toSatisfy(error => code(error) === "23514");
      const [row] = await sql`select status, contacted_at from corporate_inquiry where id = ${id}`;
      expect(row.status).toBe("INQUIRY");
      expect(row.contacted_at).toBeNull();
    } finally { await sql`alter table activity_log drop constraint corporate_test_reject_audit`; }
  });

  it("returns submitted dates, lifecycle and safe history/mail metadata without keys or message payloads", async () => {
    const { id } = await savedInquiry();
    await changeInquiry(db, id, actor, transition("INQUIRY", "TENTATIVE"));
    await changeInquiry(db, id, actor, transition("TENTATIVE", "LOST", { lostReason: "Timing did not work" }));
    const detail = await inquiryDetail(db, id, inquiryPageSchema.parse({ limit: 1 }));
    expect(detail).toMatchObject({ status: "LOST", estimatedValueCentavos: null, lostReason: "Timing did not work",
      targetDateFrom: "2027-01-12", targetDateTo: "2027-01-14" });
    expect(detail.contactedAt).toBeNull();
    expect(detail.proposalSentAt).toBeNull();
    expect(detail.closedAt).toBeInstanceOf(Date);
    expect(detail.history).toHaveLength(1);
    expect(detail.historyHasMore).toBe(true);
    const next = await inquiryDetail(db, id, inquiryPageSchema.parse({ limit: 1, offset: 1 }));
    expect(next.history).toHaveLength(1);
    expect(next.history[0].id).not.toBe(detail.history[0].id);
    expect(next.historyHasMore).toBe(false);
    expect(detail).not.toHaveProperty("idempotencyKey");
    expect(detail).not.toHaveProperty("payloadHash");
    for (const job of detail.emailJobs) {
      expect(job).not.toHaveProperty("payload");
      expect(job).not.toHaveProperty("providerId");
    }
    await expect(changeInquiry(db, id, actor, transition("LOST", "TENTATIVE"))).rejects.toMatchObject({ code: "invalid_inquiry_transition" });
  });

  it("requires a currently verified Google account and an environment assignment", async () => {
    vi.stubEnv("ADMIN_EMAILS", "");
    vi.stubEnv("STAFF_EMAILS", actor.email);
    try {
      expect((await authorizePortalUser(db, actor.id, "staff")).role).toBe("staff");
      await expect(authorizePortalUser(db, actor.id, "admin")).rejects.toMatchObject({ status: 403 });
      vi.stubEnv("STAFF_EMAILS", "");
      await sql`insert into allowed_email (email) values (${actor.email})`;
      await expect(authorizePortalUser(db, actor.id, "staff")).rejects.toMatchObject({ status: 403 });
      vi.stubEnv("ADMIN_EMAILS", actor.email);
      expect((await authorizePortalUser(db, actor.id, "admin")).role).toBe("admin");
      await sql`update "user" set email_verified = false where id = ${actor.id}`;
      await expect(authorizePortalUser(db, actor.id, "admin")).rejects.toMatchObject({ status: 403 });
      await sql`update "user" set email_verified = true where id = ${actor.id}`;
      await sql`update account set provider_id = 'credential' where user_id = ${actor.id}`;
      await expect(authorizePortalUser(db, actor.id, "admin")).rejects.toMatchObject({ status: 403 });
    } finally {
      await sql`update "user" set email_verified = true where id = ${actor.id}`;
      await sql`update account set provider_id = 'google' where user_id = ${actor.id}`;
      vi.unstubAllEnvs();
    }
  });

  it("retries only the specified inquiry's eligible job, audits the claim and blocks placeholder snapshots", async () => {
    const { id, jobs } = await savedInquiry(deliveryInput(), deliveryConfig);
    const capture = vi.fn<EmailTransport>(async (_payload, jobId) => ({ id: `captured-${jobId}` }));
    await expect(retryInquiryEmail(db, randomUUID(), jobs[0], actor, "unused", capture)).rejects.toMatchObject({ code: "email_job_not_found" });
    const sent = await retryInquiryEmail(db, id, jobs[0], actor, "unused", capture);
    expect(sent.state).toBe("sent");
    await expect(retryInquiryEmail(db, id, jobs[0], actor, "unused", capture)).rejects.toMatchObject({ code: "email_not_retryable" });
    expect(capture).toHaveBeenCalledTimes(1);
    const detail = await inquiryDetail(db, id, inquiryPageSchema.parse({}));
    expect(detail.history[0].changes.emailRetry?.to?.jobId).toBe(jobs[0]);
    const placeholder = await savedInquiry();
    await expect(retryInquiryEmail(db, placeholder.id, placeholder.jobs[0], actor, "unused", capture))
      .rejects.toMatchObject({ code: "email_unavailable" });
    expect(capture).toHaveBeenCalledTimes(1);
    expect((await sql`select attempt_count from crm_email_job where id = ${placeholder.jobs[0]}`)[0].attempt_count).toBe(0);
  });
  const overdueInquiry = async () => {
    const key = randomUUID();
    const jobs = await acceptCorporateInquiry(db, deliveryInput(), key, deliveryConfig, new Date(Date.now() - 7 * 86400000));
    const [row] = await sql`select id from corporate_inquiry where idempotency_key = ${key}`;
    return { id: row.id as string, jobs };
  };
  const schedulerConfig = { ...deliveryConfig, CORPORATE_EMAIL_ENABLED: true, RESEND_API_KEY: "unused",
    CORPORATE_EMAIL_FROM: deliveryConfig.EMAIL_FROM, CORPORATE_REPLY_TO: deliveryConfig.EMAIL_REPLY_TO,
    CORPORATE_PORTAL_URL: "https://portal.test" };

  it("queues one N4 across overlapping scans, only for overdue inquiries", async () => {
    const overdue = await overdueInquiry();
    const upcoming = await savedInquiry(deliveryInput(), deliveryConfig);
    const closed = await overdueInquiry();
    await changeInquiry(db, closed.id, actor, transition("INQUIRY", "LOST", { lostReason: "Not a fit" }));
    await Promise.all([queueOverdueInquiries(db, schedulerConfig), queueOverdueInquiries(db, schedulerConfig)]);
    await queueOverdueInquiries(db, schedulerConfig);
    const jobs = await sql`select * from crm_email_job where kind = 'corporate_overdue'
      and corporate_inquiry_id in (${overdue.id}, ${upcoming.id}, ${closed.id})`;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].corporate_inquiry_id).toBe(overdue.id);
    expect(jobs[0].payload.to).toEqual(deliveryConfig.CORPORATE_INQUIRY_RECIPIENTS);
    expect(jobs[0].payload.text).toContain(overdue.id);
  });

  it("does not queue a reminder after a first reply while the inquiry remains open", async () => {
    const inquiry = await overdueInquiry();
    await recordInquiryMilestone(db, inquiry.id, actor, { expectedStatus: "INQUIRY", milestone: "first_reply" });
    await queueOverdueInquiries(db, schedulerConfig);
    const jobs = await sql`select id from crm_email_job where corporate_inquiry_id = ${inquiry.id} and kind = 'corporate_overdue'`;
    expect(jobs).toHaveLength(0);
  });

  it.each(["TENTATIVE", "LOST", "SPAM"])("suppresses unclaimed reminders after %s", async status => {
    const inquiry = await overdueInquiry();
    await queueOverdueInquiries(db, schedulerConfig);
    const [job] = await sql`select id from crm_email_job where corporate_inquiry_id = ${inquiry.id} and kind = 'corporate_overdue'`;
    await changeInquiry(db, inquiry.id, actor, transition("INQUIRY", status, status === "LOST" ? { lostReason: "Not a fit" } : {}));
    const capture = vi.fn<EmailTransport>(async () => ({ id: "captured" }));
    await sendEmailJob(db, job.id, "unused", capture);
    expect(capture).not.toHaveBeenCalled();
    expect((await sql`select state from crm_email_job where id = ${job.id}`)[0].state).toBe("skipped");
  });

  it("rechecks stale leases and changed deadlines before sending N4", async () => {
    for (const changed of ["contacted", "deadline"]) {
      const inquiry = await overdueInquiry();
      await queueOverdueInquiries(db, schedulerConfig);
      const [job] = await sql`select id from crm_email_job where corporate_inquiry_id = ${inquiry.id} and kind = 'corporate_overdue'`;
      await sql`update crm_email_job set state = 'sending', attempt_count = 1, first_attempt_at = now() - interval '1 hour',
        last_attempt_at = now() - interval '1 hour', lease_expires_at = now() - interval '1 minute' where id = ${job.id}`;
      if (changed === "contacted") await recordInquiryMilestone(db, inquiry.id, actor, { expectedStatus: "INQUIRY", milestone: "first_reply" });
      else await sql`update corporate_inquiry set sla_due_at = now() + interval '1 day' where id = ${inquiry.id}`;
      const capture = vi.fn<EmailTransport>(async () => ({ id: "captured" }));
      await sendEmailJob(db, job.id, "unused", capture);
      expect(capture).not.toHaveBeenCalled();
      expect((await sql`select state from crm_email_job where id = ${job.id}`)[0].state).toBe("skipped");
    }
  });

  it("keeps the result of a reminder already in flight when staff record a reply", async () => {
    const inquiry = await overdueInquiry();
    await queueOverdueInquiries(db, schedulerConfig);
    const [job] = await sql`select id from crm_email_job where corporate_inquiry_id = ${inquiry.id} and kind = 'corporate_overdue'`;
    await sendEmailJob(db, job.id, "unused", async () => {
      await recordInquiryMilestone(db, inquiry.id, actor, { expectedStatus: "INQUIRY", milestone: "first_reply" });
      return { id: "captured-in-flight" };
    });
    expect((await sql`select state, provider_id from crm_email_job where id = ${job.id}`)[0])
      .toMatchObject({ state: "sent", provider_id: "captured-in-flight" });
  });

  it("queues with sending disabled and recovers bounded batches without duplicate provider keys", async () => {
    const inquiry = await overdueInquiry();
    const capture = vi.fn<EmailTransport>(async (_payload, id) => ({ id: `captured-${id}` }));
    const paused = await runCorporateScheduler(db, { ...schedulerConfig, CORPORATE_EMAIL_ENABLED: false }, capture);
    expect(paused.processed).toBe(0);
    expect(capture).not.toHaveBeenCalled();
    expect((await sql`select count(*)::int as count from crm_email_job where corporate_inquiry_id = ${inquiry.id}`)[0].count).toBe(3);
    // Drain prior synthetic jobs using the same bounded runner, then test overlapping recovery.
    for (let tick = 0; tick < 20; tick++) await runCorporateScheduler(db, schedulerConfig, capture);
    const fresh = await overdueInquiry();
    await queueOverdueInquiries(db, schedulerConfig);
    await sql`update crm_email_job set updated_at = now() - interval '10 days' where corporate_inquiry_id = ${fresh.id}`;
    const results = await Promise.all([runCorporateScheduler(db, schedulerConfig, capture), runCorporateScheduler(db, schedulerConfig, capture)]);
    expect(results.every(result => result.processed <= 10)).toBe(true);
    const jobs = await sql`select id, state from crm_email_job where corporate_inquiry_id = ${fresh.id}`;
    expect(jobs).toHaveLength(3);
    expect(jobs.every(job => job.state === "sent")).toBe(true);
    const keys = capture.mock.calls.map(call => call[1]);
    for (const job of jobs) expect(keys.filter(key => key === job.id)).toHaveLength(1);
  }, 30000);

  it("moves expired provider attempts to reconciliation through scheduled recovery", async () => {
    const inquiry = await overdueInquiry();
    await sql`update crm_email_job set state = 'failed', attempt_count = 1, first_attempt_at = now() - interval '25 hours',
      last_attempt_at = now() - interval '25 hours', updated_at = now() - interval '30 days' where id = ${inquiry.jobs[0]}`;
    const capture = vi.fn<EmailTransport>(async (_payload, id) => ({ id: `captured-${id}` }));
    await runCorporateScheduler(db, schedulerConfig, capture);
    expect(capture.mock.calls.some(call => call[1] === inquiry.jobs[0])).toBe(false);
    expect((await sql`select state from crm_email_job where id = ${inquiry.jobs[0]}`)[0].state).toBe("needs_reconciliation");
  });

  it("recovers a scheduled provider failure on the next tick with the same saved payload and key", async () => {
    const inquiry = await savedInquiry(deliveryInput(), deliveryConfig);
    await sql`update crm_email_job set updated_at = now() - interval '10 days' where id = ${inquiry.jobs[0]}`;
    const capture = vi.fn<EmailTransport>().mockRejectedValueOnce(new Error("synthetic network failure"))
      .mockImplementation(async (_payload, id) => ({ id: `captured-${id}` }));
    await runCorporateScheduler(db, schedulerConfig, capture);
    expect((await sql`select state from crm_email_job where id = ${inquiry.jobs[0]}`)[0].state).toBe("failed");
    await sql`update crm_email_job set updated_at = now() - interval '10 days' where id = ${inquiry.jobs[0]}`;
    await runCorporateScheduler(db, schedulerConfig, capture);
    const attempts = capture.mock.calls.filter(call => call[1] === inquiry.jobs[0]);
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toEqual(attempts[1]);
    expect((await sql`select state from crm_email_job where id = ${inquiry.jobs[0]}`)[0].state).toBe("sent");
  });

  it("bounds overdue queueing and continues remaining inquiries on the next run", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 55; index++) ids.push((await overdueInquiry()).id);
    expect(await queueOverdueInquiries(db, schedulerConfig)).toBe(50);
    expect(await queueOverdueInquiries(db, schedulerConfig)).toBeGreaterThanOrEqual(5);
    expect((await sql`select count(*)::int as count from crm_email_job where kind = 'corporate_overdue'
      and corporate_inquiry_id in ${sql(ids)}`)[0].count).toBe(55);
  });

  async function workshopFixture() {
    const courseCode = `W${randomUUID().slice(0, 6).toUpperCase()}`;
    const [course] = await sql`insert into workshop (slug, title, course_code)
      values (${randomUUID()}, 'Synthetic workshop', ${courseCode}) returning id`;
    const sessions = await sql`insert into workshop_session
      (workshop_id, date, end_date, start_time, end_time, price_centavos, capacity)
      values (${course.id}, '2027-01-12', '2027-01-12', '09:00', '17:00', 10000, 20),
        (${course.id}, '2027-02-12', '2027-02-12', '09:00', '17:00', 10000, 20) returning id`;
    return { courseId: course.id as string, courseCode, sessions: sessions.map(row => row.id as string) };
  }

  async function intakeFixture(capacity = 20) {
    const fixture = await workshopFixture();
    await sql`update workshop set status = 'published', primer_video_url = 'https://video.company.test/primer' where id = ${fixture.courseId}`;
    await sql`update workshop_session set status = 'open', capacity = ${capacity} where workshop_id = ${fixture.courseId}`;
    const answers = registrationSchema.parse({ fullName: "Synthetic Registrant", email: `${randomUUID()}@company.test`,
      phone: "+639171234567", consent: true, workshopSessionId: fixture.sessions[0], occupation: "Trainer", salaryRange: "Prefer not to say" });
    return { ...fixture, answers };
  }

  async function groupIntakeFixture(capacity = 20) {
    const fixture = await intakeFixture(capacity);
    const answers = groupRegistrationContractSchema.parse({
      bookingType: "group",
      workshopSessionId: fixture.sessions[0],
      pointPerson: {
        fullName: "Synthetic Point Person",
        email: `${randomUUID()}@company.test`,
        phone: "+639171234567",
        occupation: "Trainer",
        city: "Cebu"
      },
      participants: [
        { fullName: "Synthetic Participant One", email: `${randomUUID()}@company.test`, phone: "+639181234567" },
        { fullName: "Synthetic Participant Two", email: `${randomUUID()}@company.test`, phone: "+639191234567" }
      ],
      consent: true
    });
    return { ...fixture, answers };
  }

  it("returns public seats left per run, counting paid and unpaid reservations until cancellation", async () => {
    const fixture = await intakeFixture(2);
    const [course] = await sql`select slug from workshop where id = ${fixture.courseId}`;
    const seats = async () => {
      const detail = await getPublicWorkshopBySlug(db, course.slug);
      const list = await listPublicWorkshops(db, { upcoming: true });
      const first = detail.sessions.find(session => session.id === fixture.sessions[0])!;
      expect(list.find(item => item.slug === course.slug)?.nextSession?.seatsLeft).toBe(first.seatsLeft);
      expect(detail.sessions.find(session => session.id === fixture.sessions[1])?.seatsLeft).toBe(2);
      return first.seatsLeft;
    };
    expect(await seats()).toBe(2);
    const key = randomUUID();
    await acceptRegistration(db, fixture.answers, key, now);
    expect(await seats()).toBe(1);
    const [first] = await sql`select * from registration where idempotency_key = ${key}`;
    await changeRegistration(db, actor, staffInput(first, RegistrationAction.MarkPaid));
    expect(await seats()).toBe(1);
    const secondKey = randomUUID();
    await acceptRegistration(db, { ...fixture.answers, email: `${randomUUID()}@company.test` }, secondKey, now);
    expect(await seats()).toBe(0);
    await sql`update workshop_session set capacity = 1 where id = ${fixture.sessions[0]}`;
    expect(await seats()).toBe(0);
    await sql`update workshop_session set capacity = 2 where id = ${fixture.sessions[0]}`;
    const [second] = await sql`select * from registration where idempotency_key = ${secondKey}`;
    await changeRegistration(db, actor, staffInput(second, RegistrationAction.Cancel));
    expect(await seats()).toBe(1);
  });

  it("accepts concurrent retries once, preserves price/consent, and returns the original result after closure", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 5 }, () => acceptRegistration(db, fixture.answers, key, now)));
    expect(results.every(result => JSON.stringify(result) === JSON.stringify(results[0]))).toBe(true);
    expect(results[0]).toEqual({ accepted: true, reference: `AD-${fixture.courseCode}-0001`, isPaid: false });
    const [saved] = await sql`select * from registration where idempotency_key = ${key}`;
    expect(saved.price_centavos).toBe(10000);
    expect(saved.consent_at).toEqual(now);
    await sql`update workshop_session set status = 'closed', price_centavos = 20000 where id = ${fixture.sessions[0]}`;
    expect(await acceptRegistration(db, fixture.answers, key, now)).toEqual(results[0]);
    await expect(acceptRegistration(db, { ...fixture.answers, occupation: "Changed" }, key, now))
      .rejects.toMatchObject({ code: "idempotency_key_mismatch" });
    expect((await sql`select count(*)::int as total from crm_email_job where registration_id = ${saved.id}`)[0].total).toBe(1);
    expect((await sql`select count(*)::int as total from registration where workshop_session_id = ${fixture.sessions[0]}`)[0].total).toBe(1);
  });

  it("accepts a group once, persists ordered participants, and replays its original quote", async () => {
    const fixture = await groupIntakeFixture();
    const key = randomUUID();
    const accepted = await acceptGroupRegistration(db, fixture.answers, key, now);
    expect(accepted.response).toEqual({ accepted: true, reference: `AD-${fixture.courseCode}-0001`, isPaid: false });
    expect(accepted.jobs).toEqual([]);

    const [booking] = await sql`select id, reference, participant_count, price_rate, unit_price_centavos,
      gross_price_centavos, discount_percent, discount_centavos, total_price_centavos, consent_at
      from registration_booking where idempotency_key = ${key}`;
    expect(booking).toMatchObject({
      reference: accepted.response.reference,
      participant_count: 3,
      price_rate: "regular",
      unit_price_centavos: 10000,
      gross_price_centavos: 30000,
      discount_percent: 0,
      discount_centavos: 0,
      total_price_centavos: 30000,
      consent_at: now
    });
    expect(await sql`select role, position, full_name, email, occupation, city
      from registration_participant where booking_id = ${booking.id} order by position`).toMatchObject([
      { role: "point_person", position: 0, full_name: "Synthetic Point Person", occupation: "Trainer", city: "Cebu" },
      { role: "participant", position: 1, full_name: "Synthetic Participant One", occupation: null, city: null },
      { role: "participant", position: 2, full_name: "Synthetic Participant Two", occupation: null, city: null }
    ]);

    await sql`update workshop_session set price_centavos = 50000 where id = ${fixture.sessions[0]}`;
    expect(await acceptGroupRegistration(db, fixture.answers, key, now)).toEqual(accepted);
    await expect(acceptGroupRegistration(db, { ...fixture.answers, pointPerson: { ...fixture.answers.pointPerson, occupation: "Changed" } }, key, now))
      .rejects.toMatchObject({ code: "idempotency_key_mismatch" });
  });

  it("queues one point-person payment email for a group booking and keeps replays side-effect free", async () => {
    const fixture = await groupIntakeFixture();
    const key = randomUUID();
    const accepted = await acceptGroupRegistration(db, fixture.answers, key, registrationConfig, now);
    expect(accepted.jobs).toHaveLength(1);
    const [job] = await sql`select * from crm_email_job where id = ${accepted.jobs[0]}`;
    expect(job.registration_booking_id).toBeTruthy();
    expect(job.registration_id).toBeNull();
    expect(job.kind).toBe("payment_instructions");
    expect(job.payload.to).toEqual([fixture.answers.pointPerson.email]);
    expect(job.payload.text).toContain("3 seats are reserved");
    expect(job.payload.text).toContain("Synthetic Participant One");
    expect(job.payload.text).toContain(fixture.answers.participants[0].email);
    expect(job.payload.html).toContain(fixture.answers.participants[0].phone);
    expect(job.payload.text).toContain("Regular rate: ₱100 × 3 people");
    expect(job.payload.text).toContain("1234567890");
    expect(job.payload.attachments).toHaveLength(1);
    expect(await acceptGroupRegistration(db, fixture.answers, key, registrationConfig, now))
      .toEqual({ response: accepted.response, jobs: [] });
    expect((await sql`select count(*)::int as total from crm_email_job where registration_booking_id = ${job.registration_booking_id}`)[0].total).toBe(1);
  });

  it("marks a group booking paid in one bulk action and queues a point-person acknowledgment", async () => {
    const fixture = await groupIntakeFixture();
    const accepted = await acceptGroupRegistration(db, fixture.answers, randomUUID(), registrationConfig, now);
    const [booking] = await sql`select * from registration_booking where reference = ${accepted.response.reference!}`;
    const [savedInstructions] = await sql`select payload from crm_email_job where id = ${accepted.jobs[0]}`;
    await sql`update workshop_session set price_centavos = 99000 where id = ${fixture.sessions[0]}`;
    const input = groupRegistrationActionSchema.parse({
      id: booking.id,
      action: RegistrationAction.MarkPaid,
      expectedIsPaid: false,
      expectedUpdatedAt: booking.updated_at.toISOString(),
      paymentMethod: "bank",
      paidAmountCentavos: booking.total_price_centavos,
      payerName: "Synthetic Point Person",
      providerTransactionReference: "group-bank-transfer"
    });
    const changed = await changeGroupRegistration(db, actor, input, registrationConfig);
    expect(changed).toMatchObject({ changed: true, isPaid: true, jobs: [expect.any(String)] });
    const [paid] = await sql`select * from registration_booking where id = ${booking.id}`;
    expect(paid).toMatchObject({ is_paid: true, payment_method: "bank", paid_amount_centavos: booking.total_price_centavos,
      payer_name: "Synthetic Point Person", provider_transaction_reference: "group-bank-transfer", verified_by: actor.id });
    expect(paid.verified_at).toBeInstanceOf(Date);
    expect((await sql`select kind, state, last_error_code from crm_email_job where registration_booking_id = ${booking.id}`))
      .toEqual(expect.arrayContaining([
        { kind: "payment_instructions", state: "skipped", last_error_code: "payment_instructions_obsolete" },
        { kind: "payment_acknowledgment", state: "pending", last_error_code: null }
      ]));

    const capture = vi.fn<EmailTransport>(async payload => {
      expect(payload.to).toEqual([fixture.answers.pointPerson.email]);
      expect(payload.text).toContain("bulk payment");
      expect(payload.text).toContain("Synthetic Participant Two");
      expect(payload.text).toContain(fixture.answers.participants[1].email);
      expect(payload.html).toContain(fixture.answers.participants[1].phone);
      expect(payload.text).toContain("Regular rate: ₱100 × 3 people");
      return { id: "group-acknowledged" };
    });
    await sendEmailJob(db, changed.jobs[0], "unused", capture);
    expect(capture).toHaveBeenCalledOnce();
    expect((await sql`select payload from crm_email_job where id = ${accepted.jobs[0]}`)[0].payload).toEqual(savedInstructions.payload);
    expect((await sql`select state from crm_email_job where id = ${changed.jobs[0]}`)[0].state).toBe("sent");

    const stale = await changeGroupRegistration(db, actor, input, registrationConfig).catch(error => error);
    expect(stale).toMatchObject({ status: 409, code: "registration_status_changed" });
    expect((await sql`select state, last_error_code from crm_email_job where id = ${accepted.jobs[0]}`)[0])
      .toMatchObject({ state: "skipped", last_error_code: "payment_instructions_obsolete" });
  });

  it("cancels an unpaid group booking, releases every seat and suppresses payment instructions", async () => {
    const fixture = await groupIntakeFixture(3);
    const key = randomUUID();
    const accepted = await acceptGroupRegistration(db, fixture.answers, key, registrationConfig, now);
    const [booking] = await sql`select * from registration_booking where idempotency_key = ${key}`;
    const input = groupRegistrationActionSchema.parse({ id: booking.id, action: RegistrationAction.Cancel,
      expectedIsPaid: false, expectedUpdatedAt: booking.updated_at.toISOString(), reason: "Point person withdrew the group booking" });
    const changed = await changeGroupRegistration(db, actor, input, registrationConfig);
    expect(changed).toMatchObject({ changed: true, isPaid: false });
    expect(changed.cancelledAt).toBeInstanceOf(Date);
    expect((await registrationSessionDetail(db, fixture.sessions[0])).counts)
      .toEqual({ reserved: 0, remaining: 3, paid: 0, unpaid: 0, cancelled: 3 });
    expect((await sql`select cancelled_by, cancellation_reason, is_paid from registration_booking where id = ${booking.id}`)[0])
      .toMatchObject({ cancelled_by: actor.id, cancellation_reason: "Point person withdrew the group booking", is_paid: false });
    expect((await sql`select state, last_error_code from crm_email_job where id = ${accepted.jobs[0]}`)[0])
      .toEqual({ state: "skipped", last_error_code: "payment_instructions_obsolete" });
    const capture = vi.fn<EmailTransport>(async () => ({ id: "should-not-send" }));
    await sendEmailJob(db, accepted.jobs[0], "unused", capture);
    expect(capture).not.toHaveBeenCalled();
    expect((await listGroupRegistrations(db, groupRegistrationListSchema.parse({ workshopSessionId: fixture.sessions[0], filter: "active" }))).items).toHaveLength(0);
    expect((await listGroupRegistrations(db, groupRegistrationListSchema.parse({ workshopSessionId: fixture.sessions[0], filter: "cancelled" }))).items).toHaveLength(1);
    const detail = await groupRegistrationDetail(db, booking.id);
    expect(detail.cancellationReason).toBe("Point person withdrew the group booking");
    expect(detail.history.some(entry => entry.changes.cancelledAt?.to !== undefined)).toBe(true);
    await expect(acceptGroupRegistration(db, fixture.answers, randomUUID(), now)).resolves.toMatchObject({ response: { accepted: true } });
  });

  it("lets administrators replace a listed participant without changing group accounting", async () => {
    const fixture = await groupIntakeFixture();
    const accepted = await acceptGroupRegistration(db, fixture.answers, randomUUID(), now);
    const [booking] = await sql`select * from registration_booking where reference = ${accepted.response.reference!}`;
    const [pointPerson, participant] = await sql`select * from registration_participant where booking_id = ${booking.id} order by position`;
    const replacementInput = {
      bookingId: booking.id, participantId: participant.id, expectedUpdatedAt: booking.updated_at.toISOString(),
      fullName: "Replacement Participant", email: `${randomUUID()}@company.test`, phone: "+639199876543"
    };
    const replaced = await replaceGroupParticipant(db, actor, replacementInput);
    expect(replaced.changed).toBe(true);
    expect(replaced.participant).toMatchObject({ id: participant.id, position: participant.position, fullName: "Replacement Participant", email: replacementInput.email, phone: replacementInput.phone });
    const [after] = await sql`select participant_count, price_rate, total_price_centavos, updated_at from registration_booking where id = ${booking.id}`;
    expect(after).toMatchObject({ participant_count: 3, price_rate: "regular", total_price_centavos: 30000 });
    expect(after.updated_at.getTime()).toBeGreaterThan(booking.updated_at.getTime());
    expect((await sql`select full_name, email, phone from registration_participant where id = ${participant.id}`)[0])
      .toEqual({ full_name: replacementInput.fullName, email: replacementInput.email, phone: replacementInput.phone });
    const detail = await groupRegistrationDetail(db, booking.id);
    expect(detail.history.some(entry => entry.changes.participantReplaced?.to)).toBe(true);
    await expect(replaceGroupParticipant(db, actor, { ...replacementInput, participantId: pointPerson.id, expectedUpdatedAt: after.updated_at.toISOString() }))
      .rejects.toMatchObject({ code: "registration_status_changed" });
    await expect(replaceGroupParticipant(db, actor, { ...replacementInput, participantId: participant.id, email: pointPerson.email, expectedUpdatedAt: after.updated_at.toISOString() }))
      .rejects.toMatchObject({ code: "registration_already_exists" });
  });

  it("counts group participants with individual reservations when enforcing capacity", async () => {
    const fixture = await groupIntakeFixture(3);
    await acceptGroupRegistration(db, fixture.answers, randomUUID(), now);
    const individual = registrationSchema.parse({
      fullName: "Synthetic Individual",
      email: `${randomUUID()}@company.test`,
      phone: "+639171234567",
      consent: true,
      workshopSessionId: fixture.sessions[0],
      occupation: "Trainer",
      salaryRange: "Prefer not to say"
    });
    await expect(acceptRegistration(db, individual, randomUUID(), now)).rejects.toMatchObject({ code: "sold_out" });
  });

  it("rejects a participant already reserved by another booking", async () => {
    const fixture = await groupIntakeFixture();
    await acceptGroupRegistration(db, fixture.answers, randomUUID(), now);
    await expect(acceptGroupRegistration(db, fixture.answers, randomUUID(), now))
      .rejects.toMatchObject({ code: "registration_already_exists" });
  });

  it("lists group bookings and returns the ordered participant detail for staff", async () => {
    const fixture = await groupIntakeFixture();
    const accepted = await acceptGroupRegistration(db, fixture.answers, randomUUID(), now);
    const [booking] = await sql`select id from registration_booking where reference = ${accepted.response.reference!}`;
    const list = await listGroupRegistrations(db, groupRegistrationListSchema.parse({
      workshopSessionId: fixture.sessions[0], filter: "active", search: "Synthetic Point Person", limit: 20
    }));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: booking.id, reference: accepted.response.reference, participantCount: 3, isPaid: false });
    const detail = await groupRegistrationDetail(db, booking.id);
    expect(detail.participants.map(participant => participant.position)).toEqual([0, 1, 2]);
    expect(detail.participantCount).toBe(detail.participants.length);
    expect(detail.totalPriceCentavos).toBe(30000);
  });

  it("keeps concurrent fresh-key duplicates and their replays private even at capacity", async () => {
    const fixture = await intakeFixture(1);
    const keys = Array.from({ length: 5 }, () => randomUUID());
    const results = await Promise.all(keys.map(key => acceptRegistration(db, fixture.answers, key, now)));
    expect(results.filter(result => result.reference)).toHaveLength(1);
    for (const [index, result] of results.entries()) {
      if (!result.reference) {
        expect(result).toEqual({ accepted: true });
        expect(await acceptRegistration(db, fixture.answers, keys[index], now)).toEqual({ accepted: true });
        await expect(acceptRegistration(db, { ...fixture.answers, fullName: "Changed" }, keys[index], now))
          .rejects.toMatchObject({ code: "idempotency_key_mismatch" });
      }
    }
    expect((await sql`select count(*)::int as total from registration where workshop_session_id = ${fixture.sessions[0]}`)[0].total).toBe(1);
    expect((await sql`select count(*)::int as total from crm_submission_key where key in ${sql(keys)}`)[0].total).toBe(5);
  });

  it("allocates only the last available seat and saves no receipts for sold-out requests", async () => {
    const fixture = await intakeFixture(1);
    const keys = Array.from({ length: 6 }, () => randomUUID());
    const results = await Promise.allSettled(keys.map((key, index) => acceptRegistration(db,
      { ...fixture.answers, email: `seat-${index}@example.invalid` }, key, now)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    for (const result of results) if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "sold_out" });
    expect((await sql`select count(*)::int as total from crm_submission_key where key in ${sql(keys)}`)[0].total).toBe(1);
    expect((await sql`select last_number from registration_reference_counter where course_code = ${fixture.courseCode}`)[0].last_number).toBe(1);
  });

  it.each(["draft", "closed", "cancelled"])("rejects %s sessions without writes", async status => {
    const fixture = await intakeFixture();
    await sql`update workshop_session set status = ${status} where id = ${fixture.sessions[0]}`;
    const key = randomUUID();
    await expect(acceptRegistration(db, fixture.answers, key, now)).rejects.toMatchObject({ code: "session_unavailable" });
    expect(await sql`select * from crm_submission_key where key = ${key}`).toHaveLength(0);
    expect(await sql`select * from registration_reference_counter where course_code = ${fixture.courseCode}`).toHaveLength(0);
  });

  it("rejects missing/unpublished courses, missing sessions, and missing course codes", async () => {
    const fixture = await intakeFixture();
    await expect(acceptRegistration(db, { ...fixture.answers, workshopSessionId: randomUUID() }, randomUUID(), now))
      .rejects.toMatchObject({ code: "session_unavailable" });
    await sql`update workshop set status = 'draft' where id = ${fixture.courseId}`;
    await expect(acceptRegistration(db, fixture.answers, randomUUID(), now)).rejects.toMatchObject({ code: "session_unavailable" });
    await sql`update workshop set status = 'published', course_code = null where id = ${fixture.courseId}`;
    await expect(acceptRegistration(db, fixture.answers, randomUUID(), now)).rejects.toMatchObject({ code: "session_unavailable" });
  });

  it("checks exact cutoff and Manila start boundaries, even with a later cutoff", async () => {
    const fixture = await intakeFixture();
    const cutoff = new Date("2027-01-11T09:00:00+08:00");
    await sql`update workshop_session set registration_cutoff_at = ${cutoff} where id = ${fixture.sessions[0]}`;
    await acceptRegistration(db, fixture.answers, randomUUID(), new Date(cutoff.getTime() - 1));
    await expect(acceptRegistration(db, { ...fixture.answers, email: "cutoff@example.invalid" }, randomUUID(), cutoff))
      .rejects.toMatchObject({ code: "session_unavailable" });
    await sql`update workshop_session set registration_cutoff_at = '2027-01-13T09:00:00+08:00' where id = ${fixture.sessions[0]}`;
    await expect(acceptRegistration(db, { ...fixture.answers, email: "start@example.invalid" }, randomUUID(), new Date("2027-01-12T09:00:00+08:00")))
      .rejects.toMatchObject({ code: "session_unavailable" });
  });

  it("keeps old unpaid seats until cancellation, then uses the next reference; other runs remain independent", async () => {
    const fixture = await intakeFixture(1);
    const first = await acceptRegistration(db, fixture.answers, randomUUID(), now);
    const later = new Date(now.getTime() + 72 * 60 * 60 * 1000);
    const nextAnswers = { ...fixture.answers, email: "next@example.invalid" };
    await expect(acceptRegistration(db, nextAnswers, randomUUID(), later)).rejects.toMatchObject({ code: "sold_out" });
    const otherRun = await acceptRegistration(db, { ...fixture.answers, workshopSessionId: fixture.sessions[1] }, randomUUID(), later);
    expect(otherRun.reference).toBe(`AD-${fixture.courseCode}-0002`);
    await sql`update registration set cancelled_at = ${later}, cancelled_by = ${actor.id}, cancellation_reason = 'Staff cancellation'
      where reference = ${first.reference!}`;
    expect((await acceptRegistration(db, fixture.answers, randomUUID(), later)).reference).toBe(`AD-${fixture.courseCode}-0003`);
  });

  it("counts paid registrations as occupied seats", async () => {
    const fixture = await intakeFixture(1);
    const accepted = await acceptRegistration(db, fixture.answers, randomUUID(), now);
    await sql`update registration set is_paid = true, payment_method = 'bank', paid_amount_centavos = 10000,
      payer_name = 'Synthetic Payer', provider_transaction_reference = 'synthetic-payment', verified_at = ${now}, verified_by = ${actor.id}
      where reference = ${accepted.reference!}`;
    await expect(acceptRegistration(db, { ...fixture.answers, email: 'other@example.invalid' }, randomUUID(), now))
      .rejects.toMatchObject({ code: "sold_out" });
  });

  it("rolls back the registration, receipt and reference together on failure", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    await expect(db.transaction(async tx => {
      await acceptRegistration(tx, fixture.answers, key, now);
      throw new Error("synthetic failure");
    })).rejects.toThrow("synthetic failure");
    expect(await sql`select * from registration where idempotency_key = ${key}`).toHaveLength(0);
    expect(await sql`select * from crm_submission_key where key = ${key}`).toHaveLength(0);
    expect(await sql`select * from registration_reference_counter where course_code = ${fixture.courseCode}`).toHaveLength(0);
    expect((await acceptRegistration(db, fixture.answers, key, now)).reference).toBe(`AD-${fixture.courseCode}-0001`);
  });

  it("rejects keys already owned by the corporate flow", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    await acceptCorporateInquiry(db, input(), key, config, now);
    await expect(acceptRegistration(db, fixture.answers, key, now)).rejects.toMatchObject({ code: "idempotency_key_mismatch" });
  });

  it("queues E1 with an immutable payment snapshot and retries failed delivery with the same key", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    const result = await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now);
    expect(result.jobs).toHaveLength(1);
    const [job] = await sql`select * from crm_email_job where id = ${result.jobs[0]}`;
    expect(job.state).toBe("pending");
    expect(job.payload.subject).toContain(`[${result.response.reference}]`);
    expect(job.payload.text).toContain("₱100");
    expect(job.payload.text).toContain("1234567890");
    expect(job.payload.attachments[0].content).toBe("synthetic-base64");
    expect((await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).jobs).toEqual([]);
    const [saved] = await sql`select id from registration where idempotency_key = ${key}`;
    expect((await sql`select count(*)::int as total from crm_email_job where registration_id = ${saved.id}`)[0].total).toBe(1);
    const failed = vi.fn<EmailTransport>(async () => { throw new Error("synthetic provider failure"); });
    await sendEmailJob(db, job.id, "unused", failed);
    expect((await sql`select state from crm_email_job where id = ${job.id}`)[0].state).toBe("failed");
    expect(await sql`select id from registration where id = ${saved.id}`).toHaveLength(1);
    await sql`update workshop set title = 'Changed title', primer_video_url = 'https://video.company.test/changed' where id = ${fixture.courseId}`;
    await sql`update workshop_session set price_centavos = 50000 where id = ${fixture.sessions[0]}`;
    const capture = vi.fn<EmailTransport>(async (payload, providerKey) => {
      expect(payload).toEqual(job.payload);
      expect(providerKey).toBe(job.id);
      return { id: `captured-${providerKey}` };
    });
    await Promise.all([sendEmailJob(db, job.id, "unused", capture), sendEmailJob(db, job.id, "unused", capture)]);
    expect(capture).toHaveBeenCalledOnce();
    expect(failed.mock.calls[0][1]).toBe(job.id);
    expect((await sql`select state, attempt_count from crm_email_job where id = ${job.id}`)[0]).toMatchObject({ state: "sent", attempt_count: 2 });
  });

  it.each(["paid", "cancelled"])("suppresses pending E1 after the registration becomes %s", async status => {
    const fixture = await intakeFixture();
    const result = await saveRegistrationIntake(db, fixture.answers, randomUUID(), registrationConfig, now);
    const [job] = await sql`select registration_id from crm_email_job where id = ${result.jobs[0]}`;
    if (status === "cancelled") {
      await sql`update registration set cancelled_at = ${now}, cancelled_by = ${actor.id}, cancellation_reason = 'Cancelled by staff'
        where id = ${job.registration_id}`;
    } else {
      await sql`update registration set is_paid = true, payment_method = 'bank', paid_amount_centavos = 10000,
        payer_name = 'Synthetic Payer', provider_transaction_reference = 'synthetic-paid', verified_at = ${now}, verified_by = ${actor.id}
        where id = ${job.registration_id}`;
    }
    const capture = vi.fn<EmailTransport>(async () => ({ id: 'unused' }));
    await sendEmailJob(db, result.jobs[0], "unused", capture);
    expect(capture).not.toHaveBeenCalled();
    expect((await sql`select state, last_error_code, attempt_count from crm_email_job where id = ${result.jobs[0]}`)[0])
      .toMatchObject({ state: "skipped", last_error_code: "payment_instructions_obsolete", attempt_count: 0 });
  });

  it("recovers an expired E1 lease but reconciles attempts beyond the provider retry window", async () => {
    const fixture = await intakeFixture();
    const recoverable = await saveRegistrationIntake(db, fixture.answers, randomUUID(), registrationConfig, now);
    const expired = await saveRegistrationIntake(db, { ...fixture.answers, email: `${randomUUID()}@company.test` }, randomUUID(), registrationConfig, now);
    for (const [result, age] of [[recoverable, 1], [expired, 25]] as const) {
      await sql`update crm_email_job set state = 'sending', attempt_count = 1,
        first_attempt_at = now() - ${age} * interval '1 hour', last_attempt_at = now() - interval '2 minutes',
        lease_expires_at = now() - interval '1 minute' where id = ${result.jobs[0]}`;
    }
    const capture = vi.fn<EmailTransport>(async (_payload, providerKey) => ({ id: `captured-${providerKey}` }));
    await sendEmailJob(db, recoverable.jobs[0], "unused", capture);
    await sendEmailJob(db, expired.jobs[0], "unused", capture);
    expect(capture).toHaveBeenCalledOnce();
    expect((await sql`select state from crm_email_job where id = ${recoverable.jobs[0]}`)[0].state).toBe("sent");
    expect((await sql`select state from crm_email_job where id = ${expired.jobs[0]}`)[0].state).toBe("needs_reconciliation");
  });

  it("blocks local placeholder snapshots from provider delivery", async () => {
    const fixture = await intakeFixture();
    const result = await saveRegistrationIntake(db, fixture.answers, randomUUID(),
      { ...registrationConfig, EMAIL_FROM: "Team <registrations@example.invalid>" }, now);
    const capture = vi.fn<EmailTransport>(async () => ({ id: 'unused' }));
    await expect(sendEmailJob(db, result.jobs[0], "unused", capture)).rejects.toMatchObject({ code: "email_unavailable" });
    expect(capture).not.toHaveBeenCalled();
    expect((await sql`select state, attempt_count from crm_email_job where id = ${result.jobs[0]}`)[0])
      .toMatchObject({ state: "pending", attempt_count: 0 });
  });

  it("rejects missing payment/primer configuration and QR failures without saving a seat", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    // An environment fallback never overrides the database selection, including
    // an empty installation. Selecting a primary is an explicit admin action.
    await sql`update payment_account set is_primary = false, is_active = false`;
    try {
      await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now))
        .rejects.toMatchObject({ code: "intake_unavailable" });
    } finally {
      await sql`update payment_account set is_active = true, is_primary = true where id = ${registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID}`;
    }
    await sql`update workshop set primer_video_url = null where id = ${fixture.courseId}`;
    await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).rejects.toMatchObject({ code: "intake_unavailable" });
    await sql`update workshop set primer_video_url = 'https://video.company.test/primer' where id = ${fixture.courseId}`;
    vi.mocked(readPaymentQr).mockRejectedValueOnce(new Error("Synthetic QR unavailable"));
    await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).rejects.toThrow("Synthetic QR unavailable");
    expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
    expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
    expect(await sql`select * from registration_reference_counter where course_code = ${fixture.courseCode}`).toHaveLength(0);
  });

  it("rechecks the last seat after downloading the QR outside database locks", async () => {
    const fixture = await intakeFixture(1);
    const key = randomUUID();
    vi.mocked(readPaymentQr).mockImplementationOnce(async () => {
      await saveRegistration(fixture.sessions[0], fixture.courseCode);
      return { filename: "payment-qr.png", content: "synthetic-base64", contentType: "image/png" };
    });
    await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now))
      .rejects.toMatchObject({ code: "sold_out" });
    expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
    expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
    expect((await sql`select count(*)::int as total from registration where workshop_session_id = ${fixture.sessions[0]}`)[0].total).toBe(1);
    expect((await sql`select last_number from registration_reference_counter where course_code = ${fixture.courseCode}`)[0].last_number).toBe(1);
  });

  it("rechecks QR metadata after download and rolls back when it changed", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    vi.mocked(readPaymentQr).mockImplementationOnce(async () => {
      await sql`update media set size_bytes = 9 where id = ${qrMediaId}`;
      return { filename: "payment-qr.png", content: "old-content", contentType: "image/png" };
    });
    try {
      await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).rejects.toMatchObject({ code: "intake_unavailable" });
      expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
      expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
      expect(await sql`select * from registration_reference_counter where course_code = ${fixture.courseCode}`).toHaveLength(0);
    } finally { await sql`update media set size_bytes = 8 where id = ${qrMediaId}`; }
  });

  it("rolls back the seat, key and reference if saving the E1 job fails", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    await sql`create function reject_synthetic_e1() returns trigger language plpgsql as $$
      begin if NEW.kind = 'payment_instructions' then raise exception 'synthetic E1 write failure'; end if; return NEW; end $$`;
    await sql`create trigger reject_synthetic_e1 before insert on crm_email_job for each row execute function reject_synthetic_e1()`;
    try {
      await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).rejects.toThrow();
      expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
      expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
      expect(await sql`select * from registration_reference_counter where course_code = ${fixture.courseCode}`).toHaveLength(0);
    } finally {
      await sql`drop trigger reject_synthetic_e1 on crm_email_job`;
      await sql`drop function reject_synthetic_e1()`;
    }
    expect((await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).jobs).toHaveLength(1);
  });

  async function editSession(fixture: Awaited<ReturnType<typeof intakeFixture>>, changes: Record<string, unknown>) {
    const [row] = await db.select().from(workshopSession).where(eq(workshopSession.id, fixture.sessions[0]));
    const values = sessionSaveSchema.parse({ ...row, venueName: "Synthetic Room", city: "Cebu",
      venueMapUrl: "", registrationCutoff: "", earlyBirdStartsOn: row.earlyBirdStartsOn ?? "",
      earlyBirdEndsOn: row.earlyBirdEndsOn ?? "", ...changes });
    await updateSession(db, actor, { id: row.id, values });
  }

  it.each(["closed", "cancelled", "cutoff"] as const)("rechecks CMS %s changes made during QR download without saving a rejected request", async change => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    vi.mocked(readPaymentQr).mockImplementationOnce(async () => {
      if (change === "cutoff") await editSession(fixture, { registrationCutoff: "2026-10-16T09:00" });
      else await setSessionStatus(db, actor, { id: fixture.sessions[0], status: change });
      return { filename: "payment-qr.png", content: "synthetic-base64", contentType: "image/png" };
    });
    await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now))
      .rejects.toMatchObject({ code: "session_unavailable" });
    expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
    expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
    expect(await sql`select * from registration_reference_counter where course_code = ${fixture.courseCode}`).toHaveLength(0);
    expect(await sql`select j.id from crm_email_job j join registration r on r.id = j.registration_id where r.workshop_session_id = ${fixture.sessions[0]}`).toHaveLength(0);
  });

  it("rechecks a CMS capacity reduction during QR download against existing reservations", async () => {
    const fixture = await intakeFixture(2);
    await acceptRegistration(db, { ...fixture.answers, email: `${randomUUID()}@company.test` }, randomUUID(), now);
    const key = randomUUID();
    vi.mocked(readPaymentQr).mockImplementationOnce(async () => {
      await editSession(fixture, { capacity: 1 });
      return { filename: "payment-qr.png", content: "synthetic-base64", contentType: "image/png" };
    });
    await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).rejects.toMatchObject({ code: "sold_out" });
    expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
    expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
    expect((await sql`select last_number from registration_reference_counter where course_code = ${fixture.courseCode}`)[0].last_number).toBe(1);
    expect((await registrationSessionDetail(db, fixture.sessions[0])).counts).toMatchObject({ reserved: 1, remaining: 0 });
  });

  it("saves the latest CMS price and schedule when they change during QR download", async () => {
    const fixture = await intakeFixture();
    const key = randomUUID();
    vi.mocked(readPaymentQr).mockImplementationOnce(async () => {
      await editSession(fixture, { priceCentavos: 234500, date: "2027-01-13", endDate: "2027-01-13", venueName: "Updated Room" });
      return { filename: "payment-qr.png", content: "synthetic-base64", contentType: "image/png" };
    });
    const result = await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now);
    expect((await sql`select price_centavos from registration where idempotency_key = ${key}`)[0].price_centavos).toBe(234500);
    const [job] = await sql`select payload from crm_email_job where id = ${result.jobs[0]}`;
    expect(job.payload.text).toContain("₱2,345");
    expect(job.payload.text).toContain("January 13, 2027");
    expect(job.payload.text).toContain("Updated Room");
    expect(job.payload.text).not.toContain("January 12, 2027");
  });

  it.each([
    ["inside", "2026-10-16", 8000, "early_bird", "Amount to pay (early bird rate): ₱80"],
    ["after", "2026-10-15", 10000, "regular", "Amount to pay: ₱100"]
  ] as const)("saves the rate in effect for a registration %s the early bird range", async (_when, endsOn, price, rate, amount) => {
    const fixture = await intakeFixture();
    await editSession(fixture, { earlyBirdPriceCentavos: 8000, earlyBirdStartsOn: "2026-10-01", earlyBirdEndsOn: endsOn });
    const key = randomUUID();
    const result = await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now);
    expect((await sql`select price_centavos, price_rate from registration where idempotency_key = ${key}`)[0])
      .toEqual({ price_centavos: price, price_rate: rate });
    const [job] = await sql`select payload from crm_email_job where id = ${result.jobs[0]}`;
    expect(job.payload.text).toContain(amount);
  });

  it("keeps a saved registration's price and rate when staff change the early bird rate", async () => {
    const fixture = await intakeFixture();
    await editSession(fixture, { earlyBirdPriceCentavos: 8000, earlyBirdStartsOn: "2026-10-01", earlyBirdEndsOn: "2026-10-20" });
    const key = randomUUID();
    await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now);
    await editSession(fixture, { earlyBirdPriceCentavos: 6000 });
    expect((await sql`select price_centavos, price_rate from registration where idempotency_key = ${key}`)[0])
      .toEqual({ price_centavos: 8000, price_rate: "early_bird" });
  });

  it("keeps the course code through a CMS edit that runs during intake", async () => {
    const fixture = await intakeFixture();
    const [tag] = await sql`insert into taxonomy_term (kind, name) values ('workshop_tag', ${randomUUID()}) returning id`;
    const [course] = await db.select().from(workshop).where(eq(workshop.id, fixture.courseId));
    const values = workshopSaveSchema.parse({ ...course, summary: "Synthetic summary", intro: "Synthetic introduction",
      heroMediaId: qrMediaId, defaultPriceCentavos: 10000, defaultCapacity: 20, tagIds: [tag.id], clientIds: [],
      outcomes: ["Synthetic outcome"], curriculum: ["Synthetic curriculum"], defaultVenueMapUrl: "" });
    await updateWorkshop(db, actor, { id: fixture.courseId, values });
    vi.mocked(readPaymentQr).mockImplementationOnce(async () => {
      await updateWorkshop(db, actor, { id: fixture.courseId, values: { ...values, summary: "Edited during intake" } });
      return { filename: "payment-qr.png", content: "synthetic-base64", contentType: "image/png" };
    });
    const accepted = await saveRegistrationIntake(db, fixture.answers, randomUUID(), registrationConfig, now);
    expect(accepted.response.reference).toBe(`AD-${fixture.courseCode}-0001`);
    expect((await sql`select course_code, summary from workshop where id = ${fixture.courseId}`)[0])
      .toEqual({ course_code: fixture.courseCode, summary: "Edited during intake" });
  });

  it("processes real registration HTTP requests through E1, staff verification and E2 without leaking duplicate or catalogue data", async () => {
    const fixture = await intakeFixture(1);
    const key = randomUUID();
    vi.mocked(getDb).mockReturnValue(db);
    const settings = { SITE_ORIGINS: "https://website.test", TURNSTILE_SECRET_KEY: "synthetic-secret",
      REGISTRATION_INTAKE_ENABLED: "true", REGISTRATION_EMAIL_ENABLED: "true",
      REGISTRATION_PAYMENT_ACCOUNT_ID: registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID,
      REGISTRATION_EMAIL_FROM: registrationConfig.EMAIL_FROM, REGISTRATION_REPLY_TO: registrationConfig.EMAIL_REPLY_TO,
      RESEND_API_KEY: "synthetic-key", STAFF_EMAILS: actor.email, ADMIN_EMAILS: "" };
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
    const messages: { key: string | null; payload: Record<string, unknown> }[] = [];
    const tokens: string[] = [];
    const network = vi.fn<typeof fetch>(async (url, options) => {
      if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
        tokens.push(JSON.parse(String(options?.body)).response);
        return Response.json({ success: true, action: "workshop-registration", hostname: "website.test" });
      }
      expect(url).toBe("https://api.resend.com/emails");
      messages.push({ key: new Headers(options?.headers).get("idempotency-key"), payload: JSON.parse(String(options?.body)) });
      return Response.json({ id: `captured-${messages.length}` });
    });
    vi.stubGlobal("fetch", network);
    let attempt = 0;
    const submit = (requestKey = key, changes = {}) => handleRegistration(new Request("https://portal.test/api/registrations", {
      method: "POST", headers: { Origin: "https://website.test", "Content-Type": "application/json", "Idempotency-Key": requestKey },
      body: JSON.stringify({ ...fixture.answers, city: fixture.answers.city ?? "", turnstileToken: `fresh-${++attempt}`, website: "", ...changes })
    }));
    try {
      const preflight = await handleRegistration(new Request("https://portal.test/api/registrations", { method: "OPTIONS",
        headers: { Origin: "https://website.test", "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Content-Type, Idempotency-Key" } }));
      expect(preflight.status).toBe(204); expect(network).not.toHaveBeenCalled();
      const response = await submit();
      const accepted = await response.json();
      expect(response.status).toBe(202);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe("https://website.test");
      expect(accepted).toEqual({ accepted: true, reference: `AD-${fixture.courseCode}-0001`, isPaid: false });
      expect(await (await submit()).json()).toEqual(accepted);
      const aliasKey = randomUUID();
      expect(await (await submit(aliasKey)).json()).toEqual({ accepted: true });
      expect(await (await submit(aliasKey)).json()).toEqual({ accepted: true });
      const soldOut = await submit(randomUUID(), { email: `${randomUUID()}@company.test` });
      expect(soldOut.status).toBe(409); expect(await soldOut.json()).toEqual({ error: "sold_out" });
      const mismatch = await submit(key, { occupation: "Changed answers" });
      expect(mismatch.status).toBe(409); expect(await mismatch.json()).toEqual({ error: "idempotency_key_mismatch" });
      expect(messages).toHaveLength(1);
      const [row] = await sql`select * from registration where idempotency_key = ${key}`;
      const verifiedActor = await authorizePortalUser(db, actor.id, "staff");
      const paid = await saveRegistrationChange(db, verifiedActor, staffInput(row, RegistrationAction.MarkPaid),
        { ...registrationConfig, REGISTRATION_EMAIL_ENABLED: true, RESEND_API_KEY: "synthetic-key" });
      for (const jobId of paid.jobs) await sendEmailJob(db, jobId, "synthetic-key");
      const [paidRow] = await sql`select * from registration where id = ${row.id}`;
      await changeRegistration(db, verifiedActor, staffInput(paidRow, RegistrationAction.CorrectPayment));
      const [unpaid] = await sql`select * from registration where id = ${row.id}`;
      expect((await changeRegistration(db, verifiedActor, staffInput(unpaid, RegistrationAction.MarkPaid))).jobs).toEqual([]);
      expect(await (await submit()).json()).toEqual(accepted);
      expect(messages).toHaveLength(2);
      expect(tokens).toHaveLength(7); expect(new Set(tokens).size).toBe(tokens.length);
      const jobs = await sql`select id, kind, state from crm_email_job where registration_id = ${row.id} order by kind`;
      expect(jobs).toHaveLength(2); expect(jobs.every(job => job.state === "sent")).toBe(true);
      expect(messages.map(message => message.key).sort()).toEqual(jobs.map(job => job.id).sort());
      expect(messages[0].payload).toMatchObject({ reply_to: registrationConfig.EMAIL_REPLY_TO, to: [fixture.answers.email] });
      expect(messages[0].payload.attachments).toHaveLength(1);
      expect(messages[1].payload.attachments).toBeUndefined();
      expect(messages[1].payload.subject).toContain("Payment acknowledged");
      const [course] = await sql`select slug from workshop where id = ${fixture.courseId}`;
      const catalogue = await getPublicWorkshopBySlug(db, course.slug);
      expect(catalogue.sessions.find(session => session.id === fixture.sessions[0])).toMatchObject({ capacity: 1, seatsLeft: 0, status: "open" });
      for (const privateValue of [fixture.answers.email, row.reference, "1234567890", "idempotencyKey", "emailJobs", "reserved"])
        expect(JSON.stringify(catalogue)).not.toContain(privateValue);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.mocked(getDb).mockReset(); }
  });

  it("accepts a group registration through the existing registrations endpoint", async () => {
    const fixture = await groupIntakeFixture();
    const key = randomUUID();
    vi.mocked(getDb).mockReturnValue(db);
    for (const [name, value] of Object.entries({ SITE_ORIGINS: "https://website.test", REGISTRATION_INTAKE_ENABLED: "true" })) {
      vi.stubEnv(name, value);
    }
    try {
      const response = await handleRegistration(new Request("https://portal.test/api/registrations", {
        method: "POST",
        headers: { Origin: "https://website.test", "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ ...fixture.answers, website: "", turnstileToken: "" })
      }));
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({ accepted: true, reference: `AD-${fixture.courseCode}-0001`, isPaid: false });
      expect((await sql`select participant_count, total_price_centavos from registration_booking where idempotency_key = ${key}`)[0])
        .toEqual({ participant_count: 3, total_price_centavos: 30000 });
    } finally {
      vi.unstubAllEnvs();
      vi.mocked(getDb).mockReset();
    }
  });

  async function staffRegistration(capacity = 20) {
    const fixture = await intakeFixture(capacity);
    const key = randomUUID();
    const accepted = await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now);
    const [row] = await sql`select * from registration where idempotency_key = ${key}`;
    return { ...fixture, id: row.id as string, row, accepted };
  }

  function staffInput(row: Record<string, unknown>, action: RegistrationAction, extra = {}) {
    const reviewed = z.object({ id: z.uuid(), updated_at: z.date() }).parse(row);
    return registrationActionSchema.parse({ id: reviewed.id, action, expectedUpdatedAt: reviewed.updated_at.toISOString(),
      expectedIsPaid: action === RegistrationAction.CorrectPayment,
      ...(action === RegistrationAction.MarkPaid ? { paymentMethod: "bank", paidAmountCentavos: 10000,
        payerName: "Synthetic Payer", providerTransactionReference: "synthetic-transaction" } : { reason: "Synthetic staff reason" }), ...extra });
  }

  it("lists registrations with literal search, lifecycle filters and pagination before limiting", async () => {
    const fixture = await intakeFixture();
    const marker = `Filter_${randomUUID()}%`;
    const ids: string[] = [];
    for (let index = 0; index < 4; index++) {
      const key = randomUUID();
      await saveRegistrationIntake(db, { ...fixture.answers, email: `${randomUUID()}@company.test`,
        fullName: index === 3 ? marker.replace("_", "X").replace("%", "anything") : marker }, key, registrationConfig, now);
      const [row] = await sql`select * from registration where idempotency_key = ${key}`;
      ids.push(row.id);
      if (index === 1) await changeRegistration(db, actor, staffInput(row, RegistrationAction.MarkPaid));
      if (index === 2) await changeRegistration(db, actor, staffInput(row, RegistrationAction.Cancel));
    }
    const list = (extra = {}) => registrationListSchema.parse({ workshopSessionId: fixture.sessions[0], search: marker, ...extra });
    const first = await listRegistrations(db, list({ filter: "all", limit: 2 }));
    const second = await listRegistrations(db, list({ filter: "all", limit: 2, offset: 2 }));
    expect(first.hasMore).toBe(true); expect(second.hasMore).toBe(false);
    expect([...first.items, ...second.items].map(row => row.id).sort()).toEqual(ids.slice(0, 3).sort());
    for (const filter of ["paid", "unpaid", "cancelled"]) expect((await listRegistrations(db, list({ filter }))).items).toHaveLength(1);
    const active = await listRegistrations(db, list());
    expect(active.items).toHaveLength(2);
    expect(active.items[0]).not.toHaveProperty("idempotencyKey");
    expect(active.items[0]).not.toHaveProperty("payloadHash");
    expect((await listRegistrations(db, list({ filter: "all", search: first.items[0].reference }))).items).toHaveLength(1);
    expect((await listRegistrations(db, { ...list(), workshopSessionId: fixture.sessions[1] })).items).toHaveLength(0);
    const session = await registrationSessionDetail(db, fixture.sessions[0]);
    expect(session.counts).toEqual({ reserved: 3, remaining: 17, paid: 1, unpaid: 2, cancelled: 1 });
  });

  it("lists staff sessions with seat totals, workshop filtering, date filters and stable pagination", async () => {
    const fixture = await staffRegistration();
    await sql`update workshop_session set date = '2020-01-12', end_date = '2020-01-12' where id = ${fixture.sessions[1]}`;
    const page = (extra = {}) => registrationSessionListSchema.parse({ workshopId: fixture.courseId, when: "all", ...extra });
    const first = await listRegistrationSessions(db, page({ limit: 1 }));
    const second = await listRegistrationSessions(db, page({ limit: 1, offset: 1 }));
    expect(first.hasMore).toBe(true); expect(second.hasMore).toBe(false);
    expect([...first.items, ...second.items].map(row => row.id).sort()).toEqual([...fixture.sessions].sort());
    expect((await listRegistrationSessions(db, page({ when: "past" }))).items.map(row => row.id)).toEqual([fixture.sessions[1]]);
    expect((await listRegistrationSessions(db, page({ when: "upcoming" }))).items.map(row => row.id)).toEqual([fixture.sessions[0]]);
    await sql`update workshop_session set status = 'closed' where id = ${fixture.sessions[1]}`;
    expect((await listRegistrationSessions(db, page({ status: "closed", limit: 1 }))).items.map(row => row.id)).toEqual([fixture.sessions[1]]);
    expect((await listRegistrationSessions(db, page({ status: "closed", when: "upcoming" }))).items).toEqual([]);
    expect((await listRegistrationSessions(db, page({ status: "closed", when: "past" }))).items.map(row => row.id)).toEqual([fixture.sessions[1]]);
    expect((await registrationSessionDetail(db, fixture.sessions[0])).counts).toEqual({ reserved: 1, remaining: 19, paid: 0, unpaid: 1, cancelled: 0 });
    await expect(registrationSessionDetail(db, randomUUID())).rejects.toMatchObject({ status: 404, code: "registration_session_not_found" });
  });

  it("records payment verification and a reasoned correction without releasing a seat or duplicating E2", async () => {
    const fixture = await staffRegistration(1);
    const marked = await changeRegistration(db, actor, staffInput(fixture.row, RegistrationAction.MarkPaid));
    expect(marked.isPaid).toBe(true);
    const [paid] = await sql`select * from registration where id = ${fixture.id}`;
    expect(paid).toMatchObject({ reference: fixture.row.reference, payment_method: "bank", paid_amount_centavos: 10000, payer_name: "Synthetic Payer",
      provider_transaction_reference: "synthetic-transaction", verified_by: actor.id });
    expect(paid.verified_at).toBeInstanceOf(Date);
    const corrected = await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment, { reason: "Wrong registration selected" }));
    expect(corrected.isPaid).toBe(false);
    const [unpaid] = await sql`select * from registration where id = ${fixture.id}`;
    expect(unpaid).toMatchObject({ reference: fixture.row.reference, payment_method: paid.payment_method, paid_amount_centavos: paid.paid_amount_centavos,
      payer_name: paid.payer_name, verified_at: paid.verified_at, verified_by: paid.verified_by });
    expect((await registrationSessionDetail(db, fixture.sessions[0])).counts.reserved).toBe(1);
    expect((await sql`select kind, state from crm_email_job where registration_id = ${fixture.id}`))
      .toEqual(expect.arrayContaining([{ kind: "payment_instructions", state: "skipped" }, { kind: "payment_acknowledgment", state: "pending" }]));
    const history = await sql`select changes from activity_log where entity_type = 'registration' and entity_id = ${fixture.id} order by created_at`;
    expect(history).toHaveLength(2);
    expect(history[0].changes.isPaid).toEqual({ from: false, to: true });
    expect(history[1].changes.isPaid).toEqual({ from: true, to: false });
    expect(history[1].changes.reason.to).toBe("Wrong registration selected");
    expect(history[1].changes.actor.to).toEqual({ id: actor.id, name: actor.name, email: actor.email });
    const again = await changeRegistration(db, actor, staffInput(unpaid, RegistrationAction.MarkPaid, { providerTransactionReference: "correct-transaction" }));
    expect(again.isPaid).toBe(true);
    expect((await sql`select reference from registration where id = ${fixture.id}`)[0].reference).toBe(fixture.row.reference);
    expect((await sql`select count(*)::int as total from crm_email_job where registration_id = ${fixture.id}`)[0].total).toBe(2);
  });

  it("rejects concurrent and stale actions, including a Paid-to-Unpaid round trip", async () => {
    const fixture = await staffRegistration();
    const staleCancel = staffInput(fixture.row, RegistrationAction.Cancel);
    const results = await Promise.allSettled([
      changeRegistration(db, actor, staffInput(fixture.row, RegistrationAction.MarkPaid)),
      changeRegistration(db, actor, staffInput(fixture.row, RegistrationAction.MarkPaid))
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const failure = results.find(result => result.status === "rejected") as PromiseRejectedResult;
    expect(failure.reason).toMatchObject({ status: 409, code: "registration_status_changed" });
    await expect(changeRegistration(db, actor, staleCancel)).rejects.toMatchObject({ code: "registration_status_changed" });
    const [paid] = await sql`select * from registration where id = ${fixture.id}`;
    await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
    await expect(changeRegistration(db, actor, staleCancel)).rejects.toMatchObject({ code: "registration_status_changed" });
    expect((await sql`select count(*)::int as total from activity_log where entity_type = 'registration' and entity_id = ${fixture.id}`)[0].total).toBe(2);
  });

  it("cancels only unpaid registrations, releases capacity and prevents later changes", async () => {
    const fixture = await staffRegistration(1);
    const result = await changeRegistration(db, actor, staffInput(fixture.row, RegistrationAction.Cancel, { reason: "Customer withdrew" }));
    expect(result.cancelledAt).toBeInstanceOf(Date);
    const [cancelled] = await sql`select * from registration where id = ${fixture.id}`;
    expect(cancelled).toMatchObject({ reference: fixture.row.reference, cancelled_by: actor.id, cancellation_reason: "Customer withdrew", is_paid: false });
    expect((await registrationSessionDetail(db, fixture.sessions[0])).counts).toEqual({ reserved: 0, remaining: 1, paid: 0, unpaid: 0, cancelled: 1 });
    await expect(changeRegistration(db, actor, staffInput(cancelled, RegistrationAction.MarkPaid))).rejects.toMatchObject({ code: "registration_cancelled" });
    await expect(changeRegistration(db, actor, staffInput(cancelled, RegistrationAction.Cancel))).rejects.toMatchObject({ code: "registration_cancelled" });
    expect((await saveRegistrationIntake(db, fixture.answers, randomUUID(), registrationConfig, now)).response.reference)
      .toBe(`AD-${fixture.courseCode}-0002`);
    expect((await sql`select count(*)::int as total from activity_log where entity_type = 'registration' and entity_id = ${fixture.id}`)[0].total).toBe(1);
  });

  it.each([RegistrationAction.MarkPaid, RegistrationAction.Cancel] as const)("rolls back %s and email suppression if audit persistence fails", async action => {
    const fixture = await staffRegistration();
    await sql`alter table activity_log add constraint registration_test_reject_audit check (entity_type <> 'registration') not valid`;
    try {
      await expect(changeRegistration(db, actor, staffInput(fixture.row, action))).rejects.toSatisfy(error => code(error) === "23514");
      const [row] = await sql`select * from registration where id = ${fixture.id}`;
      expect(row.is_paid).toBe(false); expect(row.cancelled_at).toBeNull(); expect(row.verified_at).toBeNull();
      expect(row.updated_at).toEqual(fixture.row.updated_at);
      expect(await sql`select id from crm_email_job where registration_id = ${fixture.id} and kind = 'payment_acknowledgment'`).toHaveLength(0);
      expect((await sql`select state from crm_email_job where id = ${fixture.accepted.jobs[0]}`)[0].state).toBe("pending");
    } finally { await sql`alter table activity_log drop constraint registration_test_reject_audit`; }
  });

  it("returns safe details, verification, seat counts and paginated history without request keys or email payloads", async () => {
    const fixture = await staffRegistration();
    await changeRegistration(db, actor, staffInput(fixture.row, RegistrationAction.MarkPaid));
    const [paid] = await sql`select * from registration where id = ${fixture.id}`;
    await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
    const page = registrationDetailSchema.parse({ id: fixture.id, limit: 1 });
    const detail = await registrationDetail(db, fixture.id, page);
    expect(detail).toMatchObject({ reference: fixture.accepted.response.reference, occupation: "Trainer", isPaid: false, verifiedBy: actor.id });
    expect(detail).not.toHaveProperty("idempotencyKey"); expect(detail).not.toHaveProperty("payloadHash");
    expect(detail.emailJobs[0]).not.toHaveProperty("payload"); expect(detail.emailJobs[0]).not.toHaveProperty("providerId");
    expect(detail.session.counts.reserved).toBe(1);
    expect(detail.history).toHaveLength(1); expect(detail.historyHasMore).toBe(true);
    expect(detail.history[0].changes.reason?.to).toBe("Synthetic staff reason");
    expect((await registrationDetail(db, fixture.id, { ...page, offset: 1 })).historyHasMore).toBe(false);
    const missingId = randomUUID();
    await expect(registrationDetail(db, missingId, { ...page, id: missingId })).rejects.toMatchObject({ status: 404, code: "registration_not_found" });
    await expect(changeRegistration(db, actor, staffInput({ ...fixture.row, id: missingId }, RegistrationAction.MarkPaid)))
      .rejects.toMatchObject({ status: 404, code: "registration_not_found" });
  });

  it("returns staff names independently of paginated registration history", async () => {
    const fixture = await staffRegistration();
    const page = registrationDetailSchema.parse({ id: fixture.id, limit: 20 });
    expect(await registrationDetail(db, fixture.id, page)).toMatchObject({ verifiedByName: null, cancelledByName: null });
    await changeRegistration(db, actor, staffInput(fixture.row, RegistrationAction.MarkPaid));
    const [paid] = await sql`select * from registration where id = ${fixture.id}`;
    await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
    const [unpaid] = await sql`select * from registration where id = ${fixture.id}`;
    await changeRegistration(db, actor, staffInput(unpaid, RegistrationAction.Cancel));
    await sql`insert into activity_log (user_id, action, entity_type, entity_id, changes, created_at)
      select ${actor.id}, 'status_change', 'registration', ${fixture.id}, '{}', now() + interval '1 minute'
      from generate_series(1, 20)`;
    const detail = await registrationDetail(db, fixture.id, page);
    expect(detail.history).toHaveLength(20);
    expect(detail.history.every(entry => !entry.changes.actor)).toBe(true);
    expect(detail.historyHasMore).toBe(true);
    for (const offset of [0, 20, 40]) {
      expect(await registrationDetail(db, fixture.id, { ...page, offset }))
        .toMatchObject({ verifiedByName: actor.name, cancelledByName: actor.name });
    }
  });

  it("retries only email jobs belonging to that registration and audits the verified actor", async () => {
    const fixture = await staffRegistration();
    const other = await staffRegistration();
    const jobId = fixture.accepted.jobs[0];
    const capture = vi.fn<EmailTransport>(async (_payload, key) => ({ id: `captured-${key}` }));
    await expect(retryRegistrationEmail(db, other.id, jobId, actor, "unused", capture)).rejects.toMatchObject({ code: "email_job_not_found" });
    const corporate = await savedInquiry();
    await expect(retryRegistrationEmail(db, fixture.id, corporate.jobs[0], actor, "unused", capture)).rejects.toMatchObject({ code: "email_job_not_found" });
    const [e2] = await sql`insert into crm_email_job (registration_id, kind, payload) values (${fixture.id}, 'payment_acknowledgment', '{}') returning id`;
    expect((await retryRegistrationEmail(db, fixture.id, e2.id, actor, "unused", capture)).state).toBe("pending");
    expect(capture).not.toHaveBeenCalled();
    const result = await retryRegistrationEmail(db, fixture.id, jobId, actor, "unused", capture);
    expect(result.state).toBe("sent"); expect(result).not.toHaveProperty("payload");
    expect(capture.mock.calls[0][1]).toBe(jobId);
    const detail = await registrationDetail(db, fixture.id, registrationDetailSchema.parse({ id: fixture.id }));
    expect(detail.history[0].changes.emailRetry?.to).toMatchObject({ jobId, state: "sending", attemptCount: 1 });
    expect(detail.history[0].changes.actor?.to).toEqual({ id: actor.id, name: actor.name, email: actor.email });
    await expect(retryRegistrationEmail(db, fixture.id, jobId, actor, "unused", capture)).rejects.toMatchObject({ code: "email_not_retryable" });
    expect(capture).toHaveBeenCalledOnce();
  });

  it("does not claim an active lease, permits expired-lease recovery and stops after the provider window", async () => {
    const fixture = await staffRegistration();
    const jobId = fixture.accepted.jobs[0];
    await sql`update crm_email_job set state = 'sending', attempt_count = 1, first_attempt_at = now(), last_attempt_at = now(),
      lease_expires_at = now() + interval '1 minute' where id = ${jobId}`;
    const capture = vi.fn<EmailTransport>(async (_payload, key) => ({ id: `captured-${key}` }));
    await expect(retryRegistrationEmail(db, fixture.id, jobId, actor, "unused", capture)).rejects.toMatchObject({ code: "email_not_retryable" });
    expect(capture).not.toHaveBeenCalled();
    await sql`update crm_email_job set lease_expires_at = now() - interval '1 minute' where id = ${jobId}`;
    expect((await retryRegistrationEmail(db, fixture.id, jobId, actor, "unused", capture)).state).toBe("sent");
    const expired = await staffRegistration();
    await sql`update crm_email_job set state = 'failed', attempt_count = 1, first_attempt_at = now() - interval '25 hours',
      last_attempt_at = now() - interval '25 hours' where id = ${expired.accepted.jobs[0]}`;
    expect((await retryRegistrationEmail(db, expired.id, expired.accepted.jobs[0], actor, "unused", capture)).state).toBe("needs_reconciliation");
    expect(capture).toHaveBeenCalledOnce();
  });

  it("keeps failed retries retryable and rolls back a claim when its audit write fails", async () => {
    const fixture = await staffRegistration();
    const jobId = fixture.accepted.jobs[0];
    const fail = vi.fn<EmailTransport>(async () => { throw new Error("synthetic provider failure"); });
    expect((await retryRegistrationEmail(db, fixture.id, jobId, actor, "unused", fail)).state).toBe("failed");
    const capture = vi.fn<EmailTransport>(async (_payload, key) => ({ id: `captured-${key}` }));
    await sql`alter table activity_log add constraint registration_test_reject_retry_audit check (entity_type <> 'registration') not valid`;
    try {
      await expect(retryRegistrationEmail(db, fixture.id, jobId, actor, "unused", capture)).rejects.toSatisfy(error => code(error) === "23514");
      expect(capture).not.toHaveBeenCalled();
      expect((await sql`select state, attempt_count from crm_email_job where id = ${jobId}`)[0]).toMatchObject({ state: "failed", attempt_count: 1 });
    } finally { await sql`alter table activity_log drop constraint registration_test_reject_retry_audit`; }
    expect((await retryRegistrationEmail(db, fixture.id, jobId, actor, "unused", capture)).state).toBe("sent");
    expect(fail.mock.calls[0][1]).toBe(capture.mock.calls[0][1]);
  });

  async function acknowledgedRegistration() {
    const fixture = await staffRegistration();
    await sql`update registration set email = 'customer@company.test' where id = ${fixture.id}`;
    const marked = await changeRegistration(db, actor, staffInput(fixture.row, RegistrationAction.MarkPaid));
    const [job] = await sql`select * from crm_email_job where id = ${marked.jobs[0]}`;
    return { ...fixture, marked, job };
  }

  it("queues E2 atomically with payment and audit, then sends only once across correction and re-payment", async () => {
    const fixture = await acknowledgedRegistration();
    expect(fixture.marked.jobs).toEqual([fixture.job.id]);
    expect(fixture.job).toMatchObject({ kind: "payment_acknowledgment", state: "pending", attempt_count: 0 });
    expect(fixture.job.payload.text).toContain(fixture.accepted.response.reference);
    const capture = vi.fn<EmailTransport>(async (_payload, key) => {
      const [paid] = await sql`select is_paid from registration where id = ${fixture.id}`;
      expect(paid.is_paid).toBe(true);
      expect((await sql`select id from activity_log where entity_type = 'registration' and entity_id = ${fixture.id}`)).toHaveLength(1);
      return { id: `captured-${key}` };
    });
    await sendEmailJob(db, fixture.job.id, "unused", capture);
    const [paid] = await sql`select * from registration where id = ${fixture.id}`;
    const correction = await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
    expect(correction.jobs).toEqual([]);
    const [unpaid] = await sql`select * from registration where id = ${fixture.id}`;
    const again = await changeRegistration(db, actor, staffInput(unpaid, RegistrationAction.MarkPaid));
    expect(again.jobs).toEqual([]);
    await sendEmailJob(db, fixture.job.id, "unused", capture);
    expect(capture).toHaveBeenCalledOnce();
    expect(capture.mock.calls[0]).toEqual([fixture.job.payload, fixture.job.id]);
    expect(await sql`select id from crm_email_job where registration_id = ${fixture.id} and kind = 'payment_acknowledgment'`).toHaveLength(1);
  });

  it("pauses unsent E2 while Unpaid and reuses its exact snapshot and key after re-payment", async () => {
    const fixture = await acknowledgedRegistration();
    const [paid] = await sql`select * from registration where id = ${fixture.id}`;
    await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
    const capture = vi.fn<EmailTransport>(async (_payload, key) => ({ id: `captured-${key}` }));
    expect((await retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture)).state).toBe("pending");
    expect(capture).not.toHaveBeenCalled();
    expect((await sql`select attempt_count from crm_email_job where id = ${fixture.job.id}`)[0].attempt_count).toBe(0);
    const [unpaid] = await sql`select * from registration where id = ${fixture.id}`;
    const again = await changeRegistration(db, actor, staffInput(unpaid, RegistrationAction.MarkPaid));
    expect(again.jobs).toEqual([fixture.job.id]);
    expect((await retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture)).state).toBe("sent");
    expect(capture.mock.calls[0]).toEqual([fixture.job.payload, fixture.job.id]);
    const detail = await registrationDetail(db, fixture.id, registrationDetailSchema.parse({ id: fixture.id }));
    expect(detail.history[0].changes.emailRetry?.to).toMatchObject({ jobId: fixture.job.id, attemptCount: 1 });
    expect(detail.emailJobs.find(job => job.id === fixture.job.id)).not.toHaveProperty("payload");
  });

  it("retries failed E2 with the same provider key and preserves its first snapshot after CMS edits", async () => {
    const fixture = await acknowledgedRegistration();
    const fail = vi.fn<EmailTransport>(async () => { throw new Error("Synthetic timeout after provider request"); });
    await sendEmailJob(db, fixture.job.id, "unused", fail);
    expect((await sql`select state from crm_email_job where id = ${fixture.job.id}`)[0].state).toBe("failed");
    await sql`update workshop set title = 'Edited after snapshot' where id = ${fixture.courseId}`;
    const capture = vi.fn<EmailTransport>(async (_payload, key) => ({ id: `captured-${key}` }));
    expect((await retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture)).state).toBe("sent");
    expect(fail.mock.calls[0]).toEqual(capture.mock.calls[0]);
    expect(capture.mock.calls[0]).toEqual([fixture.job.payload, fixture.job.id]);
    await expect(retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture))
      .rejects.toMatchObject({ code: "email_not_retryable" });
  });

  it("audits E2 retry claims atomically and sends only one concurrent attempt", async () => {
    const fixture = await acknowledgedRegistration();
    const capture = vi.fn<EmailTransport>(async (_payload, key) => ({ id: `captured-${key}` }));
    await sql`alter table activity_log add constraint synthetic_reject_e2_retry check (entity_type <> 'registration') not valid`;
    try {
      await expect(retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture))
        .rejects.toSatisfy(error => code(error) === "23514");
      expect(capture).not.toHaveBeenCalled();
      expect((await sql`select state, attempt_count from crm_email_job where id = ${fixture.job.id}`)[0])
        .toMatchObject({ state: "pending", attempt_count: 0 });
    } finally { await sql`alter table activity_log drop constraint synthetic_reject_e2_retry`; }
    const attempts = await Promise.allSettled([
      retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture),
      retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture)
    ]);
    expect(attempts.some(result => result.status === "fulfilled")).toBe(true);
    for (const result of attempts) if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "email_not_retryable" });
    expect(capture).toHaveBeenCalledOnce();
    expect((await sql`select state, attempt_count from crm_email_job where id = ${fixture.job.id}`)[0])
      .toMatchObject({ state: "sent", attempt_count: 1 });
  });

  it("recovers expired E2 leases and requires reconciliation beyond the provider window even after re-payment", async () => {
    const fixture = await acknowledgedRegistration();
    await sql`update crm_email_job set state = 'sending', attempt_count = 1, first_attempt_at = now(), last_attempt_at = now(),
      lease_expires_at = now() + interval '1 minute' where id = ${fixture.job.id}`;
    const capture = vi.fn<EmailTransport>(async (_payload, key) => ({ id: `captured-${key}` }));
    await expect(retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture)).rejects.toMatchObject({ code: "email_not_retryable" });
    await sql`update crm_email_job set lease_expires_at = now() - interval '1 minute' where id = ${fixture.job.id}`;
    expect((await retryRegistrationEmail(db, fixture.id, fixture.job.id, actor, "unused", capture)).state).toBe("sent");
    const expired = await acknowledgedRegistration();
    await sql`update crm_email_job set state = 'failed', attempt_count = 1, first_attempt_at = now() - interval '25 hours',
      last_attempt_at = now() - interval '25 hours' where id = ${expired.job.id}`;
    const [paid] = await sql`select * from registration where id = ${expired.id}`;
    await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
    const [unpaid] = await sql`select * from registration where id = ${expired.id}`;
    await changeRegistration(db, actor, staffInput(unpaid, RegistrationAction.MarkPaid));
    expect((await retryRegistrationEmail(db, expired.id, expired.job.id, actor, "unused", capture)).state).toBe("needs_reconciliation");
    expect(capture).toHaveBeenCalledOnce();
    const [repaid] = await sql`select * from registration where id = ${expired.id}`;
    await changeRegistration(db, actor, staffInput(repaid, RegistrationAction.CorrectPayment));
    const [corrected] = await sql`select * from registration where id = ${expired.id}`;
    expect((await changeRegistration(db, actor, staffInput(corrected, RegistrationAction.MarkPaid))).jobs).toEqual([]);
  });

  it("rolls back payment, E1 suppression and audit if E2 persistence or configuration fails", async () => {
    const fixture = await staffRegistration();
    const input = staffInput(fixture.row, RegistrationAction.MarkPaid);
    await expect(saveRegistrationChange(db, actor, input)).rejects.toMatchObject({ code: "email_unavailable" });
    await expect(saveRegistrationChange(db, actor, input, { ...registrationConfig, REGISTRATION_EMAIL_ENABLED: true,
      EMAIL_FROM: "Team <team@example.invalid>" })).rejects.toMatchObject({ code: "email_unavailable" });
    await sql`alter table crm_email_job add constraint synthetic_reject_e2 check (kind <> 'payment_acknowledgment') not valid`;
    try {
      await expect(changeRegistration(db, actor, input)).rejects.toSatisfy(error => code(error) === "23514");
      expect((await sql`select is_paid, verified_at from registration where id = ${fixture.id}`)[0]).toMatchObject({ is_paid: false, verified_at: null });
      expect((await sql`select state from crm_email_job where id = ${fixture.accepted.jobs[0]}`)[0].state).toBe("pending");
      expect(await sql`select id from activity_log where entity_type = 'registration' and entity_id = ${fixture.id}`).toHaveLength(0);
      expect(await sql`select id from crm_email_job where registration_id = ${fixture.id} and kind = 'payment_acknowledgment'`).toHaveLength(0);
    } finally { await sql`alter table crm_email_job drop constraint synthetic_reject_e2`; }
  });

  it("suppresses E2 for cancelled records and cannot recall an acknowledgment already in flight", async () => {
    const fixture = await acknowledgedRegistration();
    const capture = vi.fn<EmailTransport>(async (_payload, key) => {
      const [paid] = await sql`select * from registration where id = ${fixture.id}`;
      await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
      return { id: `captured-${key}` };
    });
    await sendEmailJob(db, fixture.job.id, "unused", capture);
    expect((await sql`select is_paid from registration where id = ${fixture.id}`)[0].is_paid).toBe(false);
    expect((await sql`select state from crm_email_job where id = ${fixture.job.id}`)[0].state).toBe("sent");
    const cancelled = await acknowledgedRegistration();
    const [paid] = await sql`select * from registration where id = ${cancelled.id}`;
    await changeRegistration(db, actor, staffInput(paid, RegistrationAction.CorrectPayment));
    const [unpaid] = await sql`select * from registration where id = ${cancelled.id}`;
    await changeRegistration(db, actor, staffInput(unpaid, RegistrationAction.Cancel));
    const skipped = await retryRegistrationEmail(db, cancelled.id, cancelled.job.id, actor, "unused", capture);
    expect(skipped).toMatchObject({ state: "skipped", lastErrorCode: "payment_acknowledgment_obsolete", attemptCount: 0 });
    expect(capture).toHaveBeenCalledOnce();
  });

  function saveRegistration(sessionId: string, courseCode: string, overrides: Partial<typeof registration.$inferInsert> = {}) {
    return db.transaction(async tx => {
      const reference = await allocateRegistrationReference(tx, courseCode);
      const [row] = await tx.insert(registration).values({
        fullName: "Synthetic Registrant", email: `${randomUUID()}@example.invalid`, phone: "+639171234567",
        workshopSessionId: sessionId, reference, occupation: "Trainer", salaryRange: "Prefer not to say",
        consentAt: now, priceCentavos: 10000, idempotencyKey: randomUUID(), payloadHash: "b".repeat(64), ...overrides
      }).returning();
      return row;
    });
  }

  it("allocates unique course-wide references concurrently across runs and independent courses", async () => {
    const fixture = await workshopFixture();
    const rows = await Promise.all(Array.from({ length: 12 }, (_, index) =>
      saveRegistration(fixture.sessions[index % 2], fixture.courseCode)));
    expect(rows.map(row => row.reference).sort()).toEqual(Array.from({ length: 12 }, (_, index) =>
      `AD-${fixture.courseCode}-${String(index + 1).padStart(4, "0")}`));
    const other = await workshopFixture();
    expect((await saveRegistration(other.sessions[0], other.courseCode)).reference).toBe(`AD-${other.courseCode}-0001`);
    await sql`update registration_reference_counter set last_number = 9999 where course_code = ${other.courseCode}`;
    expect((await saveRegistration(other.sessions[0], other.courseCode)).reference).toBe(`AD-${other.courseCode}-10000`);
    await expect(db.transaction(tx => allocateRegistrationReference(tx, "invalid-code")))
      .rejects.toSatisfy(error => code(error) === "23514");
  });

  it("rolls back a failed registration's counter, permits separate runs, and never reuses cancelled references", async () => {
    const fixture = await workshopFixture();
    const email = `${randomUUID()}@example.invalid`;
    const attempts = await Promise.allSettled([0, 1].map(() => saveRegistration(fixture.sessions[0], fixture.courseCode, { email })));
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(code((attempts.find(result => result.status === "rejected") as PromiseRejectedResult).reason)).toBe("23505");
    const [first] = await sql`select * from registration where workshop_session_id = ${fixture.sessions[0]}`;
    expect(first.reference).toBe(`AD-${fixture.courseCode}-0001`);
    expect((await saveRegistration(fixture.sessions[1], fixture.courseCode, { email })).reference).toBe(`AD-${fixture.courseCode}-0002`);
    await sql`update registration set cancelled_at = now(), cancelled_by = ${actor.id}, cancellation_reason = 'Requested'
      where id = ${first.id}`;
    expect((await saveRegistration(fixture.sessions[0], fixture.courseCode, { email })).reference).toBe(`AD-${fixture.courseCode}-0003`);
    expect((await sql`select reference from registration where id = ${first.id}`)[0].reference).toBe(first.reference);
  });

  it("preserves submitted data, saved price and reference, and restricts missing/deleted sessions", async () => {
    const fixture = await workshopFixture();
    const row = await saveRegistration(fixture.sessions[0], fixture.courseCode, { city: "Cebu City" });
    expect(row).toMatchObject({ city: "Cebu City", occupation: "Trainer", salaryRange: "Prefer not to say",
      consentAt: now, priceCentavos: 10000, isPaid: false, cancelledAt: null });
    await sql`update workshop_session set price_centavos = 20000 where id = ${fixture.sessions[0]}`;
    expect((await sql`select price_centavos from registration where id = ${row.id}`)[0].price_centavos).toBe(10000);
    await expect(sql`delete from workshop_session where id = ${fixture.sessions[0]}`)
      .rejects.toMatchObject({ constraint_name: "registration_workshop_session_id_workshop_session_id_fkey" });
    await expect(saveRegistration(randomUUID(), fixture.courseCode)).rejects.toSatisfy(error => code(error) === "23503");
    for (const invalid of [{ email: " Mixed@Example.invalid " }, { payloadHash: "bad" }, { priceCentavos: -1 }, { reference: "invalid" }]) {
      await expect(saveRegistration(fixture.sessions[0], fixture.courseCode, invalid))
        .rejects.toSatisfy(error => code(error) === "23514");
    }
  });

  it("requires complete payment verification, retains it on correction, and validates cancellation", async () => {
    const fixture = await workshopFixture();
    const row = await saveRegistration(fixture.sessions[0], fixture.courseCode);
    await expect(sql`update registration set is_paid = true where id = ${row.id}`)
      .rejects.toSatisfy(error => code(error) === "23514");
    await expect(sql`update registration set paid_amount_centavos = -1 where id = ${row.id}`)
      .rejects.toSatisfy(error => code(error) === "23514");
    await sql`update registration set is_paid = true, payment_method = 'bank', paid_amount_centavos = 10000,
      payer_name = 'Synthetic Payer', provider_transaction_reference = 'SYNTHETIC-001', verified_at = now(), verified_by = ${actor.id}
      where id = ${row.id}`;
    await expect(sql`update registration set cancelled_at = now(), cancelled_by = ${actor.id}, cancellation_reason = 'Test'
      where id = ${row.id}`).rejects.toSatisfy(error => code(error) === "23514");
    await sql`update registration set is_paid = false where id = ${row.id}`;
    const [corrected] = await sql`select * from registration where id = ${row.id}`;
    expect(corrected).toMatchObject({ is_paid: false, cancelled_at: null, paid_amount_centavos: 10000,
      verified_by: actor.id, payer_name: "Synthetic Payer", provider_transaction_reference: "SYNTHETIC-001" });
    await expect(sql`update registration set cancelled_at = now(), cancelled_by = ${actor.id}, cancellation_reason = ' '
      where id = ${row.id}`).rejects.toSatisfy(error => code(error) === "23514");
    await expect(sql`delete from "user" where id = ${actor.id}`)
      .rejects.toMatchObject({ constraint_name: "registration_verified_by_user_id_fkey" });
  });

  it("numbers a course after the highest number code and ignores letter codes", async () => {
    await expect(db.transaction(async (tx) => {
      await tx.insert(workshop).values([
        { slug: randomUUID(), title: "Synthetic numbered workshop", courseCode: "99999990" },
        { slug: randomUUID(), title: "Synthetic lettered workshop", courseCode: "ZZZZZZZZ" }
      ]);
      expect(await allocateCourseCode(tx)).toBe("99999991");
      throw new Error("Roll back the synthetic workshops.");
    })).rejects.toThrow("Roll back the synthetic workshops.");
  });

  it("gives each new workshop the next course number", async () => {
    const first = await createWorkshop(db, actor, { title: "Synthetic first workshop", clientIds: [] });
    const second = await createWorkshop(db, actor, { title: "Synthetic second workshop", clientIds: [] });
    const codes = await sql`select id, course_code from workshop where id in (${first.id}, ${second.id})`;
    const codeOf = (id: string) => Number(codes.find(row => row.id === id)?.course_code);
    expect(codeOf(second.id)).toBe(codeOf(first.id) + 1);
    const [firstRow] = await sql`select slug, course_code from workshop where id = ${first.id}`;
    expect(firstRow.slug).toBe(`synthetic-first-workshop-${firstRow.course_code}`);
  });

  it("keeps the course code when the CMS saves a workshop with registrations", async () => {
    const fixture = await workshopFixture();
    const row = await saveRegistration(fixture.sessions[1], fixture.courseCode);
    const [course] = await db.select().from(workshop).where(eq(workshop.id, fixture.courseId));
    const values = workshopSaveSchema.parse({ ...course, title: "Renamed synthetic workshop", tagIds: [], clientIds: [],
      primerVideoUrl: course.primerVideoUrl ?? "", defaultVenueMapUrl: course.defaultVenueMapUrl ?? "" });
    await updateWorkshop(db, actor, { id: fixture.courseId, values });
    expect((await sql`select course_code from workshop where id = ${fixture.courseId}`)[0].course_code).toBe(fixture.courseCode);
    expect((await sql`select reference from registration where id = ${row.id}`)[0].reference).toBe(row.reference);
  });

  it("requires exactly one owner for request keys and the correct owner for each email kind", async () => {
    const fixture = await workshopFixture();
    const row = await saveRegistration(fixture.sessions[0], fixture.courseCode);
    const inquiry = await savedInquiry();
    await sql`insert into crm_submission_key (key, payload_hash, registration_id)
      values (${row.idempotencyKey}, ${row.payloadHash}, ${row.id})`;
    const duplicateKey = randomUUID();
    await sql`insert into crm_submission_key (key, payload_hash, registration_id)
      values (${duplicateKey}, ${"c".repeat(64)}, ${row.id})`;
    const [original] = await sql`select idempotency_key, payload_hash from registration where id = ${row.id}`;
    expect(original).toMatchObject({ idempotency_key: row.idempotencyKey, payload_hash: row.payloadHash });
    expect((await sql`select key from crm_submission_key where registration_id = ${row.id}`)).toHaveLength(2);
    await expect(sql`insert into crm_submission_key (key, payload_hash, corporate_inquiry_id, registration_id)
      values (${randomUUID()}, ${row.payloadHash}, ${inquiry.id}, ${row.id})`).rejects.toSatisfy(error => code(error) === "23514");
    await expect(sql`insert into crm_submission_key (key, payload_hash, registration_id)
      values (${row.idempotencyKey}, ${row.payloadHash}, ${row.id})`).rejects.toSatisfy(error => code(error) === "23505");
    await expect(sql`insert into crm_submission_key (key, payload_hash, registration_id)
      values (${randomUUID()}, ${row.payloadHash}, ${randomUUID()})`).rejects.toSatisfy(error => code(error) === "23503");
    for (const kind of ["corporate_acknowledgment", "corporate_notification", "corporate_overdue"]) {
      await expect(sql`insert into crm_email_job (registration_id, kind, payload) values (${row.id}, ${kind}, '{}'::jsonb)`)
        .rejects.toSatisfy(error => code(error) === "23514");
    }
    await expect(sql`insert into crm_email_job (corporate_inquiry_id, kind, payload)
      values (${inquiry.id}, 'payment_instructions', '{}'::jsonb)`).rejects.toSatisfy(error => code(error) === "23514");
    await expect(sql`insert into crm_email_job (corporate_inquiry_id, registration_id, kind, payload)
      values (${inquiry.id}, ${row.id}, 'payment_instructions', '{}'::jsonb)`).rejects.toSatisfy(error => code(error) === "23514");
  });

  it("stores one job of each registration kind and leaves E2 unclaimed while Unpaid", async () => {
    const fixture = await workshopFixture();
    const row = await saveRegistration(fixture.sessions[0], fixture.courseCode);
    const jobs = await sql`insert into crm_email_job (registration_id, kind, payload)
      values (${row.id}, 'payment_instructions', '{"subject":"Synthetic E1"}'::jsonb),
        (${row.id}, 'payment_acknowledgment', '{"subject":"Synthetic E2"}'::jsonb) returning id`;
    const capture = vi.fn<EmailTransport>(async (_payload, id) => ({ id: `captured-${id}` }));
    await sendEmailJob(db, jobs[1].id, "unused", capture);
    expect(capture).not.toHaveBeenCalled();
    expect((await sql`select state from crm_email_job where registration_id = ${row.id}`).every(job => job.state === "pending")).toBe(true);
    for (const kind of ["payment_instructions", "payment_acknowledgment"]) {
      await expect(sql`insert into crm_email_job (registration_id, kind, payload) values (${row.id}, ${kind}, '{}'::jsonb)`)
        .rejects.toSatisfy(error => code(error) === "23505");
    }
    const linked = await db.query.registration.findFirst({ where: { id: row.id }, with: { workshopSession: true, emailJobs: true } });
    expect(linked?.workshopSession?.id).toBe(fixture.sessions[0]);
    expect(linked?.emailJobs).toHaveLength(2);
  });

  it("persists admin contact settings, audits them and uses new values only for new email snapshots", async () => {
    const adminActor = { ...actor, role: "admin" as const };
    const first = { corporatePhone: "+639171234567", corporateReplyTo: "sales@company.test", registrationReplyTo: "workshops@company.test" };
    const second = { corporatePhone: "+639181234567", corporateReplyTo: "new-sales@company.test", registrationReplyTo: "new-workshops@company.test" };
    vi.stubEnv("CORPORATE_TEAM_PHONE", "+639001234567");
    vi.stubEnv("CORPORATE_REPLY_TO", "default-sales@company.test");
    vi.stubEnv("REGISTRATION_REPLY_TO", "default-workshops@company.test");
    vi.stubEnv("CORPORATE_EMAIL_ENABLED", "false");
    vi.stubEnv("CORPORATE_EMAIL_FROM", "Team <team@company.test>");
    vi.stubEnv("CORPORATE_INQUIRY_RECIPIENTS", "primary@company.test,secondary@company.test");
    vi.stubEnv("CORPORATE_PORTAL_URL", "https://portal.company.test");
    vi.stubEnv("REGISTRATION_EMAIL_ENABLED", "false");
    vi.stubEnv("REGISTRATION_EMAIL_FROM", "Team <team@company.test>");
    vi.stubEnv("REGISTRATION_PAYMENT_ACCOUNT_ID", registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID);
    try {
      expect(await readCrmContactOverrides(db)).toEqual({});
      expect(await getCrmContactSettings(db, adminActor)).toMatchObject({ isSaved: false, values: { corporateReplyTo: "default-sales@company.test" } });
      await expect(getCrmContactSettings(db, actor)).rejects.toThrow("admin_access_required");
      await expect(saveCrmContactSettings(db, actor, first)).rejects.toThrow("admin_access_required");
      await saveCrmContactSettings(db, adminActor, first);
      expect(await getCrmContactSettings(db, adminActor)).toEqual({ values: first, isSaved: true });
      const inquiryJobs = await acceptCorporateInquiry(db, input(), randomUUID(), getCorporateMailConfig(await readCrmContactOverrides(db)));
      const fixture = await intakeFixture(2);
      const accepted = await saveRegistrationIntake(db, fixture.answers, randomUUID(), getRegistrationMailConfig(await readCrmContactOverrides(db)));
      const [savedRegistration] = await sql`select * from registration where reference = ${accepted.response.reference!} and workshop_session_id = ${fixture.sessions[0]}`;
      await saveCrmContactSettings(db, adminActor, second);
      const updated = await readCrmContactOverrides(db);
      expect(updated).toEqual(second);
      const newInquiryJobs = await acceptCorporateInquiry(db, input(), randomUUID(), getCorporateMailConfig(updated));
      await saveRegistrationChange(db, adminActor, staffInput(savedRegistration, RegistrationAction.MarkPaid), getRegistrationMailConfig(updated));
      const [oldInquiry] = await sql`select payload from crm_email_job where id = ${inquiryJobs[0]}`;
      const [newInquiry] = await sql`select payload from crm_email_job where id = ${newInquiryJobs[0]}`;
      expect(oldInquiry.payload.replyTo).toBe(first.corporateReplyTo);
      expect(oldInquiry.payload.text).toContain(first.corporatePhone);
      expect(newInquiry.payload.replyTo).toBe(second.corporateReplyTo);
      expect(newInquiry.payload.text).toContain(second.corporatePhone);
      const mail = await sql`select kind, payload from crm_email_job where registration_id = ${savedRegistration.id}`;
      expect(mail.find(job => job.kind === "payment_instructions")!.payload.replyTo).toBe(first.registrationReplyTo);
      expect(mail.find(job => job.kind === "payment_acknowledgment")!.payload.replyTo).toBe(second.registrationReplyTo);
      const changes = await sql`select user_id, changes from activity_log where entity_type = 'crm_contact_settings' order by created_at`;
      expect(changes).toHaveLength(2);
      expect(changes[1]).toMatchObject({ user_id: actor.id, changes: { corporateReplyTo: { from: first.corporateReplyTo, to: second.corporateReplyTo } } });
    } finally {
      await sql`delete from crm_contact_settings`;
      vi.unstubAllEnvs();
    }
  });

  it("rolls back contact changes when their audit entry cannot be saved", async () => {
    const adminActor = { ...actor, role: "admin" as const };
    const values = { corporatePhone: "+639171234567", corporateReplyTo: "sales@company.test", registrationReplyTo: "workshops@company.test" };
    await sql`create function reject_contact_audit() returns trigger language plpgsql as $$ begin
      if NEW.entity_type = 'crm_contact_settings' then raise exception 'synthetic audit failure'; end if;
      return NEW; end $$`;
    await sql`create trigger reject_contact_audit before insert on activity_log for each row execute function reject_contact_audit()`;
    try {
      await expect(saveCrmContactSettings(db, adminActor, values)).rejects.toThrow();
      expect(await readCrmContactOverrides(db)).toEqual({});
    } finally {
      await sql`drop trigger reject_contact_audit on activity_log`;
      await sql`drop function reject_contact_audit()`;
    }
  });

  const adminActor = () => ({ ...actor, role: "admin" as const });
  const resetPayments = () => setPaymentSelection(db, adminActor(), {
    accountIds: [registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID], primaryId: registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID
  });
  async function extraAccount(label: string) {
    return createPaymentAccount(db, adminActor(), { method: "bank", providerName: label, accountName: "Synthetic team", accountNumber: "9876543210", qrMediaId });
  }

  it("serializes concurrent activations, caps the selection, retains a primary and rejects Staff writes", async () => {
    const extras = await Promise.all(["A", "B", "C"].map(extraAccount));
    const primaryId = registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID;
    try {
      const results = await Promise.allSettled(extras.map(account => activatePaymentAccount(db, adminActor(), { id: account.id })));
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(2);
      const active = await sql`select * from payment_account where is_active = true`;
      expect(active).toHaveLength(3);
      expect(active.filter(account => account.is_primary).map(account => account.id)).toEqual([primaryId]);
      await expect(deactivatePaymentAccount(db, adminActor(), { id: primaryId })).rejects.toThrow(/replacement primary/);
      await expect(archivePaymentAccount(db, adminActor(), { id: primaryId })).rejects.toThrow(/replacement primary/);
      await expect(setPaymentSelection(db, actor, { accountIds: [primaryId], primaryId })).rejects.toThrow(/Only portal admins/);
      const page = await listPaymentAccounts(db, paymentAccountListInput.parse({ limit: 1, offset: 1 }));
      expect(page.items[0].selectedForNewRegistrations).toBe(page.items[0].isActive);
      const next = active.find(account => !account.is_primary)!;
      await makePrimaryPaymentAccount(db, adminActor(), { id: next.id });
      await deactivatePaymentAccount(db, adminActor(), { id: primaryId });
      await archivePaymentAccount(db, adminActor(), { id: primaryId });
      await restorePaymentAccount(db, adminActor(), { id: primaryId });
      expect((await sql`select is_active, is_primary, archived_at from payment_account where id = ${primaryId}`)[0])
        .toEqual({ is_active: false, is_primary: false, archived_at: null });
    } finally { await resetPayments(); }
  });

  it("serializes primary changes with removal and rejects inconsistent primary rows in the database", async () => {
    const alternative = await extraAccount("Concurrent primary alternative");
    const original = registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID;
    try {
      await activatePaymentAccount(db, adminActor(), { id: alternative.id });
      await Promise.allSettled([
        makePrimaryPaymentAccount(db, adminActor(), { id: alternative.id }),
        deactivatePaymentAccount(db, adminActor(), { id: alternative.id }),
        archivePaymentAccount(db, adminActor(), { id: alternative.id })
      ]);
      const active = await sql`select * from payment_account where is_active = true`;
      expect(active.length).toBeGreaterThan(0);
      expect(active.length).toBeLessThanOrEqual(3);
      expect(active.filter(account => account.is_primary)).toHaveLength(1);
      expect(active.every(account => account.archived_at === null)).toBe(true);
      await expect(sql`update payment_account set is_primary = true, is_active = false where id = ${original}`).rejects.toThrow();
    } finally {
      await sql`update payment_account set archived_at = null where id = ${alternative.id}`;
      await resetPayments();
    }
  });

  it("keeps a selected account active when edited and rolls selection changes back if audit fails", async () => {
    const extra = await extraAccount("Audit alternative");
    const original = registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID;
    try {
      await updatePaymentAccount(db, adminActor(), { id: original, method: "bank", providerName: "Edited selected bank",
        accountName: "Synthetic Team", accountNumber: "1234567890", qrMediaId });
      expect((await sql`select is_active, is_primary from payment_account where id = ${original}`)[0])
        .toEqual({ is_active: true, is_primary: true });
      await sql`create function reject_payment_audit() returns trigger language plpgsql as $$
        begin if NEW.entity_type = 'payment_account' then raise exception 'synthetic audit failure'; end if; return NEW; end $$`;
      await sql`create trigger reject_payment_audit before insert on activity_log for each row execute function reject_payment_audit()`;
      try {
        await expect(setPaymentSelection(db, adminActor(), { accountIds: [extra.id], primaryId: extra.id })).rejects.toThrow();
        expect((await sql`select id from payment_account where is_active = true`).map(row => row.id)).toEqual([original]);
      } finally {
        await sql`drop trigger reject_payment_audit on activity_log`;
        await sql`drop function reject_payment_audit()`;
      }
    } finally {
      await sql`update payment_account set provider_name = 'Synthetic Bank' where id = ${original}`;
      await resetPayments();
    }
  });

  it("saves three destinations in primary order and delivers the original email after account edits", async () => {
    const a = await extraAccount("Alternative A"), b = await extraAccount("Alternative B");
    const primaryId = registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID;
    const fixture = await intakeFixture();
    const key = randomUUID();
    try {
      for (const account of [a, b]) {
        const id = randomUUID();
        await sql`insert into media (id, key, file_name, content_type, size_bytes)
          values (${id}, ${`media/${account.id}.png`}, 'alternative-qr.png', 'image/png', 8)`;
        await sql`update payment_account set qr_media_id = ${id} where id = ${account.id}`;
      }
      vi.mocked(readPaymentQr).mockImplementation(async source => ({ filename: "payment-qr.png", content: source.key, contentType: source.contentType }));
      await setPaymentSelection(db, adminActor(), { accountIds: [a.id, b.id, primaryId], primaryId });
      const result = await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now);
      const [job] = await sql`select * from crm_email_job where id = ${result.jobs[0]}`;
      expect(job.payload.attachments.map((attachment: { filename: string }) => attachment.filename))
        .toEqual(["payment-qr-1.png", "payment-qr-2.png", "payment-qr-3.png"]);
      expect(job.payload.attachments.map((attachment: { content: string }) => attachment.content))
        .toEqual(["media/synthetic-payment-qr.png", `media/${a.id}.png`, `media/${b.id}.png`]);
      expect(job.payload.text.indexOf("Synthetic Bank")).toBeLessThan(job.payload.text.indexOf("Alternative A"));
      expect(job.payload.text.indexOf("Alternative A")).toBeLessThan(job.payload.text.indexOf("Alternative B"));
      await updatePaymentAccount(db, adminActor(), { id: a.id, method: "bank", providerName: "Later account name",
        accountName: "Later team", accountNumber: "0000000000", qrMediaId });
      await resetPayments();
      expect((await saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).jobs).toEqual([]);
      const capture = vi.fn<EmailTransport>(async () => ({ id: `payment-snapshot-${randomUUID()}` }));
      await sendEmailJob(db, result.jobs[0], "unused", capture);
      expect(capture.mock.calls[0][0]).toEqual(job.payload);
    } finally {
      vi.mocked(readPaymentQr).mockImplementation(async () => ({ filename: "payment-qr.png", content: "synthetic-base64", contentType: "image/png" }));
      await resetPayments();
    }
  });

  it("rejects an invalid alternative QR rather than silently dropping the destination", async () => {
    const extra = await extraAccount("Invalid QR alternative");
    const original = registrationConfig.REGISTRATION_PAYMENT_ACCOUNT_ID;
    const fixture = await intakeFixture();
    const key = randomUUID();
    try {
      await setPaymentSelection(db, adminActor(), { accountIds: [original, extra.id], primaryId: original });
      await sql`update payment_account set qr_media_id = null where id = ${extra.id}`;
      await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).rejects.toMatchObject({ code: "intake_unavailable" });
      expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
    } finally {
      await sql`update payment_account set qr_media_id = ${qrMediaId} where id = ${extra.id}`;
      await resetPayments();
    }
  });

  it("rechecks account selection after downloads and rolls back instead of attaching mismatched QR data", async () => {
    const extra = await extraAccount("New selection during download");
    const fixture = await intakeFixture();
    const key = randomUUID();
    vi.mocked(readPaymentQr).mockImplementationOnce(async () => {
      await setPaymentSelection(db, adminActor(), { accountIds: [extra.id], primaryId: extra.id });
      return { filename: "payment-qr.png", content: "previous-bytes", contentType: "image/png" };
    });
    try {
      await expect(saveRegistrationIntake(db, fixture.answers, key, registrationConfig, now)).rejects.toMatchObject({ code: "intake_unavailable" });
      expect(await sql`select id from registration where idempotency_key = ${key}`).toHaveLength(0);
      expect(await sql`select key from crm_submission_key where key = ${key}`).toHaveLength(0);
    } finally { await resetPayments(); }
  });

});
