import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Execute the application's registered middleware/handlers without a running HTTP server.
const harness = vi.hoisted(() => ({
  request: null as Request | null,
  sessionUser: null as null | { id: string },
  identity: null as null | { id: string; name: string; email: string; emailVerified: boolean },
  paymentCall: vi.fn(), crmCall: vi.fn(), registrationCall: vi.fn(), sendCall: vi.fn(), dbCall: vi.fn(), responseStatus: vi.fn()
}));
vi.mock("@tanstack/react-start/server-only", () => ({}));
vi.mock("@/features/crm/contact-settings", () => ({ readCrmContactOverrides: vi.fn(async () => ({})), getCrmContactSettings: vi.fn(), saveCrmContactSettings: vi.fn() }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => harness.request!, setResponseHeader: vi.fn(), setResponseStatus: harness.responseStatus }));
vi.mock("@tanstack/react-start", () => {
  type Context = Record<string, unknown>;
  type Middleware = { execute(context: Context, next: (context: Context) => unknown): Promise<unknown> };
  const run = async (middlewares: Middleware[], context: Context, handler: (context: Context) => unknown): Promise<unknown> => {
    const [first, ...rest] = middlewares;
    return first ? first.execute(context, context => run(rest, context, handler)) : handler(context);
  };
  return {
    createMiddleware: () => {
      let parents: Middleware[] = [];
      const builder = {
        middleware(list: Middleware[]) { parents = list; return builder; },
        server(handler: (input: { context: Context; next(input?: { context: Context }): unknown }) => unknown) {
          return { execute: (context: Context, next: (context: Context) => unknown) => run(parents, context,
            context => handler({ context, next: input => next({ ...context, ...input?.context }) })) };
        }
      };
      return builder;
    },
    createServerFn: () => {
      let middlewares: Middleware[] = [];
      let validator: { parse(input: unknown): unknown } | undefined;
      const builder = {
        middleware(list: Middleware[]) { middlewares = list; return builder; },
        validator(schema: typeof validator) { validator = schema; return builder; },
        handler(handler: (input: { context: Context; data: unknown }) => unknown) {
          return (input?: { data?: unknown }) => run(middlewares, {}, context =>
            handler({ context, data: validator ? validator.parse(input?.data) : input?.data }));
        }
      };
      return builder;
    }
  };
});
vi.mock("./auth.functions", () => ({ authMiddleware: {
  async execute(context: object, next: (context: object) => unknown) {
    if (!harness.sessionUser) throw new Error("Unauthorized");
    return next({ ...context, user: harness.sessionUser });
  }
} }));
vi.mock("@/db", () => ({ getDb: () => ({
  select() {
    harness.dbCall();
    const chain = { from: () => chain, innerJoin: () => chain, where: () => chain,
      limit: async () => harness.identity ? [harness.identity] : [] };
    return chain;
  }
}) }));
vi.mock("@/features/crm/payment-accounts", () => ({
  listPaymentAccounts: harness.paymentCall, createPaymentAccount: harness.paymentCall, updatePaymentAccount: harness.paymentCall,
  activatePaymentAccount: harness.paymentCall, deactivatePaymentAccount: harness.paymentCall, makePrimaryPaymentAccount: harness.paymentCall,
  setPaymentSelection: harness.paymentCall, archivePaymentAccount: harness.paymentCall, restorePaymentAccount: harness.paymentCall
}));
vi.mock("@/features/crm/email", () => ({ sendEmailJob: harness.sendCall }));
vi.mock("@/features/crm/inquiry-contacts", () => ({ addInquiryContact: harness.crmCall, editInquiryContact: harness.crmCall }));
vi.mock("@/features/crm/staff", () => ({ changeInquiry: harness.crmCall, inquiryDetail: harness.crmCall,
  listInquiries: harness.crmCall, retryInquiryEmail: harness.crmCall }));
vi.mock("@/features/crm/registration-staff", () => ({ listRegistrationSessions: harness.registrationCall,
  registrationSessionDetail: harness.registrationCall, listRegistrations: harness.registrationCall,
  registrationDetail: harness.registrationCall, changeRegistration: harness.registrationCall, retryRegistrationEmail: harness.registrationCall }));
vi.mock("@/features/crm/group-registration-staff", () => ({
  listGroupRegistrations: harness.registrationCall, groupRegistrationDetail: harness.registrationCall,
  changeGroupRegistration: harness.registrationCall, replaceGroupParticipant: harness.registrationCall,
  retryGroupRegistrationEmail: harness.registrationCall
}));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ BETTER_AUTH_URL: "https://portal.test" }) }));
import { RegistrationAction, registrationActionSchema } from "@/features/crm/registration-staff-schemas";
import { $addInquiryContact, $editInquiryContact, $changeInquiry, $crmAccess, $listInquiries, $listRegistrationSessions, $getRegistrationSession,
  $listRegistrations, $getRegistration, $changeRegistration, $retryRegistrationEmail, $replaceGroupParticipant } from "@/features/crm/functions";
