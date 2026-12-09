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

## Implemented defaults and remaining business confirmations

The rules below describe implementation decisions and outstanding client review.
They do not reopen completed work. Bryan approved v2 requiredness and the
provisional Pocket duration; client confirmations remain distinct from coding.

| Decision | Implemented rule / remaining confirmation | Why it matters |
| --- | --- | --- |
| Lost and Spam | Keep them as exception states outside the three main sales stages, subject to confirmation. | Existing records and filtering must remain understandable. |
| Legacy Contacted / Proposal Sent | Approved for the existing test data: CONTACTED → INQUIRY; PROPOSAL_SENT → TENTATIVE. The migration is implemented and applied locally. | Avoid assigning a stronger business meaning than the recorded event proves. |
| Legacy Won | Approved for the existing test data: WON → DEFINITE. Review any future non-test legacy data before using this mapping. | Old Won means proposal acceptance in the current UI; it is not proof of a signed contract. |
| First reply tracking | Keep a separate “Record first reply” action and timestamp, independent of sales stage. | Staff may reply while an inquiry remains in Inquiry. Automatic acknowledgments do not count. |
| No contact information supplied | Accept the inquiry, notify staff, omit the customer acknowledgment when there is no email, and display “No contact details supplied.” | The minutes explicitly make the three contact fields optional. Do not silently require one of them. |
| Reminder with no contact route | Flag as missing contact information; do not issue a misleading “reply overdue” reminder until a usable email/phone is present. | Staff cannot reply without a contact route. Deadline timing after a contact is added needs agreement. |
| Contact scope | Initially associate additional contacts with the inquiry's company context; do not merge separate inquiries by company-name text. Confirm whether contacts must be shared across all inquiries for a company. | A reusable company directory requires company identity and linking, beyond an add-contact control. |
| New contact required fields | Name required; email and phone optional, validated when present. Confirm with the client. | The notes list fields but do not define validation for staff-added contacts. |
| Programme / designation / duration requiredness | Implemented as Bryan approved: Designation, at least one programme and duration are required for v2. Keep the documented contract for Ced. | The notes do not fully specify requiredness for these fields. |
| Pocket duration | Use 2 hours provisionally; confirm. | Structured notes say 2 hours, rough notes say 3. |
| Active versus shown accounts | Implemented default: 1–3 active accounts, exactly one primary, all active accounts shown. This remains subject to client review. | The minutes cap accounts shown in email, not explicitly all active accounts. |

Do not invent missing legacy values, contract-signature dates, programme choices,
contact routes, or duration. Display “Not recorded” where appropriate. The nine
remaining signature programmes are pending client material; use published CMS
programmes without adding placeholder choices.

## Delivery status and remaining work

