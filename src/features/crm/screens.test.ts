import { Children, createElement, isValidElement, type ReactElement, type ReactNode, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  headers: [] as Record<string, unknown>[], result: {} as Record<string, unknown>, query: vi.fn(), search: { status: "all", search: "", offset: 0, limit: 50 }, access: vi.fn(), navigate: vi.fn(), mutate: vi.fn(), recordMilestone: vi.fn(), invalidate: vi.fn(), mutationError: null as Error | null }));
vi.mock("./functions", () => ({ $editInquiryContact: vi.fn(), $addInquiryContact: vi.fn(), $crmAccess: harness.access, $listInquiries: vi.fn(), $getInquiry: vi.fn(), $changeInquiry: vi.fn(), $recordInquiryMilestone: harness.recordMilestone, $retryInquiryEmail: vi.fn() }));
vi.mock("@/features/corporate-trainings/functions", () => ({ programsQueryOptions: () => ({ queryKey: ["programs"] }) }));
vi.mock("@tanstack/react-query", async original => ({
  ...await original<typeof import("@tanstack/react-query")>(),
  useQuery: (options: { queryKey: readonly unknown[] }) => {
    if (options.queryKey[0] === "programs") return { data: [{ id: "program", title: "Leadership" }] };
    harness.query(options); return harness.result;
  },
  useQueryClient: () => ({ invalidateQueries: harness.invalidate }),
  useMutation: () => ({ isPending: false, error: harness.mutationError, reset: vi.fn(), mutate: harness.mutate })
}));
vi.mock("@/components/table/sortable-table-head", async original => {
  const actual = await original<typeof import("@/components/table/sortable-table-head")>();
  return { SortableTableHead: (props: Parameters<typeof actual.SortableTableHead>[0]) => {
    harness.headers.push(props);
    return actual.SortableTableHead(props);
  } };
});
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options, useParams: () => ({ id: "12345678-abcd-4000-8000-123456789abc" }),
    useSearch: () => harness.search, useNavigate: () => harness.navigate }),
  Link: ({ children }: { children: import("react").ReactNode }) => createElement("a", {}, children),
  redirect: (options: object) => ({ redirect: true, ...options })
}));
import { Route as ListRoute } from "@/routes/_app/inquiries/index";
import { Route as DetailRoute } from "@/routes/_app/inquiries/$id";
import { Route as LandingRoute } from "@/routes/_app/index";
import { Dialog } from "@/components/ui/dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { InquiryActions, type InquiryDraft } from "@/components/crm/inquiry-actions";
import { inquiryTransitions } from "./lifecycle";
import { inquiryActionLabels } from "./presentation";

const inquiry = {
  id: "12345678-abcd-4000-8000-123456789abc", company: "Sample Company", fullName: "Maya", role: "HR manager", email: "maya@company.test", phone: "+639171234567",
  program: "Leadership", attendees: "20", targetDateFrom: "2027-01-12", targetDateTo: "2027-01-14", targetDateText: null,
  venue: "Manila", context: "<script>untrusted</script>", alsoInterested: ["Coaching"], status: "INQUIRY",
  slaDueAt: new Date("2026-10-01T00:00:00Z"), createdAt: new Date("2026-09-29T00:00:00Z"), contactedAt: null, proposalSentAt: null, closedAt: null,
  estimatedValueCentavos: null, lostReason: null, history: [], historyHasMore: false,
  emailJobs: [
    { id: "e1", kind: "corporate_acknowledgment", state: "failed", attemptCount: 1, lastAttemptAt: null, sentAt: null, leaseExpiresAt: null, lastErrorCode: null },
    { id: "e2", kind: "corporate_notification", state: "sent", attemptCount: 1, lastAttemptAt: null, sentAt: new Date(), leaseExpiresAt: null, lastErrorCode: null }
  ]
};
/* The app root provides tooltips, so the tests do too. */
const withTooltips = (node: ReactNode) => createElement(TooltipProvider, { children: node });
const render = (route: typeof ListRoute | typeof DetailRoute) => renderToStaticMarkup(withTooltips(createElement(route.options.component as ComponentType)));
beforeEach(() => { harness.search = { status: "all", search: "", offset: 0, limit: 50 }; harness.query.mockClear(); harness.result = { isPending: false, isError: false, isFetching: false, error: null }; harness.access.mockReset(); harness.mutate.mockReset(); harness.recordMilestone.mockReset().mockResolvedValue({ changed: true }); harness.mutationError = null; });