import { $listPaymentAccounts, $activatePaymentAccount, $deactivatePaymentAccount, $makePrimaryPaymentAccount,
  $archivePaymentAccount, $restorePaymentAccount, $createPaymentAccount, $updatePaymentAccount, $setPaymentSelection } from "@/features/crm/payment-accounts-functions";
import { $getCrmContactSettings, $saveCrmContactSettings } from "@/features/crm/contact-settings-functions";
import { getCrmContactSettings, saveCrmContactSettings } from "@/features/crm/contact-settings";

afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.clearAllMocks();
  harness.request = new Request("https://portal.test/_server/action");
  vi.stubEnv("ADMIN_EMAILS", "admin@company.test");
  vi.stubEnv("STAFF_EMAILS", "staff@company.test");
  harness.sessionUser = { id: "current-user" };
  harness.identity = { id: "current-user", name: "Staff", email: "staff@company.test", emailVerified: true };
  harness.crmCall.mockResolvedValue([]);
  harness.registrationCall.mockResolvedValue({ jobs: [] });
  harness.sendCall.mockResolvedValue(undefined);
  vi.stubEnv("REGISTRATION_EMAIL_ENABLED", "true");
  vi.stubEnv("REGISTRATION_PAYMENT_ACCOUNT_ID", "12345678-abcd-4000-8000-123456789abc");
  vi.stubEnv("REGISTRATION_EMAIL_FROM", "Team <registrations@company.test>");
  vi.stubEnv("REGISTRATION_REPLY_TO", "registrations@company.test");
  vi.stubEnv("RESEND_API_KEY", "synthetic-key");
});

