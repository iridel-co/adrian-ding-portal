# CRM revisions: batch 1 implementation plan

Date: December 8, 2026

Status (December 9): all three slices are implemented and committed on
`feat/crm-inquiry-stages`. Local migrations applied successfully during PR
preparation. Typecheck, 494 unit tests and build pass; the isolated database suite
passes 93 of 94 tests, with one previously documented Turnstile-bypass assertion
failure. Admin contact browser checks passed, and PR screenshots cover inquiry
and payment screens plus email rendering. Staff-role browser acceptance, Ced's
public-form integration and real staging email delivery remain outstanding.
Nothing in this status establishes hosted deployment.

Slice 2 decisions approved by Bryan on December 9: version 2 requests with
optional name/email/phone, required programme selections and duration; retain
unversioned requests unchanged; use Pocket at two hours provisionally. See
`docs/crm/INQUIRY-V2.md` for the exact API handoff and acceptance checks.

## Outcome and ownership

Staff can track corporate inquiries using Maximum Impact's terminology, keep
additional contacts for the company involved, capture the revised training
requirements, and include multiple payment destinations in registration emails.

Sources:

- [Assigned revisions tracker](https://docs.google.com/document/d/1dntkmbQNBVuo0_q10joCQ2d-vFcvak0bbaTI3TjZ4vI/edit),
  reviewed December 8, 2026. Use the Website Revisions Tracker section for current
  assignments; its status labels do not establish local or deployed completion.
- `../../Iridel x Maximum Impact F2F Meeting Minutes - Website Review_12022026.pdf`,
  principally pages 7–9, for the original business requirements. The structured
  notes take precedence over the rough notes for planning; retain conflicting
  requirements for confirmation rather than silently resolving them.

Bryan confirmed the split on December 8, 2026: Ced owns the client-facing web app;
Bryan owns the admin portal work for these CRM revisions, including the database,
intake API, validation, staff screens, email generation, migrations, and tests.
This confirms the existing decision in
`../../docs/adr/0001-crm-placement-and-payment-boundary.md`. Shared tracker
assignments mean coordinating across this boundary: Ced implements public pages,
forms, pricing displays, and submission summaries; Bryan implements their API,
data, CRM, and email support. This batch supplies Ced an updated integration
contract and acceptance scenarios; public form implementation is a coordinated
dependency. Separate CMS assignments to Zeus remain outside this CRM batch.

The plan is grounded in the current local Portal source. Older handoff documents
describe earlier behavior and are not evidence of current deployed behavior.

## Scope

| Included | Result |
| --- | --- |
| Inquiry lifecycle | Inquiry → Tentative (Negotiation) → Definite (Contract Signed), with explicit handling of legacy records and exception states. |
| Company contacts | Admin and Staff can add contacts to a company within an inquiry; company remains the page heading. |
| Corporate inquiry fields | Optional contact name/email/phone, required company, Designation label, multiple signature programmes, duration, and matching staff/email summaries. |
| Payment accounts | Primary account plus alternatives, at least one usable account before registration intake is enabled, no more than three accounts in payment instructions. |
| Payment email copy | Bold “Reply to this email thread with your registration reference…” instruction. |
| Handoff and verification | API documentation, migration rehearsal, relevant automated checks, email previews, and staff/browser acceptance scenarios. |

Group registration is required follow-up work jointly assigned to Ced and Bryan,
and remains outside batch 1. Its participant lists, group discounts, and related
pricing/email changes belong to the separate batch described below. Logo CRUD,
blurb removal, and unrelated website presentation changes also remain outside
this batch. Existing individual-registration pricing and payment confirmation
remain the baseline regression scenarios for batch 1.

### Assignment coverage

| Tracker revision | Owner(s) in tracker | Planned delivery |
| --- | --- | --- |
| CRM > inquiries: phase terminology | Bryan | Batch 1, slice 1: stages, history, actions, filters, and legacy handling. |
| CRM > inquiries: additional company contacts | Bryan | Batch 1, slice 2: contact storage and staff controls, optional initial contact fields, company heading. |
| Corporate training page: duration; Corporate training form fields; Corporate training inquiry forms | Cedric and Bryan | Batch 1, slice 2: Bryan supplies intake validation, storage, CRM display, and email summaries; Ced supplies public duration presentation, fields, flow, and review summary. |
| CRM > payment accounts; Email | Bryan | Batch 1, slice 3: payment destinations and revised email instruction. |
| Workshop forms; Workshop form Fields; Registrant form summary | Cedric and Bryan | Separate group-registration batch: Ced supplies the public form and review summary; Bryan supplies booking intake, participant data, CRM views, pricing validation, and emails. |

The shared rows do not assign public website implementation to Bryan. Agree the
request/response contract and business rules with Ced before integrating each
form. The tracker confirms ownership of group registration; it does not introduce
a new client requirement beyond the original minutes.

### Separate required batch: group registration

Plan and deliver this after batch 1, with implementation details kept separate
from the three batch 1 slices:

- Ced: individual/group selection, point-person and participant fields, promo
  messaging, and the client-facing submission summary.
- Bryan: group booking and participant storage, intake API and validation,
  capacity and duplicate handling, server-side pricing for the applicable regular
  or early-bird rate and group discount, CRM participant/payment views, and emails.
- Required behavior from the notes: small groups of 5–9 receive 5% off; groups of
  10 or more receive 10% off; group submissions omit salary range; emails go only
  to the point person and include a participant-name summary. The rough notes
  describe one submission and payment together.
- Resolve before the affected implementation: whether the point person always
  attends/counts toward seats and discounts, bookings of 2–4 participants, partial
  payment and cancellation behavior, and pricing/capacity rules when a group
  changes. Agree the API payload and compatibility with individual submissions.
- Resolve the registration-summary conflict with Ced/Bobby: the tracker puts
  workshop details first and registrant details below; the original structured
  minutes specify the reverse. Ced implements the agreed public summary order;
  Bryan aligns the email summary as required.

Batch 1 completion does not imply that these group-registration assignments are
complete. This scope outline is not a detailed group-registration implementation
plan and does not change the batch 1 delivery order.

## Decisions to resolve before the affected implementation

These are proposed defaults or open questions, not requirements confirmed by the
client. They do not prevent preparing contracts and isolated implementation work.

| Decision | Proposed approach | Why it matters |
| --- | --- | --- |
| Lost and Spam | Keep them as exception states outside the three main sales stages, subject to confirmation. | Existing records and filtering must remain understandable. |
| Legacy Contacted / Proposal Sent | Preview candidates for Tentative and review the mapping before applying it. A first reply alone does not establish negotiation. | Avoid assigning a stronger business meaning than the recorded event proves. |
| Legacy Won | Review whether a contract was actually signed before marking Definite. | Old Won means proposal acceptance in the current UI; it is not proof of a signed contract. |
| First reply tracking | Keep a separate “Record first reply” action and timestamp, independent of sales stage. | Staff may reply while an inquiry remains in Inquiry. Automatic acknowledgments do not count. |
| No contact information supplied | Accept the inquiry, notify staff, omit the customer acknowledgment when there is no email, and display “No contact details supplied.” | The minutes explicitly make the three contact fields optional. Do not silently require one of them. |
| Reminder with no contact route | Flag as missing contact information; do not issue a misleading “reply overdue” reminder until a usable email/phone is present. | Staff cannot reply without a contact route. Deadline timing after a contact is added needs agreement. |
| Contact scope | Initially associate additional contacts with the inquiry's company context; do not merge separate inquiries by company-name text. Confirm whether contacts must be shared across all inquiries for a company. | A reusable company directory requires company identity and linking, beyond an add-contact control. |
| New contact required fields | Name required; email and phone optional, validated when present. Confirm with the client. | The notes list fields but do not define validation for staff-added contacts. |
| Programme / designation / duration requiredness | Keep Designation required as Role is today; require at least one selected programme and a duration for the revised form, subject to confirmation. | The notes do not fully specify requiredness for these fields. |
| Pocket duration | Use 2 hours provisionally; confirm. | Structured notes say 2 hours, rough notes say 3. |
| Active versus shown accounts | Implemented default: 1–3 active accounts, exactly one primary, all active accounts shown. This remains subject to client review. | The minutes cap accounts shown in email, not explicitly all active accounts. |

Do not invent missing legacy values, contract-signature dates, programme choices,
contact routes, or duration. Display “Not recorded” where appropriate. The nine
remaining signature programmes are pending client material; use published CMS
programmes without adding placeholder choices.

## Delivery order

Use three reviewable implementation changes, followed by an integration checkpoint:

1. Inquiry stages and first-reply tracking.
2. Additional contacts and revised corporate inquiry contract.
3. Multiple payment accounts and payment email copy.
4. Integration verification and release handoff.

The account work does not depend on the corporate form changes. Each change
should include its own migration, backend behavior, staff UI, focused tests, and
documentation so it can be reviewed as a working slice.

### 1. Inquiry stages and first-reply tracking

- [ ] Define the new status values, allowed transitions, exception states, and
  required data per transition. “Mark Definite” must explicitly mean the contract
  is signed; no contract-upload feature is implied.
- [ ] Separate first-contact recording from stage changes. Preserve existing
  first-reply timestamps, proposal values, proposal timestamps, close dates,
  reasons, and audit history even where they are no longer stage prerequisites.
- [ ] Inventory existing status counts and generate a proposed mapping report
  against a staging copy. Resolve ambiguous records before the final backfill.
  Bryan confirmed that the local and hosted app contain test data and approved
  NEW/CONTACTED → INQUIRY, PROPOSAL_SENT → TENTATIVE, WON → DEFINITE.
  Standard `pnpm db:migrate` applies this mapping in either environment and
  preserves milestones. The report in `docs/CRM-REVISION-BATCH-1-STATUS-MAPPING.sql`
  remains available for inspecting records.
- [ ] Update database defaults/checks/indexes and server transition validation;
  preserve expected-current-state checks for simultaneous staff edits.
- [ ] Update status badges, filters, detail actions, bulk actions, and history.
  Retain the ability to read historical status names in audit JSON.
- [ ] Change reminder scheduling and delivery-time eligibility checks to use the
  separate first-reply state and available contact route. Recording a reply or
  closing an inquiry invalidates unclaimed overdue reminders; an already
  in-flight email cannot be recalled.

Primary files: `src/db/schema/crm.ts`, `src/features/crm/lifecycle.ts`,
`schemas.ts`, `staff.ts`, `presentation.ts`, `scheduler.ts`, `email.ts`,
`src/components/crm/inquiry-actions.tsx`, `inquiry-bulk-actions.tsx`, and
`src/routes/_app/inquiries/`.

Acceptance: a new inquiry starts at Inquiry; staff can record a first reply
without advancing the sales stage; Tentative and Definite have the agreed
semantics; stale edits fail safely; historical details remain readable; reminders
stop after an actual first reply regardless of stage.

### 2. Additional contacts and corporate inquiry fields

#### Data and staff controls

- [ ] Add an inquiry-contact table with inquiry ownership, name, optional email
  and phone, actor/time metadata, and audited additions. Keep the original form
  submission intact; additional contacts are separate staff-entered records.
- [ ] Allow both authorized Admin and Staff to add contacts through protected
  server functions. Existing access controls and origin checks still apply.
- [ ] Show submitted contact and additional contacts in a clearly labeled
  section under the company heading. Empty email/phone values render as missing
  text rather than broken `mailto:` or `tel:` links.
- [ ] Return the contacts in inquiry detail; record additions in the existing
  inquiry history. Adding a contact does not automatically send or resend mail.
- [ ] Add editing, archiving, primary-contact selection, or cross-inquiry contact
  sharing only if the agreed workflow requires them; they are not stated add-contact
  requirements in the minutes.
  Bryan approved editing additional contacts on December 9. Name/email/phone
  edits now include before/after audit history and stale-edit protection. The
  submitted contact stays preserved; archiving/primary/shared contacts remain out.

#### Revised intake and communication

- [ ] Split corporate contact validation from registration validation. Corporate
  name/email/phone become optional; individual registration fields stay required.
  Normalize empty optional corporate fields consistently to null in storage.
- [ ] Update corporate database nullability and normalized-email checks without
  relaxing registration constraints inherited from the shared helper.
- [ ] Show “Designation” instead of “Role”; retain the legacy `role` request field
  during compatibility support rather than breaking callers for a label change.
- [ ] Add multiple programme selections and duration storage. Keep selected
  programme titles as submission snapshots, consistent with current intake;
  retain existing “Also interested in” answers separately.
- [ ] Use stable duration values with display labels: Keynote (1 hr), Pocket
  (provisionally 2 hrs), Halfday (3–4 hrs), Full Day (8 hrs), Two Days (16 hrs).
- [ ] Update staff summaries, programme sorting/display, customer acknowledgment,
  internal notification, overdue templates, and previews for arrays and blanks.
  Greet a customer without a supplied name generically.
- [ ] Always save the inquiry and team notification atomically. Queue a customer
  acknowledgment only when an email is supplied. With no email, show that no
  acknowledgment was applicable rather than creating a permanently failing job.
- [ ] Leave queued/sent email snapshots and retry recipients unchanged. A staff
  contact addition must not redirect historical email jobs.

Primary files: `src/db/schema/crm.ts`, schema exports/relations,
`src/features/crm/schemas.ts`, `service.ts`, `functions.ts`, `staff.ts`,
`templates.tsx`, `src/routes/_app/inquiries/`, and a new contact service/UI.

#### Ced's integration contract

- [ ] Agree an explicit revised request shape, for example `schemaVersion: 2`
  with `programs: string[]`, `duration`, and optional corporate contact fields.
  Keep the legacy request shape accepted during the web transition. Document
  exact bounds, empty-field handling, accepted response, and error behavior.
- [ ] Preserve legacy normalization and payload hashing for legacy requests.
  A retry of an already accepted old request must still match its saved key;
  converting all old payloads to the new shape before hashing would break this.
- [ ] Update the public OpenAPI generator and API contract. Supply old/new
  request examples and contactless submission/confirmation scenarios.
- [ ] Handoff public form updates: contact details → company → training request;
  optional contact fields, Designation, programme multi-select, duration, and
  review summary with contact/company information separated from training details.
- [ ] Handoff confirmation copy: promise an acknowledgment email only when an
  email was supplied. Preserve unresolved original retry payloads/keys across
  deployment; do not silently transform them into new submissions.

Portal contract files: `src/features/shared/openapi.ts`,
`src/features/shared/public-schemas.ts`, and `docs/web-api-contract.md`.
The latter is currently an existing untracked draft: preserve its content and
review before incorporating revisions.

Web handoff locations: `web/src/lib/corporate-inquiry.ts`,
`web/src/app/corporate-training/_sections/inquiry-{form,model,schedule-fields,review}.tsx`
(model is `.ts`), and the inquiry-received summary/handoff. Ced implements these
in the separate web repository.

Acceptance: both old and revised forms save correctly; old accepted requests
still replay without duplicate records; a company inquiry without contact details
saves and notifies staff; multiple programmes/duration survive intake through
staff view and email; Staff can add contacts with a recorded actor and time.

### 3. Multiple payment accounts and email wording

- [ ] After agreeing active-versus-shown semantics, replace the one-active-account
  restriction with one primary plus up to two alternatives for payment emails.
  Use deterministic ordering: primary first, alternatives by saved position.
- [ ] Preserve Admin-only account mutations and Staff read access.
- [ ] Define one transaction-safe operation for saving the active selection and
  primary. Serialize all activate/deactivate/archive/primary changes with the same
  database lock; enforce primary uniqueness in the database. Concurrent operations
  must not leave zero eligible accounts, multiple primaries, or over three selected.
- [ ] Support an empty initial installation, but block registration intake until
  at least one complete, nonarchived payment destination is configured. Once a
  valid selection exists, require a replacement before removing its last account
  or primary.
- [ ] Backfill the existing active account as primary. Inspect the environment
  fallback `REGISTRATION_PAYMENT_ACCOUNT_ID` before migration; promote a valid
  fallback only through an explicit migration decision when no active account
  exists. An environment value must not silently override the chosen set later.
- [ ] Update the payment-account page with explicit Primary, Active/Shown, and
  Inactive states, primary selection, useful validation, and replacement guidance.
- [ ] Update registration intake from selecting one destination to validating
  and snapshotting the whole chosen set. Preserve its download-outside-locks and
  recheck-before-save behavior for every QR and account. Reject invalid selections
  clearly instead of silently dropping a configured alternative.
- [ ] Render 1–3 labeled account/QR blocks in HTML and plain text, with uniquely
  named QR attachments. Keep all details and attachments together in the saved
  email payload; retries use the original payload after account edits.
- [ ] Bold the HTML instruction and match the plain text wording:
  “Reply to this email thread with your registration reference and a photo or
  screenshot of your payment proof.”
- [ ] Keep the existing manual payment verification flow and payment methods;
  listing alternatives does not add automatic payment processing.

Primary files: `src/db/schema/payments.ts`,
`src/features/crm/payment-accounts{,-schemas,-functions}.ts`, `config.ts`,
`registration-service.ts`, `registration-template.tsx`,
`src/routes/_app/payment-accounts.tsx`, and email preview fixtures.

Acceptance: emails show exactly the chosen destinations and matching QR codes,
primary first; fourth selection/last-account removal/invalid QR are rejected;
simultaneous account changes preserve the invariants; old queued messages retry
unchanged; a normal individual registration and payment acknowledgment still work.

## Verification and release checkpoint

- [ ] Add or update focused tests for real behavior: lifecycle transitions,
  first-reply/reminder independence, contactless inquiries, contact authorization
  and history, legacy retries, multi-programme storage, payment-selection
  concurrency, QR/email snapshots, and account edit/retry behavior.
- [ ] Extend existing `foundation.integration.test.ts` coverage for migration
  backfills, foreign keys/checks, and transactions using temporary databases.
  Use `CRM_INTEGRATION_DATABASE_URL`, never a production connection for tests.
- [ ] Run Portal `pnpm typecheck`, `pnpm test`, and `pnpm build` after implementation.
  Database tests require the explicit local integration database opt-in; record
  separately whether they ran rather than treating a skipped suite as proof.
- [ ] Rehearse on staging data: old stages including ambiguous Won records,
  multiple inquiry histories, missing new fields, active/fallback payment setup,
  and already queued email jobs. Review before/after counts and sample records.
- [ ] Review staff screens at desktop/mobile sizes and email previews with
  one/two/three destinations, long names, optional contact blanks, and multiple
  selected programmes. Use controlled recipients for a real staging send.
- [ ] Verify the integrated public form with Ced: legacy and revised submission,
  contactless success copy, validation, lost-response retry, and staff readback.
- [ ] Prepare deployment order: compatible additive schema → Portal/API → public
  website → verify usage → retire legacy fields/contracts in later cleanup.
  Use an agreed short intake/mutation/scheduler pause if a status-constraint
  cutover cannot support the old running code. Do not run an incompatible
  backfill while old code is still serving requests.
- [ ] Write a rollback procedure per migration. Additive fields can remain when
  rolling back compatible code; status conversion and multi-active-account writes
  require a tested reverse mapping or forward fix, not an assumed code-only rollback.
- [ ] Prepare screenshots and a concise change list for Bobby's client review.
  Publishing updates to a team channel and deploying are separate authorized
  actions; this planning task does neither.

## Completion criteria

Batch 1 is implemented when the agreed business rules work in the Portal,
existing records and pending jobs remain usable, relevant checks pass, and Ced
has an exact integration contract. It is integrated when the revised public form
has also passed the staging scenarios. Production completion requires deployed
migrations, application verification, and the client's review of the resulting flow.

No delivery-date commitment is made by this plan. The largest uncertainties for
this batch are legacy-stage mapping, contact sharing across inquiries, and the
public-form integration schedule.

## Slice 3 implementation checkpoint — December 9

Implemented the simple active/shown default and a single audited, serialized
selection operation. Admin actions show accounts, remove alternatives and switch
primary; active editing retains the selection. The primary cannot be removed
until a replacement is selected. Registration checks every selected account and
QR, downloads outside locks, rechecks all snapshots, and saves 1–3 labeled
destinations with matching, uniquely named QR attachments. HTML bolds the revised
reply-to-thread instruction; plain text uses the same wording. Old jobs are not
rewritten. Rollout, fallback inspection and rollback guidance are in
`docs/crm/PAYMENT-ACCOUNTS.md`.

Do not infer deployment or migration success from the implementation. Local
Postgres is running, but this sandbox rejects its TCP connection with EPERM.
Database integration coverage and payment-account browser acceptance remain
outstanding. Admin contact checks for slice 2 passed; Staff browser checks and
Ced's integrated public form remain outstanding.

### PR preparation update

The initial database network blocker was resolved later on December 9. Local
migrations applied successfully. Database integration now passes 93/94 cases;
the one remaining failure expects Turnstile calls despite the existing hard-coded
bypass (also documented in PR #18). Newly added payment cases pass. Typecheck,
494 unit tests and build pass. Screenshot fixtures were removed and the prior
payment selection was restored and verified. See the newer verification notes
in `docs/crm/INQUIRY-V2.md` and `docs/crm/PAYMENT-ACCOUNTS.md`; earlier blocker
notes above describe the initial attempts rather than current verification.