describe("Staff inquiry screens", () => {
  it("sorts from column headers, toggles direction and resets pagination while keeping filters", () => {
    harness.result.data = { items: [inquiry], hasMore: true };
    for (const direction of ["desc", "asc"]) {
      Object.assign(harness.search, { sort: "company", direction });
      harness.headers = [];
      render(ListRoute);
      const header = harness.headers.find(header => header.children === "Company / contact")!;
      expect(header.active).toBe(true);
      (header.onClick as () => void)();
      expect(harness.navigate).toHaveBeenLastCalledWith({ search: { ...harness.search,
        sort: "company", direction: direction === "asc" ? "desc" : "asc", offset: 0 } });
    }
    expect(harness.headers.map(header => header.children)).not.toContain("Actions");
  });

  it("uses the chosen page size and offset for inquiry queries", () => {
    harness.search = { status: "DEFINITE", search: "Company", offset: 20, limit: 10 };
    harness.result.data = { items: [inquiry], hasMore: true };
    render(ListRoute);
    expect(harness.query.mock.calls[0][0].queryKey[2]).toEqual(harness.search);
  });
  it("shows list fields and overdue state", () => {
    harness.result.data = { items: [inquiry], hasMore: false };
    const html = render(ListRoute);
    for (const text of ["Sample Company", "Maya", "Leadership", "First reply due", "Overdue", "Page 1"]) expect(html).toContain(text);
  });
  it("links programme chips that match a programme and leaves the rest plain", () => {
    harness.result.data = { items: [{ ...inquiry, programs: ["Leadership", "Coaching"] }, { ...inquiry, id: "other", program: "Unknown programme" }], hasMore: false };
    const html = render(ListRoute);
    expect(html).toContain("<a>Leadership</a>");
    expect(html).toContain("Unknown programme</span>");
    expect(html).not.toContain("Coaching");
    expect(html).toContain("Primary programme");
  });
  it("separates primary and additional programmes without repeating selections", () => {
    harness.result.data = { ...inquiry, programs: ["Leadership", "Coaching"], alsoInterested: ["Coaching", "Leadership", "Public speaking"] };
    const html = render(DetailRoute);
    expect(html.match(/Primary programme/g)).toHaveLength(2);
    expect(html.match(/<a>Leadership<\/a>/g)).toHaveLength(2);
    expect(html.match(/Coaching<\/span>/g)).toHaveLength(1);
    expect(html.match(/Public speaking<\/span>/g)).toHaveLength(1);
    expect(html.indexOf("Also interested in")).toBeLessThan(html.indexOf("Coaching</span>"));
  });
  it("preserves the legacy programme and hides additional interests when none were supplied", () => {
    harness.result.data = { ...inquiry, programs: null, alsoInterested: [] };
    const html = render(DetailRoute);
    expect(html).toContain("<a>Leadership</a>");
    expect(html).not.toContain("Also interested in");
  });
  it("shows missing contact details safely, multiple programmes, duration and additional contacts", () => {
    harness.result.data = { ...inquiry, fullName: null, email: null, phone: null, hasContactRoute: false,
      programs: ["Leadership", "Coaching"], duration: "pocket", contacts: [{ id: "contact", name: "Jo <Staff>", email: null, phone: null, createdAt: new Date() }] };
    const html = render(DetailRoute);
    for (const text of ["No contact details supplied", "Missing contact information", "Coaching", "Pocket (2 hrs)", "Designation", "Add contact", "Jo &lt;Staff&gt;", "acknowledgment was not applicable"]) expect(html).toContain(text);
    expect(html).not.toContain("First reply overdue");
    expect(html).not.toContain("mailto:null");
    expect(html).not.toContain("tel:null");
    expect(html).toContain("Edit contact Jo &lt;Staff&gt;");
  });
  it("shows before/after details and actor for contact edits in history", () => {
    harness.result.data = { ...inquiry, history: [{ id: "edit", createdAt: new Date(), changes: {
      contactEdited: { from: { name: "Old Person", email: "old@company.test", phone: null }, to: { name: "New Person", email: null, phone: "+639171234567" } },
      actor: { to: { name: "Editor", email: "editor@company.test" } }
    } }] };
    const html = render(DetailRoute);
    for (const text of ["Company contact edited", "Old Person", "New Person", "old@company.test", "Not supplied", "Editor"]) expect(html).toContain(text);
  });
  it("shows loading/empty/error states and hides cached customer data on errors", () => {
    harness.result.isPending = true;
    expect(render(ListRoute)).toContain("Loading inquiries");
    harness.result.isPending = false; harness.result.data = { items: [], hasMore: false };
    expect(render(ListRoute)).toContain("No inquiries match");
    harness.result.data = { items: [inquiry], hasMore: false }; harness.result.isError = true; harness.result.error = new Error("staff_access_required");
    expect(render(ListRoute)).toContain("Your account does not have inquiry access");
    expect(render(ListRoute)).not.toContain("Sample Company");
    harness.result.data = inquiry;
    expect(render(DetailRoute)).not.toContain("Sample Company");
  });
  it("shows every submitted requirement, date range, and provider acceptance with escaped customer text", () => {
    harness.result.data = inquiry;
    /* Dates use non-breaking spaces so they never wrap mid-date. */
    const html = render(DetailRoute).replaceAll("\u00a0", " ");
    for (const text of ["HR manager", "maya@company.test", "Manila", "Jan 12, 2027", "Jan 14, 2027", "Coaching", "Customer Acknowledgement", "Staff Notification", "Accepted by email provider"]) expect(html).toContain(text);
    expect(html).toContain("&lt;script&gt;untrusted&lt;/script&gt;");
    expect(html).not.toContain("<script>untrusted</script>");
    expect(html.match(/>Retry email</g)).toHaveLength(1);
  });
  it("offers precisely the permitted actions for each lifecycle state", () => {
    for (const status of Object.keys(inquiryTransitions) as (keyof typeof inquiryTransitions)[]) {
      harness.result.data = { ...inquiry, status };
      const html = render(DetailRoute);
      for (const next of ["TENTATIVE", "DEFINITE", "LOST", "SPAM"] as const) {
        expect(html.includes(`>${inquiryActionLabels[next]}<`)).toBe(inquiryTransitions[status].includes(next));
      }
    }
  });
  it("supports rough dates and zero proposal values", () => {
    harness.result.data = { ...inquiry, targetDateFrom: null, targetDateTo: null, targetDateText: "Early next year", estimatedValueCentavos: 0 };
    expect(render(DetailRoute)).toContain("Early next year");
    expect(render(DetailRoute)).toContain("₱0");
  });
  it("lands assigned users on inquiries and leaves unassigned users on existing settings", async () => {
    const beforeLoad = LandingRoute.options.beforeLoad as () => Promise<unknown>;
    harness.access.mockResolvedValue({ role: "staff" });
    await expect(beforeLoad()).rejects.toMatchObject({ to: "/inquiries" });
    harness.access.mockRejectedValue(new Error("staff_access_required"));
    await expect(beforeLoad()).rejects.toMatchObject({ to: "/settings/access" });
    harness.access.mockRejectedValue(new Error("access_unavailable"));
    await expect(beforeLoad()).rejects.toThrow("access_unavailable");
  });
});