describe("Registered CRM permissions", () => {
  it.each(["add", "edit"])("allows Staff and Admin to %s contacts and rejects missing/foreign origins and removed assignments", async operation => {
    const data = { inquiryId: "12345678-abcd-4000-8000-123456789abc", name: "New Contact", email: " PERSON@COMPANY.TEST " };
    const call = () => operation === "add" ? $addInquiryContact({ data }) : $editInquiryContact({ data: {
      ...data, contactId: data.inquiryId, expected: { name: "Original", email: null, phone: null }
    } });
    harness.request = new Request("https://portal.test/_server/action", { method: "POST" });
    await expect(call()).rejects.toThrow("origin_not_allowed");
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://attacker.test" } });
    await expect(call()).rejects.toThrow("origin_not_allowed");
    expect(harness.crmCall).not.toHaveBeenCalled();
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    await call();
    if (operation === "add") expect(harness.crmCall).toHaveBeenLastCalledWith(expect.anything(), data.inquiryId, expect.objectContaining({ role: "staff" }), expect.objectContaining({ email: "person@company.test", phone: null }));
    else expect(harness.crmCall).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ role: "staff" }), expect.objectContaining({ email: "person@company.test", phone: null }));
    harness.identity!.email = "admin@company.test";
    await call();
    expect(harness.crmCall).toHaveBeenCalledTimes(2);
    harness.identity!.email = "cms@company.test";
    await expect(call()).rejects.toThrow("staff_access_required");
    harness.sessionUser = null;
    await expect(call()).rejects.toThrow("Unauthorized");
    expect(harness.crmCall).toHaveBeenCalledTimes(2);
  });
  const contactValues = { corporatePhone: "+639171234567", corporateReplyTo: "sales@company.test", registrationReplyTo: "workshops@company.test" };
  it("denies contact settings reads and writes to staff, signed-out and CMS-only users", async () => {
    await expect($getCrmContactSettings()).rejects.toThrow("admin_access_required");
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    await expect($saveCrmContactSettings({ data: contactValues })).rejects.toThrow("admin_access_required");
    harness.identity!.email = "cms@company.test";
    await expect($getCrmContactSettings()).rejects.toThrow("staff_access_required");
    harness.sessionUser = null;
    await expect($getCrmContactSettings()).rejects.toThrow("Unauthorized");
    expect(getCrmContactSettings).not.toHaveBeenCalled();
    expect(saveCrmContactSettings).not.toHaveBeenCalled();
  });
  it("allows verified admins and rejects cross-site settings writes", async () => {
    harness.identity!.email = "admin@company.test";
    await $getCrmContactSettings();
    expect(getCrmContactSettings).toHaveBeenCalledOnce();
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://attacker.test" } });
    await expect($saveCrmContactSettings({ data: contactValues })).rejects.toThrow("origin_not_allowed");
    expect(saveCrmContactSettings).not.toHaveBeenCalled();
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    await $saveCrmContactSettings({ data: contactValues });
    expect(saveCrmContactSettings).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ role: "admin", email: "admin@company.test" }), contactValues);
  });
  it("returns only the current role for navigation and rejects removed assignments", async () => {
    await expect($crmAccess()).resolves.toEqual({ role: "staff" });
    harness.identity!.email = "admin@company.test";
    await expect($crmAccess()).resolves.toEqual({ role: "admin" });
    vi.stubEnv("ADMIN_EMAILS", "");
    await expect($crmAccess()).rejects.toThrow("staff_access_required");
    expect(harness.crmCall).not.toHaveBeenCalled();
  });
  it("allows Staff and Admin inquiry access", async () => {
    await $listInquiries({ data: {} });
    expect(harness.crmCall).toHaveBeenCalledOnce();
    harness.identity!.email = "admin@company.test";
    await $listInquiries({ data: {} });
    expect(harness.crmCall).toHaveBeenCalledTimes(2);
  });
  it("blocks unassigned and unverified sessions before listing inquiries", async () => {
    harness.identity!.email = "legacy@company.test";
    await expect($listInquiries({ data: {} })).rejects.toThrow("staff_access_required");
    harness.identity!.email = "staff@company.test";
    harness.identity!.emailVerified = false;
    await expect($listInquiries({ data: {} })).rejects.toThrow("staff_access_required");
    expect(harness.crmCall).not.toHaveBeenCalled();
  });
  it("blocks unauthenticated requests before any identity or business query", async () => {
    harness.sessionUser = null;
    await expect($listInquiries({ data: {} })).rejects.toThrow("Unauthorized");
    expect(harness.dbCall).not.toHaveBeenCalled();
    expect(harness.crmCall).not.toHaveBeenCalled();
  });
  it("rejects cross-site CRM calls without querying identity or inquiry data", async () => {
    harness.request = new Request("https://portal.test/_server/action", { headers: { Origin: "https://attacker.test", "Sec-Fetch-Site": "cross-site" } });
    await expect($listInquiries({ data: {} })).rejects.toThrow("origin_not_allowed");
    expect(harness.dbCall).not.toHaveBeenCalled();
    expect(harness.crmCall).not.toHaveBeenCalled();
  });
  it("allows an email link's GET page navigation while still checking the current role", async () => {
    harness.request = new Request("https://portal.test/inquiries/12345678-abcd-4000-8000-123456789abc", {
      headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" }
    });
    await expect($crmAccess()).resolves.toEqual({ role: "staff" });
    harness.identity!.email = "removed@company.test";
    await expect($crmAccess()).rejects.toThrow("staff_access_required");
    expect(harness.crmCall).not.toHaveBeenCalled();
  });
  it("allows the post-login document request even when its fetch mode is cors", async () => {
    harness.request = new Request("https://portal.test/", { headers: {
      "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "document"
    } });
    await expect($crmAccess()).resolves.toEqual({ role: "staff" });
    harness.identity!.email = "removed@company.test";
    await expect($crmAccess()).rejects.toThrow("staff_access_required");
  });
  it("does not treat document metadata as permission for foreign origins, RPC calls or mutations", async () => {
    const metadata = { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "document" };
    for (const headers of [
      { ...metadata, Origin: "https://attacker.test" },
      { ...metadata, "x-tsr-serverFn": "true" },
      { ...metadata, "Sec-Fetch-Dest": "empty" }
    ]) {
      harness.request = new Request("https://portal.test/_server/action", { headers });
      await expect($crmAccess()).rejects.toThrow("origin_not_allowed");
    }
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: metadata });
    await expect($changeInquiry({ data: { id: "12345678-abcd-4000-8000-123456789abc", expectedStatus: "INQUIRY", status: "TENTATIVE" } })).rejects.toThrow("origin_not_allowed");
    expect(harness.dbCall).not.toHaveBeenCalled();
    expect(harness.crmCall).not.toHaveBeenCalled();
  });
  it("requires an approved origin on CRM mutations", async () => {
    harness.request = new Request("https://portal.test/_server/action", { method: "POST" });
    await expect($changeInquiry({ data: { id: "12345678-abcd-4000-8000-123456789abc", expectedStatus: "INQUIRY", status: "TENTATIVE" } })).rejects.toThrow("origin_not_allowed");
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    await $changeInquiry({ data: { id: "12345678-abcd-4000-8000-123456789abc", expectedStatus: "INQUIRY", status: "TENTATIVE" } });
    expect(harness.crmCall).toHaveBeenCalledOnce();
  });
  it("hides unexpected business database failures", async () => {
    harness.crmCall.mockRejectedValue(new Error("private connection details"));
    await expect($listInquiries({ data: {} })).rejects.toThrow("crm_unavailable");
    expect(harness.responseStatus).toHaveBeenCalledWith(503);
  });
});

