import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("./contact-settings", () => ({ readCrmContactOverrides: vi.fn(async () => ({})) }));
vi.mock("@/db", () => ({ getDb: vi.fn(() => "database") }));
vi.mock("./config", () => {
  const config = vi.fn();
  return { getCorporateOrigins: vi.fn(() => ["https://website.test"]), getCorporateConfig: config,
    getCorporateVerificationConfig: config, getCorporateMailConfig: config };
});
vi.mock("./turnstile", () => ({ verifyCorporateTurnstile: vi.fn() }));
vi.mock("./service", () => ({ acceptCorporateInquiry: vi.fn() }));
vi.mock("./email", () => ({ sendEmailJob: vi.fn() }));
import { getDb } from "@/db";
import { z } from "zod";
import { getCorporateConfig } from "./config";
import { verifyCorporateTurnstile } from "./turnstile";
import { acceptCorporateInquiry } from "./service";
import { sendEmailJob } from "./email";
import { IntakeError, IntakeErrorCode } from "./errors";
import { handleCorporateInquiry } from "./intake";

const answers = { fullName: "Test Lead", email: "test@example.invalid", phone: "+639171234567", consent: true,
  company: "Test Company", role: "HR Manager", program: "Leadership", attendees: "16 to 30",
  targetDateFrom: "2027-01-12", venue: "Our office", turnstileToken: "fresh-token", website: "" };
const key = "12345678-abcd-4000-8000-123456789abc";
const request = (body: unknown = answers, origin = "https://website.test") => new Request("https://portal.test/api/corporate-inquiries", {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(body)
});