function findElement(node: ReactNode, type: string): ReactElement<Record<string, unknown>> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Record<string, unknown>>(child)) continue;
    if (child.type === type) return child;
    const found = findElement(child.props.children as ReactNode, type);
    if (found) return found;
  }
}

describe("Status confirmation forms", () => {
  const draft: InquiryDraft = { selected: "proposal_sent", expectedStatus: "TENTATIVE", value: 1250000, reason: "", validation: "" };
  const submit = (tree: ReactNode) => (findElement(tree, "form")!.props.onSubmit as (event: { preventDefault(): void }) => void)({ preventDefault() {} });
  it("sends the reviewed status and validated proposal value, and blocks an empty amount", () => {
    const setDraft = vi.fn();
    submit(InquiryActions({ inquiry: { id: inquiry.id, status: "TENTATIVE", proposalSentAt: null }, draft, setDraft }));
    expect(harness.recordMilestone).toHaveBeenCalledWith({ data: { id: inquiry.id, expectedStatus: "TENTATIVE", milestone: "proposal_sent", estimatedValueCentavos: 1250000 } });
    harness.recordMilestone.mockClear();
    submit(InquiryActions({ inquiry: { id: inquiry.id, status: "TENTATIVE", proposalSentAt: null }, draft: { ...draft, value: null }, setDraft }));
    expect(harness.recordMilestone).not.toHaveBeenCalled();
    expect(setDraft).toHaveBeenCalled();
  });
  it("blocks a stale confirmation, shows the latest status and retains the loss reason", () => {
    const setDraft = vi.fn();
    const tree = InquiryActions({ inquiry: { id: inquiry.id, status: "TENTATIVE" }, draft: { ...draft, selected: "LOST", expectedStatus: "INQUIRY", reason: "Budget unavailable" }, setDraft });
    submit(tree);
    expect(harness.mutate).not.toHaveBeenCalled();
    expect(setDraft).not.toHaveBeenCalled();
    const html = renderToStaticMarkup(withTooltips(tree));
    // Radix portals omit their content in server rendering; inspect the form itself.
    const form = renderToStaticMarkup(createElement(Dialog, { open: true }, findElement(tree, "form")!));
    expect(form).toContain("Budget unavailable");
    expect(form).toContain("latest status is Tentative");
    expect(html).toContain("Record sent proposal");
  });
  it("keeps entered values and displays a safe failure message", () => {
    harness.mutationError = new Error("crm_unavailable");
    const tree = InquiryActions({ inquiry: { id: inquiry.id, status: "TENTATIVE", proposalSentAt: null }, draft, setDraft: vi.fn() });
    const form = renderToStaticMarkup(createElement(Dialog, { open: true }, findElement(tree, "form")!));
    expect(form).toContain("12,500");
    expect(form).toContain("Unable to load or save this inquiry");
  });
});