const registrationId = "12345678-abcd-4000-8000-123456789abc";
const markPaidInput = { id: registrationId, action: RegistrationAction.MarkPaid as const, expectedIsPaid: false as const,
  expectedUpdatedAt: "2026-10-18T02:00:00.000Z", paymentMethod: "bank" as const, paidAmountCentavos: 10000,
  payerName: "Synthetic Payer", providerTransactionReference: "transaction-1" };
const registrationRequests = [
  { name: "list sessions", method: "GET", call: () => $listRegistrationSessions({ data: {} }) },
  { name: "get session", method: "GET", call: () => $getRegistrationSession({ data: { id: registrationId } }) },
  { name: "list registrations", method: "GET", call: () => $listRegistrations({ data: { workshopSessionId: registrationId } }) },
  { name: "get registration", method: "GET", call: () => $getRegistration({ data: { id: registrationId } }) },
  { name: "change registration", method: "POST", call: () => $changeRegistration({ data: markPaidInput }) },
  { name: "retry registration email", method: "POST", call: () => $retryRegistrationEmail({ data: { registrationId, jobId: registrationId } }) }
];
describe("Registered workshop staff functions", () => {
  it.each(registrationRequests)("allows current Staff and Admin to $name", async request => {
    harness.request = new Request("https://portal.test/_server/action", { method: request.method, headers: { Origin: "https://portal.test" } });
    await request.call();
    harness.identity!.email = "admin@company.test";
    await request.call();
    expect(harness.registrationCall).toHaveBeenCalledTimes(2);
  });
  it.each(registrationRequests)("rechecks identity, current allowlists and origin before $name", async request => {
    const approved = () => new Request("https://portal.test/_server/action", { method: request.method, headers: { Origin: "https://portal.test" } });
    harness.request = approved();
    harness.identity!.emailVerified = false;
    await expect(request.call()).rejects.toThrow("staff_access_required");
    harness.identity!.emailVerified = true;
    vi.stubEnv("STAFF_EMAILS", "");
    await expect(request.call()).rejects.toThrow("staff_access_required");
    vi.stubEnv("STAFF_EMAILS", "staff@company.test");
    harness.identity = null;
    await expect(request.call()).rejects.toThrow("staff_access_required");
    harness.sessionUser = null;
    await expect(request.call()).rejects.toThrow("Unauthorized");
    harness.sessionUser = { id: "current-user" };
    harness.request = new Request("https://portal.test/_server/action", { method: request.method,
      headers: { Origin: "https://attacker.test", "Sec-Fetch-Site": "cross-site" } });
    await expect(request.call()).rejects.toThrow("origin_not_allowed");
    expect(harness.registrationCall).not.toHaveBeenCalled();
  });
  it("requires an origin on workshop mutations and passes only the verified actor", async () => {
    harness.request = new Request("https://portal.test/_server/action", { method: "POST" });
    await expect($changeRegistration({ data: markPaidInput })).rejects.toThrow("origin_not_allowed");
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    await $changeRegistration({ data: markPaidInput });
    expect(harness.registrationCall.mock.calls[0][1]).toEqual({ id: "current-user", name: "Staff", email: "staff@company.test", role: "staff" });
  });
  it("allows only Admin to replace group participants", async () => {
    const replacement = { bookingId: registrationId, participantId: registrationId, expectedUpdatedAt: markPaidInput.expectedUpdatedAt,
      fullName: "Replacement Participant", email: "replacement@company.test", phone: "+639171234567" };
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    await expect($replaceGroupParticipant({ data: replacement })).rejects.toThrow("admin_access_required");
    expect(harness.registrationCall).not.toHaveBeenCalled();
    harness.identity!.email = "admin@company.test";
    await $replaceGroupParticipant({ data: replacement });
    expect(harness.registrationCall).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ role: "admin" }), replacement);
  });
  it("sends acknowledgment jobs after saving payment, hides internal job IDs and tolerates delivery failure", async () => {
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    harness.registrationCall.mockResolvedValue({ changed: true, isPaid: true, jobs: [registrationId] });
    harness.sendCall.mockImplementation(async () => {
      expect(harness.registrationCall).toHaveBeenCalledOnce();
      throw new Error("Synthetic delivery failure");
    });
    await expect($changeRegistration({ data: markPaidInput })).resolves.toEqual({ changed: true, isPaid: true });
    expect(harness.sendCall).toHaveBeenCalledWith(expect.anything(), registrationId, "synthetic-key");
    expect(harness.registrationCall.mock.calls[0][3]).toMatchObject({ REGISTRATION_EMAIL_ENABLED: true });
  });
  it("queues without sending when mail is disabled and never sends after a failed payment save", async () => {
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    vi.stubEnv("REGISTRATION_EMAIL_ENABLED", "false");
    harness.registrationCall.mockResolvedValue({ changed: true, isPaid: true, jobs: [registrationId] });
    await $changeRegistration({ data: markPaidInput });
    expect(harness.sendCall).not.toHaveBeenCalled();
    vi.stubEnv("REGISTRATION_EMAIL_ENABLED", "true");
    harness.registrationCall.mockRejectedValue(new Error("Synthetic transaction failure"));
    await expect($changeRegistration({ data: markPaidInput })).rejects.toThrow("crm_unavailable");
    expect(harness.sendCall).not.toHaveBeenCalled();
  });
  it("allows corrections and cancellation with portal-managed payment selection", async () => {
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    vi.stubEnv("REGISTRATION_PAYMENT_ACCOUNT_ID", "");
    for (const action of [RegistrationAction.CorrectPayment, RegistrationAction.Cancel]) {
      await $changeRegistration({ data: registrationActionSchema.parse({ id: registrationId, action, expectedIsPaid: action === RegistrationAction.CorrectPayment,
        expectedUpdatedAt: markPaidInput.expectedUpdatedAt, reason: "Synthetic correction" }) });
    }
    expect(harness.registrationCall).toHaveBeenCalledTimes(2);
    expect(harness.sendCall).not.toHaveBeenCalled();
    await expect($changeRegistration({ data: markPaidInput })).resolves.toEqual({});
    expect(harness.registrationCall).toHaveBeenCalledTimes(3);
  });
  it("does not retry workshop mail while sending is disabled", async () => {
    vi.stubEnv("REGISTRATION_EMAIL_ENABLED", "false");
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    await expect($retryRegistrationEmail({ data: { registrationId, jobId: registrationId } })).rejects.toThrow("email_unavailable");
    expect(harness.registrationCall).not.toHaveBeenCalled();
    expect(harness.responseStatus).toHaveBeenCalledWith(503);
  });
  it("hides unexpected registration service errors", async () => {
    harness.registrationCall.mockRejectedValue(new Error("private connection details"));
    await expect($listRegistrationSessions({ data: {} })).rejects.toThrow("crm_unavailable");
    expect(harness.responseStatus).toHaveBeenCalledWith(503);
  });
});

