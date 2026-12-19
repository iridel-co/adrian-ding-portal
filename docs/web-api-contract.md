# Portal and web API contract

Based on Portal main at `775a13f`, reviewed October 21, 2026. This contract covers
the existing public website's interactions with the Portal. Implementation and
deployment are separate: an endpoint in source may still be disabled in its environment.

The Portal owns published content, registration eligibility, seat allocation,
payment references, saved inquiries and email jobs. The web repo owns page
rendering, date and money formatting, form state, bot widgets and confirmation
screens. Web calls the Portal over HTTP; it does not import its database schema
or call its authenticated staff functions.

The machine-readable contract is `GET /api/public/openapi.json`. It describes
all content GETs and both intake POSTs. The [public API guide](public-api.md)
documents content visibility, caching and CORS. This guide adds the website's
field mappings, business rules and error behavior that JSON Schema cannot express.

## Connection and access

Use the deployed Portal origin as the base URL, without a trailing slash.
No public request requires a Portal login, customer account, secret API key or
session cookie. Browser fetches should use `credentials: "omit"`.

| Request | Access and headers |
| --- | --- |
| Content GET | Public. No custom request headers needed. Optional `If-None-Match` for conditional requests. |
| Intake POST | `Content-Type: application/json`, `Idempotency-Key: <UUID v4>`, approved `Origin`, fresh `turnstileToken` in the body. |
| Intake OPTIONS | Preflight for POST, allowing `Content-Type` and `Idempotency-Key`. Returns 204. |

Content GET browser access uses `PUBLIC_SITE_ORIGIN`. Intake uses the separate
`SITE_ORIGINS` setting. Both contain comma-separated exact origins, including
scheme and port, without paths or trailing slashes. Configure the actual web
development, staging and production origins.

With an empty `PUBLIC_SITE_ORIGIN`, content responses allow `*`. Intake requires
a nonempty allowlist and rejects missing or unapproved Origin with 403. Browsers
supply Origin automatically; a server proxy must explicitly supply the approved
website origin. CORS alone does not authenticate a caller. Keep Turnstile, R2,
database and email-provider secrets in the Portal environment.

## Content endpoints

Successful GETs return their object or array directly, without a `data` wrapper.
Lists are unpaginated. Empty lists return 200 with `[]`; missing or unpublished
slug resources return 404. The OpenAPI schemas define every response field.

| Endpoint | Query parameters | Response and website use |
| --- | --- | --- |
| `GET /api/public/profile` | Optional `statsPage=home\|about\|corporate\|inquiry` | Profile object. Hero, biography, contacts, social links, stats, timeline, credentials and corporate primer. |
| `GET /api/public/workshops` | Optional `tag=<name>`, `upcoming=true\|false` | Workshop list with `slug`, `title`, `summary`, `heroImage`, `tags`, `defaultPrice`, `nextSession`. Home cards and workshop listing. |
| `GET /api/public/workshops/:slug` | Required path slug | Workshop detail with copy, outcomes, curriculum, inclusions, primer, defaults and `sessions`. Detail and registration selection. |
| `GET /api/public/programs` | None | Corporate program array with `id`, `slug`, `title`, `summary`, `overview`, `image`, `imageFocus`, `usefulFor`. `overview` is the course overview for the open card, or `""` when the program has none. `usefulFor` holds the training outline items; show them under the label "Training outline". Program cards and form choices. |
| `GET /api/public/programs/:slug` | Required path slug | One program in the same shape. Resolves `?program=<slug>` links. |
| `GET /api/public/clients` | Optional `industry=<UUID>`, `featured=true\|false` | Client array with `id`, `name`, `logo`, `industry`, `isFeatured`. Logo walls. |
| `GET /api/public/industries` | None | `{ id, name }[]` for client filter tabs, in display order. Staff manage clients in Content → Client logos and the groups in Content → Logo groups. |
| `GET /api/public/testimonials` | Optional `featured=true\|false`, `workshop=<slug>` | Testimonials with quote, person, photo, role, company and optional workshop link. |
| `GET /api/public/faqs` | Optional `group=workshop\|about` | `{ id, group, question, answer }[]`. Workshop/about FAQs. |
| `GET /api/public/openapi.json` | None | OpenAPI document for this API. |

Boolean filters accept only the literal strings `true` and `false`. Omitted or
false `featured` means all items, rather than only unfeatured items. The same
applies to `upcoming`. Tag matching ignores case. Unknown query fields are ignored.

