# Workshop payment destinations

December 9, 2026. Batch 1, slice 3; local implementation.

## Staff workflow

Admins manage payment destinations at `/payment-accounts`. Staff have read access.
The primary is shown first in new payment emails, followed by up to two active
alternatives in their saved order. Every active account is shown. Any number of
inactive accounts may be stored. Adding an alternative appends it to the order;
switching primary keeps the other selected accounts as alternatives. A fourth
selection is rejected. Remove an alternative first if all three slots are used.

Use **Show in payment emails** to add an inactive account, **Make primary** to
select the first destination, and **Remove from payment emails** for alternatives.
Choose a replacement primary before removing or archiving the old one. Remove an
account from emails before archiving it. Restoring leaves it inactive. Editing a
selected account preserves its active/primary state. Selected accounts need
nonblank provider/name/number and an unarchived PNG/JPEG/WebP QR image up to 1 MiB.

The ordered selection can also be saved atomically with `$setPaymentSelection`:
`{ accountIds: [primaryId, alternativeId], primaryId }`. The primary is always
normalized to the front. Every account mutation takes the same database advisory
lock; primary uniqueness and active/archived consistency also have SQL constraints.
Concurrent requests serialize and must still satisfy the selection limits.

## Intake and saved emails

An empty installation can store accounts but cannot accept a new registration
until a valid primary is explicitly selected. Existing accepted submissions still
replay their original result without requiring the current payment selection.

Intake validates every selected account; it never silently drops a missing or
invalid alternative. QR downloads happen outside database locks. A second
transaction checks the account details, primary/order and all QR metadata again
before reserving the seat and saving the message. A changed selection returns
`intake_unavailable`; retry with the original payload/key. Failed downloads or
invalid configuration save no seat, reference, submission receipt or email.

HTML and text show labeled primary/alternative blocks and matching QR URLs.
Attachments are uniquely named `payment-qr-1.png`, `payment-qr-2.jpg`, etc.
HTML bolds: **Reply to this email thread with your registration reference and a
photo or screenshot of your payment proof.** Plain text uses the same wording.
Saved jobs contain all account details and attachment bytes; account edits do not
rewrite them or redirect their recipients. Payment verification remains manual.

## Migration and rollout

1. Review the target database and pause intake/account mutations for cutover.
   Back up the database and deployment configuration. Do not serve old account
   mutation code during or after the schema cutover.
2. Inspect `REGISTRATION_PAYMENT_ACCOUNT_ID` privately, if set, and compare it to
   the database's active account. The environment ID never overrides a selected
   set after this change. Clear a stale/invalid value; the deprecated field is
   still parsed for deployment compatibility.
3. Run `pnpm db:migrate`. The migration promotes the existing database-active
   account to primary. It does not choose a different account, create accounts,
   read environment values, or rewrite queued emails. An active archived account
   causes constraint validation to fail; inspect and repair that inconsistency
   before retrying instead of silently choosing a destination.
4. If there was no database-active account, explicitly choose a complete account
   in the portal as primary. If the former environment fallback is the desired
   account, verify its details/QR and choose it through the same admin workflow.
   Registration remains blocked until this decision is made.
5. Deploy the compatible Portal code, verify the selected set, then resume intake.
   No change to Ced's registration request format is required.

## Verification

Run typecheck, unit tests and build, then explicitly opt into the local database
suite:

```sh
CRM_INTEGRATION_DATABASE_URL=postgres://portal:portal_local_only@127.0.0.1:55432/adrian_ding_portal pnpm test src/features/crm/foundation.integration.test.ts
```

The integration suite creates/removes temporary databases and never uses the app
connection implicitly. Added cases cover the old active-account backfill,
concurrent activation and primary/removal/archive operations, audit rollback,
selected-account editing, pagination selection flags, invalid alternative QR,
selection changes during downloads, all three matching QR snapshots, and saved
payload delivery after account edits. Existing registration/payment acknowledgment
cases remain part of the suite. Unit coverage includes the selection bounds,
Staff/Admin/origin gates, and one/two/three-destination email content/attachments.

Browser acceptance after migration: verify Primary/Active–Shown/Inactive states;
add two alternatives; reject a fourth; change primary; remove/archive/restore an
alternative; edit the primary and refresh; verify Staff read-only behavior. Review
email previews for one/two/three destinations and long account names, plus the
normal individual registration and Paid acknowledgment. Use controlled recipients
for any real staging send.

PR preparation verification: local database connectivity was restored and
migrations applied successfully. Typecheck, 494 unit tests, and production build
pass. The isolated database suite passes 93 of 94 tests, including all new payment
selection/snapshot cases. Its remaining failure is the previously documented
registration HTTP test expecting seven Turnstile verification calls while the
existing hard-coded bypass makes zero. Bot verification is unchanged.

Browser screenshots show the primary/two-alternative states, primary confirmation,
and rendered one-/three-account emails using synthetic local fixtures and a
non-payable placeholder QR. Full Staff-role browser acceptance and real staging
delivery remain release checks. Fixtures were removed and the prior payment
selection was restored and verified. This is not a hosted deployment.

## Rollback

Prefer a forward fix while retaining the additive `is_primary` field. Rolling
back only the application is unsafe: old code expects at most one active account
and does not clear primary before deactivating it.

For a full rollback, pause intake/account writes, retain a backup of the selected
set and queued email payloads, and have the operator reduce the active selection
to the chosen primary in a transaction. Reverse the primary consistency checks,
primary index/column and restore `payment_account_one_active_idx` before serving
the old code. Reconcile the Drizzle migration ledger with the restored schema
using the backed-up deployment state; do not leave the latest migration recorded
against an older schema. Verify one active destination, registration acceptance,
and queued-message retry before resuming traffic. This reverse migration has not
been rehearsed in this session; use a restored staging copy first. Queued messages
must remain intact, including any already saved multi-account snapshots.