describe("Corporate public intake", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.mocked(getCorporateConfig).mockReturnValue({ TURNSTILE_SECRET_KEY: "secret", CORPORATE_EMAIL_ENABLED: true,
      RESEND_API_KEY: "provider-key", CORPORATE_EMAIL_FROM: "team@company.test", CORPORATE_REPLY_TO: "sales@company.test",
      EMAIL_FROM: "team@company.test", EMAIL_REPLY_TO: "sales@company.test", CORPORATE_INQUIRY_RECIPIENTS: ["a@company.test", "b@company.test"],
      CORPORATE_TEAM_PHONE: "1234567", CORPORATE_CREDIBILITY_LINE: "Approved line", CORPORATE_PORTAL_URL: "https://portal.test" });
    vi.mocked(verifyCorporateTurnstile).mockResolvedValue(undefined);
    vi.mocked(acceptCorporateInquiry).mockResolvedValue(["e3", "n3"]);
    vi.mocked(sendEmailJob).mockResolvedValue(undefined);
  });

  it("verifies, commits, then delivers and returns generic acceptance with CORS", async () => {
    const order: string[] = [];
    vi.mocked(verifyCorporateTurnstile).mockImplementation(async () => { order.push("verify"); });
    vi.mocked(acceptCorporateInquiry).mockImplementation(async (_db, input) => {
      order.push("commit");
      expect(input).not.toHaveProperty("turnstileToken");
      expect(input).not.toHaveProperty("website");
      return ["e3", "n3"];
    });
    vi.mocked(sendEmailJob).mockImplementation(async (_db, id) => { order.push(id); });
    const response = await handleCorporateInquiry(request());
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: true });
    expect(response.headers.get("access-control-allow-origin")).toBe("https://website.test");
    expect(order).toEqual(["verify", "commit", "e3", "n3"]);
  });

  it.each([
    { ...answers, consent: false }, { ...answers, website: "spam" }, { ...answers, turnstileToken: "" },
    { ...answers, targetDateTo: "2027-01-11" }, { ...answers, targetDateText: "Not fixed" },
    { ...answers, extra: "unrecognized" }
  ])("rejects invalid or honeypot-filled submissions before verification or database access", async body => {
    expect((await handleCorporateInquiry(request(body))).status).toBe(400);
    expect(verifyCorporateTurnstile).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
  });

  it("rejects a failed bot check before saving", async () => {
    vi.mocked(verifyCorporateTurnstile).mockRejectedValue(new IntakeError(400, IntakeErrorCode.VerificationFailed));
    expect((await handleCorporateInquiry(request())).status).toBe(400);
    expect(getDb).not.toHaveBeenCalled();
  });

  it("accepts the version 2 body without contacts and passes normalized answers to storage", async () => {
    const { fullName: _name, email: _email, phone: _phone, program: _program, ...training } = answers;
    const response = await handleCorporateInquiry(request({ ...training, schemaVersion: 2, programs: ["Leadership", "Coaching"], duration: "pocket" }));
    expect(response.status).toBe(202);
    expect(acceptCorporateInquiry).toHaveBeenCalledWith("database", expect.objectContaining({ schemaVersion: 2, fullName: null, email: null, phone: null, programs: ["Leadership", "Coaching"], duration: "pocket" }), key, expect.anything());
  });

  it("verifies a refreshed retry but creates and sends no new email jobs", async () => {
    vi.mocked(acceptCorporateInquiry).mockResolvedValue([]);
    expect((await handleCorporateInquiry(request({ ...answers, turnstileToken: "refreshed-token" }))).status).toBe(202);
    expect(verifyCorporateTurnstile).toHaveBeenCalledWith("refreshed-token", "secret", ["https://website.test"]);
    expect(sendEmailJob).not.toHaveBeenCalled();
  });

  it("accepts a committed inquiry despite email failure", async () => {
    vi.mocked(sendEmailJob).mockRejectedValue(new Error("private provider details"));
    expect((await handleCorporateInquiry(request())).status).toBe(202);
    expect(sendEmailJob).toHaveBeenCalledTimes(2);
  });

  it("keeps pending jobs when sending is disabled", async () => {
    vi.mocked(getCorporateConfig).mockReturnValue({ ...getCorporateConfig(), CORPORATE_EMAIL_ENABLED: false });
    expect((await handleCorporateInquiry(request())).status).toBe(202);
    expect(acceptCorporateInquiry).toHaveBeenCalledOnce();
    expect(sendEmailJob).not.toHaveBeenCalled();
  });

  it("returns mismatch conflicts and hides unexpected database errors", async () => {
    vi.mocked(acceptCorporateInquiry).mockRejectedValue(new IntakeError(409, IntakeErrorCode.IdempotencyKeyMismatch));
    expect((await handleCorporateInquiry(request())).status).toBe(409);
    vi.mocked(acceptCorporateInquiry).mockRejectedValue(new Error("private database connection"));
    const response = await handleCorporateInquiry(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "intake_unavailable" });
    expect(sendEmailJob).not.toHaveBeenCalled();
  });

  it("logs configuration failures before database access", async () => {
    vi.mocked(getCorporateConfig).mockImplementation(() => { throw new IntakeError(503, IntakeErrorCode.IntakeUnavailable); });
    const response = await handleCorporateInquiry(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "intake_unavailable" });
    expect(getDb).not.toHaveBeenCalled();
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0])).toEqual({
      event: "crm_intake_failed", form: "corporate", stage: "config", status: 503, code: "intake_unavailable", unexpected: false
    });
  });

  it("logs unexpected save failures without exception details or submitted answers", async () => {
    vi.mocked(acceptCorporateInquiry).mockRejectedValue(new Error("private-database-password"));
    expect((await handleCorporateInquiry(request())).status).toBe(503);
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0])).toMatchObject({
      event: "crm_intake_failed", form: "corporate", stage: "save", unexpected: true
    });
    const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
    for (const value of [answers.email, answers.fullName, answers.turnstileToken, "private-database-password"]) {
      expect(logs).not.toContain(value);
    }
  });

  it("logs shared environment field names when database initialization fails", async () => {
    const invalid = z.object({ DATABASE_URL: z.url() }).safeParse({ DATABASE_URL: "private-connection-string" });
    if (invalid.success) throw new Error("fixture must be invalid");
    vi.mocked(getDb).mockImplementationOnce(() => { throw invalid.error; });
    expect((await handleCorporateInquiry(request())).status).toBe(503);
    expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0])).toMatchObject({
      stage: "database", fields: ["DATABASE_URL"], unexpected: true
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private-connection-string");
  });

  it("logs acceptance without including submitted answers", async () => {
    expect((await handleCorporateInquiry(request())).status).toBe(202);
    expect(JSON.parse(vi.mocked(console.info).mock.calls[0][0])).toEqual({
      event: "crm_intake_accepted", form: "corporate", status: 202
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("accepts without a token only when verification is explicitly disabled", async () => {
    vi.mocked(getCorporateConfig).mockReturnValue({ ...getCorporateConfig(), TURNSTILE_SECRET_KEY: "" });
    const body = { ...answers, turnstileToken: "" };
    expect((await handleCorporateInquiry(request(body))).status).toBe(202);
    expect(verifyCorporateTurnstile).not.toHaveBeenCalled();
    expect(acceptCorporateInquiry).toHaveBeenCalledOnce();
    vi.clearAllMocks();
    expect((await handleCorporateInquiry(request({ ...body, consent: false }))).status).toBe(400);
    expect((await handleCorporateInquiry(request({ ...body, website: "spam" }))).status).toBe(400);
    expect(getDb).not.toHaveBeenCalled();
  });

  it("allows the expected preflight without bot, mail or database configuration", async () => {
    const response = await handleCorporateInquiry(new Request("https://portal.test/api/corporate-inquiries", {
      method: "OPTIONS", headers: { Origin: "https://website.test", "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type, Idempotency-Key" }
    }));
    expect(response.status).toBe(204);
    expect(getCorporateConfig).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
  });

  it("rejects unapproved origins without reflecting them", async () => {
    const response = await handleCorporateInquiry(request(answers, "https://attacker.test"));
    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(getDb).not.toHaveBeenCalled();
  });

  it("rejects a missing idempotency key", async () => {
    const req = request(); req.headers.delete("idempotency-key");
    expect((await handleCorporateInquiry(req)).status).toBe(400);
    expect(getDb).not.toHaveBeenCalled();
  });
});

afterEach(() => vi.restoreAllMocks());