Only published content is returned, except the singleton profile, which has no
publish status. Before it is saved, its text is empty, lists are empty and images
are null. Archived media becomes null; archived taxonomy references are removed
or become null. Clients, programs and testimonials use CMS order. FAQs use group
then CMS order. Workshops with a next open session sort first by session date;
the rest sort by title.

### Shared values and scheduled sessions

```ts
type Media = {
  url: string; // absolute public media URL
  alt: string;
  width: number | null;
  height: number | null;
};
type Price = { centavos: number; currency: "PHP"; note: string };
type EarlyBird = {
  price: Price;
  startsOn: string; // YYYY-MM-DD, Manila, inclusive
  endsOn: string; // YYYY-MM-DD, Manila, inclusive
  isActive: boolean; // in effect at response time
};
type GroupDiscount = {
  id: "small_group" | "big_group";
  minApplicants: number;
  maxApplicants: number | null; // null = no upper limit
  percent: number;
};
type Session = {
  id: string;
  date: string; // YYYY-MM-DD
  endDate: string; // inclusive last day
  startTime: string; // HH:MM, daily start
  endTime: string; // HH:MM, daily end
  timezone: "Asia/Manila";
  venueName: string;
  city: string;
  venueMapUrl: string | null;
  registrationCutoffAt: string | null; // ISO instant
  price: Price; // regular rate
  earlyBird: EarlyBird | null;
  groupDiscounts: GroupDiscount[];
  capacity: number;
  status: "open" | "closed";
  isRegistrationOpen: boolean;
};
```

`650000` centavos is PHP 6,500.00. Format it on web; do not parse a display-price
string into a submitted amount. Use session price and venue for the selected run.
Show the regular `price` and `earlyBird.price` together. Emphasize the early bird
rate while `isActive` is true, and strike it through after `endsOn`. A group total
is the rate in effect times the applicants, minus the tier `percent`, rounded half
up to the centavo. The server charges the rate in effect when it accepts the form.
Workshop defaults are not a scheduled run or a promise that registration is available.
Nullable media needs a layout fallback; media URLs are not paths in web's `public/`.
Configure the public media host for the website's image loader and OG image fetching.

A workshop is reusable content identified by slug. A scheduled workshop is one
run identified by `sessions[].id`. Repeated runs of the same workshop have
separate registrations. Send that UUID as `workshopSessionId`.

Workshop detail includes open and closed sessions that have not ended, sorted by
start. `nextSession` is the earliest such session with status open; it can still
have `isRegistrationOpen: false`. `upcoming=true` tests for that next open session,
not current registration eligibility. For registration, choose an intended run
with `isRegistrationOpen: true`. Intake independently rejects started sessions,
expired cutoffs and full runs. An explicit cutoff later than start can leave the
catalogue flag true after start; POST is authoritative.

`capacity` is configured capacity. The API does not return remaining seats,
live availability, a past-session archive or a standalone session lookup. Never
show the demo `seatsLeft` value or calculate availability from capacity alone.
For a calendar of every run, load workshop details; the list carries only each
workshop's next open session.

## Shared submission rules

Both POSTs accept strict JSON objects. Unknown fields cause `400 invalid_submission`.
Bodies are limited to 64 KiB of actual bytes with a five-second body-read timeout.
The limits below apply after trimming, except bot and honeypot fields.
Omit optional text/date fields or send `""`; do not send null as input.

| Field | Rules for both forms |
| --- | --- |
| `fullName` | Required, 2–200 characters. |
| `email` | Required valid email, at most 254 characters; trimmed and lowercased. |
| `phone` | Required, at most 40 characters and 7–15 digits; optional leading `+`, digits, spaces, parentheses, periods and hyphens. |
| `consent` | Required literal `true`. |
| `website` | Empty honeypot, send `""`; optional, defaults to empty; maximum 200 characters. Nonempty values are rejected. |
| `turnstileToken` | Required fresh token, 1–2048 characters. |

The widget action must be `workshop-registration` for registrations or
`corporate-inquiry` for inquiries. The Portal checks the action and approved
website hostname. Every attempt needs a fresh token, including an idempotent replay.

Create a UUID v4 using `crypto.randomUUID()` once per intended submission. Retain
the key and submitted answers until the result is known. Repeated clicks, network
failures, interrupted responses and temporary failures retry the same answers/key
with a fresh bot token. Prevent overlapping submissions in the UI.

