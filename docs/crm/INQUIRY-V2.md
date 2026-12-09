# Corporate inquiry version 2

December 9, 2026. Portal implementation and web integration handoff.

Bryan approved the version 2 contract and provisional Pocket duration of two
hours. Ced owns the public form implementation. Existing unversioned requests
remain supported. Deploy the database migration and Portal before switching web.

## Request

POST `/api/corporate-inquiries` with an approved `Origin`, JSON content type,
and a UUID v4 `Idempotency-Key`. Send `schemaVersion: 2`, `programs` and
`duration` instead of the legacy `program` field. Do not send both shapes.

```json
{
  "schemaVersion": 2,
  "company": "Example Company",
  "role": "HR Manager",
  "programs": ["Leadership", "Communication"],
  "duration": "pocket",
  "attendees": "16 to 30",
  "targetDateText": "Next quarter",
  "venue": "Our office",
  "consent": true,
  "website": "",
  "turnstileToken": "fresh-widget-token"
}
```

Programme titles above are illustrative. Populate choices from published CMS
programmes; send titles as submission snapshots. Do not add placeholder choices.

| Field | Validation |
| --- | --- |
| `fullName` | Optional; omitted/trimmed blank becomes null. Nonblank: 2–200 characters. |
| `email` | Optional; omitted/trimmed blank becomes null. Nonblank: valid email, max 254 characters, trimmed and lowercased. |
| `phone` | Optional; omitted/trimmed blank becomes null. Nonblank: max 40 characters, 7–15 digits, optional leading +, spaces, parentheses, periods and hyphens. |
| `company` | Required, 2–200 characters. |
| `role` | Required, 2–200 characters. Display as **Designation**; keep the API field `role`. |
| `programs` | Required, 1–20 unique titles, each 1–200 characters. |
| `duration` | Required; one of the values below. |
| `attendees` | Required, 1–100 characters. |
| `venue` | Required, 2–300 characters. |
| `context` | Optional, max 5,000 characters. |
| `alsoInterested` | Optional, defaults to []; max 20 titles, each 1–200 characters; independent of selected programmes. |
| Dates | Same as legacy: ISO `targetDateFrom` plus optional `targetDateTo`, or nonblank `targetDateText` (max 200), never both. End cannot precede start. |
| `consent` | Must be true. |

Optional contact fields accept omitted values or empty strings, not explicit
JSON null. All strings are trimmed. Unknown fields are rejected.

| Duration value | Display |
| --- | --- |
| `keynote` | Keynote (1 hr) |
| `pocket` | Pocket (2 hrs), provisional |
| `half_day` | Halfday (3–4 hrs) |
| `full_day` | Full Day (8 hrs) |
| `two_days` | Two Days (16 hrs) |

## Acceptance, email and retries

Success remains HTTP 202 `{ "accepted": true }`. Error codes and CORS behavior
are unchanged. The team notification is saved atomically with the inquiry.
Customer acknowledgment is saved only when the submitted email is present.
Confirmation copy should promise an acknowledgment only when an email was
supplied; otherwise confirm receipt without promising an email.

Keep the original version, payload and key for retries. Previously accepted
legacy payloads retain their original normalization/hash. Do not upgrade an
unresolved legacy retry to version 2 under the same key. A changed version,
duration or answer under an accepted key returns HTTP 409
`idempotency_key_mismatch`. Use a fresh bot token on each attempt when enabled;
tokens and honeypots are excluded from the stored answer hash. Current code
temporarily bypasses Turnstile verification as described in README.

## Staff workflow

Open an inquiry from `/inquiries`. The company stays the page heading.
The original contact is labeled as submitted; empty values have no mailto/tel
links. **Add contact** records a required name and optional email/phone on this
inquiry only. Staff and Admin can add contacts. History records the contact,
actor and time. A failed audit rolls the addition back. Adding a contact sends
no email and does not change historical email recipients or original answers.
Bryan subsequently approved editing additional contacts. Use **Edit** beside a
contact to correct their name, email or phone; saving blanks clears optional
details. Each edit records before/after values, actor and time. Concurrent stale
edits fail with the entered values retained, and failed audit writes roll the
change back. The original submitted contact stays preserved separately.
Deleting, archiving, primary selection and sharing across inquiries remain outside
this slice.

Contactless inquiries display missing contact information and do not generate
overdue reminders until a usable submitted or additional email/phone exists.
The original reply deadline is retained when contacts are added; there is no
automatic new two-day grace period. Confirm a different timing policy before
changing this behavior. An already queued/sent email keeps its saved summary.

## Verification and deployment

Run `pnpm db:migrate` against each target database, then deploy Portal and
coordinate Ced's public-form update. This migration adds contact storage,
nullable corporate contact columns, programme snapshots and duration; individual
workshop registration contacts remain required. Old rows keep duration/programme
array null and display their original single programme and “Not recorded” duration.

Manual checks: submit the example, verify multiple programmes/duration and no
customer email job; add a contact and inspect history; submit with only an email
and verify a generic greeting; replay old and new payloads with their original
keys; verify invalid contact input and confirm ordinary registration still works.
Database tests require explicit `CRM_INTEGRATION_DATABASE_URL` opt-in.

Contact-edit checks: edit name/email/phone, refresh to check persistence, clear
an optional field, cancel without saving, and check the before/after values in
history. Open a contact in two tabs and save a change in each; the second stale
save should fail. A new edit uses the latest details after closing/reopening.
Editing requires no migration beyond the slice 2 migration already supplied.

## Local verification — December 9

Browser acceptance passed as Admin on Pagination Test Company 001: adding a
contact, editing name/email, clearing phone, persistence after reload, canceling
without saving, required-name and invalid-phone validation, before/after audit
history with actor/time, and concurrent stale-edit rejection with input retained.
Closing and reopening after a conflict loads the latest saved values. The test
contact remains labeled Browser QA Contact Winner. No emails were created.

Typecheck and 488 unit tests passed. The 88 database integration tests could not
run in this session because sandbox networking rejects local Postgres connections
(EPERM at 127.0.0.1:55432); they remain unverified. Public form integration and
Staff-role browser acceptance remain outstanding.

### PR preparation verification — December 9

Local database connectivity was restored later in the session. Migrations applied
successfully. After correcting the v2 request fixture to omit a normalized null
date and updating lifecycle/history expectations for independent milestones,
93 of 94 isolated PostgreSQL tests pass. The remaining failure is the previously
documented registration HTTP test expecting seven Turnstile verification calls
while the existing hard-coded bypass makes zero; bot verification was not changed.
Typecheck, 494 unit tests and production build pass. PR screenshots use synthetic
local records; temporary inquiries/media/accounts were removed and the prior
payment selection was restored and verified. No real emails were sent.