The three implementation slices are already in [PR #19](https://github.com/iridel-co/adrian-ding-portal/pull/19).
They are retained below as a completion record, not a new implementation queue.
Checked items mean implemented locally; they do not mean deployed or accepted
end to end through Ced's public form.

| Part | Portal/API implementation | Verification completed | Remaining work |
| --- | --- | --- | --- |
| 1. Inquiry stages and milestones | Complete | Bryan's stage testing; automated lifecycle/reminder checks; desktop/mobile header checks | Review and release checks below. |
| 2. Company contacts and revised inquiries | Complete, including contact add/edit and the v2 API contract | Admin contact browser acceptance; automated validation, storage, retries, authorization, audit and snapshot checks | Ced's public form, joint integration, Staff-role browser acceptance, staging email delivery and client confirmations. |
| 3. Payment accounts and email copy | Complete | New payment database tests; account/confirmation screen inspection; rendered email previews | Full Staff-role browser acceptance, staging QR/email delivery and release checks. |

Next work is integration verification and release handoff. Do not reimplement
contact management, optional intake fields, programmes/duration, or payment
selection as prerequisites for that work. Fix only gaps demonstrated by review
or the remaining acceptance scenarios.

### 1. Inquiry stages and first-reply tracking

- [x] Define the new status values, allowed transitions, exception states, and
  required data per transition. “Mark Definite” must explicitly mean the contract
  is signed; no contract-upload feature is implied.
- [x] Separate first-contact recording from stage changes. Preserve existing
  first-reply timestamps, proposal values, proposal timestamps, close dates,
  reasons, and audit history even where they are no longer stage prerequisites.
- [x] Supply the status-mapping report and migration for the approved test-data
  mapping. Staging rehearsal remains a release check below. Bryan confirmed that
  the local and hosted app contain test data and approved
  NEW/CONTACTED → INQUIRY, PROPOSAL_SENT → TENTATIVE, WON → DEFINITE.
  Standard `pnpm db:migrate` applies this mapping in either environment and
  preserves milestones. The report in `docs/CRM-REVISION-BATCH-1-STATUS-MAPPING.sql`
  remains available for inspecting records.
- [x] Update database defaults/checks/indexes and server transition validation;
  preserve expected-current-state checks for simultaneous staff edits.
- [x] Update status badges, filters, detail actions, bulk actions, and history.
  Retain the ability to read historical status names in audit JSON.
- [x] Change reminder scheduling and delivery-time eligibility checks to use the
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

### 2. Additional contacts and corporate inquiry fields — implemented

**No additional-contact implementation remains.** The add/edit workflow already
implemented and browser-tested is this part's contact-management requirement.
The other Portal/API requirements below are also implemented. The remaining
checklist is integration and acceptance, with ownership stated explicitly.

#### Completed: data and staff controls

- [x] Store additional contacts on their owning inquiry, with name, optional
  email/phone and actor/time metadata; preserve the original form submission.
- [x] Allow authorized Admin and Staff through protected server functions with
  the existing origin checks. Automated authorization checks cover these roles;
  Staff-role browser acceptance remains separate.
- [x] Keep the company as the page heading and distinguish the original contact
  from additional company contacts. Render missing values without broken links.
- [x] Return contacts in inquiry detail and audit additions without sending or
  resending emails or redirecting saved recipients.
- [x] Edit additional contacts, as Bryan approved on December 9, with before/after
  audit history, stale-edit protection and transaction rollback if audit fails.

Admin browser acceptance passed for add/edit, required-name and invalid-phone
validation, clearing phone, refresh persistence, cancel without saving, audit
history with actor/time, two-tab conflict rejection and reopening with current
values. This is completed work, not another task to schedule.

Deleting/archiving contacts, primary-contact selection and cross-inquiry sharing
remain outside the agreed slice; they are not pending implementation items.

#### Completed: revised intake and communication

- [x] Accept optional corporate name/email/phone in v2 and normalize omitted or
  blank values to null, while retaining required individual-registration contacts.
- [x] Apply the corporate nullability/validation changes without relaxing
  workshop-registration constraints. The local migration has run.
- [x] Display **Designation** while retaining the API field `role`.
- [x] Store multiple programme-title snapshots and duration; retain
  `alsoInterested` separately and preserve legacy rows without invented values.
- [x] Support Keynote (1 hr), Pocket (provisionally 2 hrs), Halfday (3–4 hrs),
  Full Day (8 hrs) and Two Days (16 hrs).
- [x] Update staff summaries, programme sorting/display and email rendering for
  multiple programmes, duration and absent contacts, including generic greetings.
- [x] Save the inquiry and team notification atomically; queue the customer
  acknowledgment only when a submitted email exists.
- [x] Show missing contact information and suppress overdue reminders until a
  usable submitted or additional email/phone exists. Keep the original deadline
  when a contact is added; a different timing policy needs explicit agreement.
- [x] Preserve queued/sent email snapshots and retry recipients after contact
  additions or edits.

These behaviors have automated coverage. The public-form-to-Portal/email flow
still needs joint acceptance after Ced integrates the form; screenshots from
synthetic fixtures are not evidence of that end-to-end flow.

#### Completed: Portal contract and handoff documentation

- [x] Define and document `schemaVersion: 2`, `programs: string[]`, duration,
  optional contacts, validation bounds, normalization and response/error behavior.
- [x] Retain unversioned requests, their normalization/hash and original retry
  keys without silently converting old retries into v2 requests.
- [x] Update OpenAPI and the committed API contract, including old/new examples
  and contactless submission/confirmation scenarios.
- [x] Document the public form order, fields, review summary, conditional email
  promise and retry rules for Ced. Documentation being ready does not establish
  that Ced's implementation or joint acceptance is complete.

Portal references: [v2 handoff](crm/INQUIRY-V2.md),
[API contract](web-api-contract.md), `src/features/shared/openapi.ts`,
`src/features/crm/schemas.ts`, `service.ts`, `staff.ts`, `inquiry-contacts.ts`,
`templates.tsx`, `src/components/crm/inquiry-contacts.tsx` and
`src/routes/_app/inquiries/`.

#### Remaining part 2 work — integration and acceptance only

- [ ] **Ced:** integrate the public v2 form: contact details → company → training
  request; optional name/email/phone, Designation, programme multi-select,
  duration and a review summary separating contact/company from training details.
- [ ] **Ced:** update success copy so an acknowledgment email is promised only
  when an email was supplied; preserve original payloads/keys for unresolved
  retries across deployment.
- [ ] **Bryan + Ced:** verify the integrated form against the documented contract:
  legacy and v2 submissions, contactless and email-only submissions, invalid
  input, multiple programmes/duration, lost-response retries without duplicates,
  Portal readback and the expected saved email jobs/content.
- [ ] **Bryan:** run browser acceptance as Staff for the already implemented
  contact add/edit workflow; investigate only failures found by this check.
- [ ] **Bryan:** verify real staging delivery to controlled recipients, including
  a generic greeting for email-only submissions and no acknowledgment for
  contactless submissions. Keep this distinct from template/database tests.
- [ ] **Bryan + client:** confirm provisional Pocket duration and any requested
  change to contact scope or reminder timing. Keep current implemented defaults
  unless a different rule is explicitly agreed; do not add a company directory
  or other contact features as implied follow-up work.

Ced's web locations are `web/src/lib/corporate-inquiry.ts` and
`web/src/app/corporate-training/_sections/inquiry-{form,model,schedule-fields,review}`
(model is `.ts`, components `.tsx`), plus the inquiry-received summary/handoff,
in the separate web repository.

Part 2 is **implemented** in Portal/API. Mark it **integrated** only after the
public-form scenarios above pass. Hosted rollout remains in the shared release
checkpoint; it does not require rebuilding the completed contact controls.

### 3. Multiple payment accounts and email wording

- [x] Using the implemented active/shown default, replace the one-active-account
  restriction with one primary plus up to two alternatives for payment emails.
  Use deterministic ordering: primary first, alternatives by saved position.
- [x] Preserve Admin-only account mutations and Staff read access.
- [x] Define one transaction-safe operation for saving the active selection and
  primary. Serialize all activate/deactivate/archive/primary changes with the same
  database lock; enforce primary uniqueness in the database. Concurrent operations
  must not leave zero eligible accounts, multiple primaries, or over three selected.
- [x] Support an empty initial installation, but block registration intake until
  at least one complete, nonarchived payment destination is configured. Once a
  valid selection exists, require a replacement before removing its last account
  or primary.
- [x] Backfill the database-active account as primary and remove runtime environment
  fallback selection. If none was active, an admin must explicitly select a valid
  primary. Target-environment configuration inspection remains a rollout check.
- [x] Update the payment-account page with explicit Primary, Active/Shown, and
  Inactive states, primary selection, useful validation, and replacement guidance.
- [x] Update registration intake from selecting one destination to validating
  and snapshotting the whole chosen set. Preserve its download-outside-locks and
  recheck-before-save behavior for every QR and account. Reject invalid selections
  clearly instead of silently dropping a configured alternative.
- [x] Render 1–3 labeled account/QR blocks in HTML and plain text, with uniquely
  named QR attachments. Keep all details and attachments together in the saved
  email payload; retries use the original payload after account edits.
- [x] Bold the HTML instruction and match the plain text wording:
  “Reply to this email thread with your registration reference and a photo or
  screenshot of your payment proof.”
- [x] Keep the existing manual payment verification flow and payment methods;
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

- [x] Add or update focused tests for real behavior: lifecycle transitions,
  first-reply/reminder independence, contactless inquiries, contact authorization
  and history, legacy retries, multi-programme storage, payment-selection
  concurrency, QR/email snapshots, and account edit/retry behavior.
- [x] Extend existing `foundation.integration.test.ts` coverage for migration
  backfills, foreign keys/checks, and transactions using temporary databases.
  Use `CRM_INTEGRATION_DATABASE_URL`, never a production connection for tests.
- [x] Run Portal `pnpm typecheck`, `pnpm test`, and `pnpm build` after implementation.
  Database tests require the explicit local integration database opt-in; record
  separately whether they ran rather than treating a skipped suite as proof.
- [ ] Resolve the known Turnstile test/verification discrepancy before treating
  the full database suite as passing; do not repeat completed contact work to
  address this unrelated assertion.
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
- [x] Prepare screenshots and a concise change list for Bobby's client review.
  Publishing updates to a team channel and deploying are separate authorized
  actions; this planning task does neither.

## Completion criteria

Batch 1 is implemented when the agreed business rules work in the Portal,
existing records and pending jobs remain usable, relevant checks pass, and Ced
has an exact integration contract. It is integrated when the revised public form
has also passed the staging scenarios. Production completion requires deployed
migrations, application verification, and the client's review of the resulting flow.

No delivery-date commitment is made by this plan. The remaining dependencies are
public-form integration, client review of provisional defaults, staging acceptance
and release preparation. Cross-inquiry contact sharing is outside this batch.

## Current verification checkpoint — December 9

Local migrations applied successfully. Typecheck, 494 unit tests and build pass.
The isolated PostgreSQL suite passes 93/94 cases, including the new contact and
payment cases. The remaining failure expects Turnstile verification calls despite
the existing hard-coded bypass, also documented in PR #18. Resolving that known
test/verification discrepancy remains open; the full database suite is not green.

Admin contact browser acceptance and the responsive Inquiry header checks passed.
Payment screenshots and email previews show rendering with synthetic fixtures;
they do not establish real staging delivery or Ced's public-form integration.
Screenshot fixtures were removed and the prior payment selection was restored
and verified. See [inquiry verification](crm/INQUIRY-V2.md) and
[payment verification/rollout](crm/PAYMENT-ACCOUNTS.md) for details.