An accepted key reused with different normalized answers returns
`409 idempotency_key_mismatch`. Keys are shared across both intake types. Never
silently rotate a key to bypass a conflict. If the user deliberately changes an
already accepted submission, a new key represents a new request, not an update.
Bot tokens and honeypot fields are excluded from the saved answer hash.

HTTP 202 means the save and email jobs committed. It does not establish delivery
or payment. Validate the response before navigating to a confirmation page.
Keep submitted values available when the request fails. Do not put contact
details, bot tokens or retry keys in URLs or analytics.

## Workshop registration

`POST /api/registrations`

```json
{
  "workshopSessionId": "12345678-abcd-4000-8000-123456789abc",
  "fullName": "Maria Santos",
  "email": "maria@example.invalid",
  "phone": "+63 917 123 4567",
  "occupation": "HR Manager",
  "salaryRange": "Prefer not to say",
  "city": "Cebu City",
  "consent": true,
  "website": "",
  "turnstileToken": "fresh-widget-token"
}
```

`workshopSessionId` must be a session UUID. Occupation is required, 2–200
characters. Salary range is required text, 1–100 characters, not a backend enum;
the existing web choices fit. City is optional, at most 200 characters.
Do not submit `slug`, local handoff `kind`, price, quantity, reference, payment
state, consent timestamp or proof files. The server selects price and creates
the reference. One new registration reserves one seat.

New registration or replay of its original accepted key returns HTTP 202:

```json
{ "accepted": true, "reference": "AD-PSW-0001", "isPaid": false }
```

Show the reference and initial Unpaid state. Original-key replays return this
initial result even after staff mark Paid, cancel the registration or close the
run. A replay does not create another seat or undo cancellation. It is not a
live payment-status read.

A fresh key with the same normalized email for an active registration in an
eligible run returns only:

```json
{ "accepted": true }
```

Show generic acceptance without inventing a reference or disclosing existing
details. This creates no extra seat or email and does not overwrite the first
registration. Its key replays remain generic. Duplicate checks precede capacity
checks, but a fresh duplicate attempt still requires an eligible run.

Active Paid and Unpaid registrations reserve seats until staff cancel. There is
no automatic 48-hour expiry or waitlist. New full-run requests return `sold_out`
without saving a registration. Payment instructions and QR are sent through the
Portal's email job. Payment proof goes to the monitored reply inbox; staff
confirm actual funds in the Portal, which queues the payment acknowledgment.
The public API exposes no payment account, proof upload, reference recovery,
customer lookup or current payment-status endpoint.

## Corporate inquiry

`POST /api/corporate-inquiries`

```json
{
  "fullName": "Maria Santos",
  "email": "maria@example.invalid",
  "phone": "+63 917 123 4567",
  "company": "Example Company",
  "role": "HR Manager",
  "program": "Leadership Training & Development",
  "attendees": "16 – 30",
  "targetDateFrom": "2027-01-12",
  "targetDateTo": "2027-01-14",
  "venue": "Our Cebu office",
  "context": "Training for new managers",
  "alsoInterested": ["Communication"],
  "consent": true,
  "website": "",
  "turnstileToken": "fresh-widget-token"
}
```

| Additional field | Rules |
| --- | --- |
| `company`, `role` | Required, each 2–200 characters. |
| `program` | Required text, 1–200 characters. Submit the selected program title. |
| `attendees` | Required text, 1–100 characters. Existing web bands fit. |
| `targetDateFrom` | Valid `YYYY-MM-DD` for picked dates. |
| `targetDateTo` | Optional valid date; requires a start and cannot precede it. |
| `targetDateText` | Rough date description, at most 200 characters, instead of picked dates. |
| `venue` | Required, 2–300 characters. |
| `context` | Optional, at most 5000 characters. |
| `alsoInterested` | Optional array, at most 20 strings of 1–200 characters each; defaults to `[]`. |

Use either a picked start with an optional end, or a nonblank rough description
such as `"Q1 2027, flexible"`. Clear the other mode's fields. Do not send the
demo form's combined `targetDate` field. Program choices are free text to the
backend; `?program=` uses the program slug to resolve the selected title. Unknown
or unpublished slugs should leave the form unselected rather than block an inquiry.

Successful new inquiries and same-key retries return HTTP 202:

```json
{ "accepted": true }
```

Show inquiry receipt only after acceptance. The Portal saves requester and team
email jobs. A fresh key creates a fresh inquiry even for the same email. This
endpoint does not return an inquiry ID, SLA deadline or tracking token, and
the confirmation page does not establish a current CRM status.