describe("payment account authorization", () => {
  const id = "12345678-abcd-4000-8000-123456789abc";
  const fields = { method: "bank" as const, providerName: "Test bank", accountName: "Test team", accountNumber: "1234567", qrMediaId: id };
  const mutations = [
    () => $activatePaymentAccount({ data: { id } }), () => $deactivatePaymentAccount({ data: { id } }),
    () => $makePrimaryPaymentAccount({ data: { id } }), () => $archivePaymentAccount({ data: { id } }),
    () => $restorePaymentAccount({ data: { id } }), () => $createPaymentAccount({ data: fields }),
    () => $updatePaymentAccount({ data: { id, ...fields } }),
    () => $setPaymentSelection({ data: { accountIds: [id], primaryId: id } })
  ];
  it("allows Staff reads and rejects every Staff mutation before calling the service", async () => {
    await $listPaymentAccounts({ data: {} });
    expect(harness.paymentCall).toHaveBeenCalledOnce();
    harness.paymentCall.mockClear();
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    for (const mutate of mutations) await expect(mutate()).rejects.toThrow("admin_access_required");
    expect(harness.paymentCall).not.toHaveBeenCalled();
  });
  it("allows Admin mutations but rejects cross-site requests before calling the service", async () => {
    harness.identity!.email = "admin@company.test";
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://portal.test" } });
    for (const mutate of mutations) await mutate();
    expect(harness.paymentCall).toHaveBeenCalledTimes(mutations.length);
    harness.paymentCall.mockClear();
    harness.request = new Request("https://portal.test/_server/action", { method: "POST", headers: { Origin: "https://attacker.test" } });
    for (const mutate of mutations) await expect(mutate()).rejects.toThrow("origin_not_allowed");
    expect(harness.paymentCall).not.toHaveBeenCalled();
  });
});