## Errors and website behavior

Content errors have `{ "error": { "code": "not_found", "message": "..." } }`.
Intake errors have `{ "error": "sold_out" }`. Intake does not return field paths
or validation messages. Keep these two shapes distinct when handling responses.

| HTTP | Intake codes | Website behavior |
| --- | --- | --- |
| 400 | `invalid_json`, `invalid_submission`, `invalid_idempotency_key`, `headers_not_allowed` | Keep answers; use matching client validation and show a safe form-level error. |
| 400 | `verification_failed` | Refresh the bot token before another attempt. |
| 400 | `submission_rejected` | Show a generic rejection. |
| 403 | `origin_not_allowed` | Show unavailable; integration owner must correct origin configuration. Browser CORS may hide the JSON. |
| 408 | `request_timeout` | Retry the same answers/key with a fresh token. |
| 409 | `sold_out` | Registration only. Show full; no new seat saved. |
| 409 | `session_unavailable` | Registration only. Refresh catalogue and run selection; no new registration accepted. |
| 409 | `idempotency_key_mismatch` | Do not silently replace the key; explain that the submitted answers conflict with that accepted attempt. |
| 413 | `body_too_large` | Reduce input and retain the form. |
| 415 | `unsupported_content_type` | Integration error; send JSON. |
| 503 | `intake_unavailable`, `verification_unavailable` | Retain attempt and permit a safe retry; intake may be disabled or misconfigured. |
| 503 | `email_unavailable` | Registration only. Required email settings/snapshot are invalid; acceptance was not returned. |

Intake handlers also define `405 method_not_allowed`; the public route files
register only POST and OPTIONS, so do not depend on a JSON 405 for other verbs.
Hosting, throttling and network failures can return non-JSON responses. Check
status, handle parse failure and show a retry state instead of confirmation.

## Caching and publication

Content 200/304 responses use
`public, max-age=60, s-maxage=300, stale-while-revalidate=86400`.
Content 404 responses use `public, max-age=0, s-maxage=60`. Other content errors
and all intake responses use `no-store`. Successful content reads provide ETag;
a matching `If-None-Match` returns 304 without a body. Reuse the saved payload
on 304 instead of parsing JSON. Browsers can read the exposed ETag header.

There is no Portal-to-web publish webhook, cache purge or revalidation callback.
Use periodic revalidation for web pages, metadata and derived OG images rather
than assuming a CMS edit rebuilds the website. The 300-second shared-cache
freshness period is not a five-minute maximum: stale-while-revalidate and the
website's own caches can extend visibility delays. Agree on a publication SLA
before adding any webhook. POST always checks current registration conditions.

## Work needed in web

| Current web source or behavior | Integration change |
| --- | --- |
| `src/lib/workshops.ts` | Replace demo catalog reads. Keep workshop content separate from selected run data. Derive tag options from returned tags. |
| Profile, timeline, certifications, companies, testimonials and FAQs | Map the matching API fields to existing components. Keep empty/null states explicit. |
| `src/lib/specializations.ts` | Use published programs for corporate cards and form choices; resolve prefill by slug. Any other editorial sections remain web-owned. |
| Workshop `registration-form.tsx` | Accept session UUID; POST all form answers with retry key and bot token before navigating. The existing local handoff drops occupation, salary and consent. |
| Corporate `inquiry-form.tsx` | Submit structured date fields, bot token and retry key. Replace the local-only redirect with accepted-response handling. |
| Registered page and `_lib/handoff.ts` | Retain the issued reference when present; support generic acceptance and missing local handoff without claiming a new registration. |
| Registered payment copy | Remove 48-hour expiry, waitlist, fabricated seat counts and name-based payment reference. The API supplies no payment QR/account for this page; direct users to emailed instructions unless separately approved website content is provided. |
| Workshop primer and corporate primer | Remove the blurb text. `primerBlurb` and `corporatePrimer.blurb` are deprecated and always `""`. Keep the primer video. |
| Gallery pages and unrelated editorial sections | Remain web-owned; no gallery endpoint or CMS record is defined by this contract. |

Before release, verify on the integrated website: both accepted registration
shapes, same-key retry, sold-out/unavailable run, reused-key conflict, both
corporate date modes, validation and bot failures, disabled intake, non-JSON
failures and email failure after a committed save. Confirm real origins, bot
widgets, media URLs, sender/reply routing and publication timing in staging.
Source review and local tests do not establish that these deployment settings
are ready.
