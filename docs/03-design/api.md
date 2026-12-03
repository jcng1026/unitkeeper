# API Design — UnitKeeper

| Field | Value |
|---|---|
| Document | API Specification (SDLC Phase 3 — Design) |
| Version | 1.0 — Approved 2026-11-21 (milestone M3) |
| Date | 2026-11-20 |
| Machine-readable sample | [openapi.yaml](openapi.yaml) (core endpoints, OpenAPI 3.1) |
| Related | [Architecture](architecture.md) · [Database](database.md) · [Security Design](security-design.md) |

> **What a full-stack developer does here:** the API is the **contract** between the frontend and the
> backend. Designing it before coding means the React screens and the Fastify routes can be built
> against the same agreed shapes — and the permission rules from the SRS get attached to every single
> endpoint, in writing, before anyone can forget one. (Full phase guide: Project Plan §7.1.)

In Phase 4 the full OpenAPI document is **generated** from the Zod schemas in `packages/shared`
(ADR-003), so it can never fall out of date with the code. `openapi.yaml` here hand-writes the core
endpoints to fix the conventions and teach the format.

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Base URL | `https://unitkeeper.<tailnet>.ts.net/api/v1` |
| Format | JSON (`application/json`), UTF-8. Uploads use `multipart/form-data`. |
| Naming | Plural nouns for collections (`/units`), kebab-case paths, camelCase JSON fields |
| IDs | UUIDv7 strings |
| Money | Integer **sen**: `{"amountSen": 180000}` = RM 1,800.00 |
| Dates | Calendar dates `YYYY-MM-DD`; moments ISO-8601 with offset (`2027-03-20T14:00:00+08:00`). Display format (`DD/MM/YYYY`) is the client's job. |
| Auth | Session cookie `uk_session` (HttpOnly, Secure, SameSite=Lax). Writes also need header `X-CSRF-Token`. |
| Pagination | Cursor based: `?limit=50&cursor=<opaque>` → `{ "items": [...], "nextCursor": "…" \| null }`. Max limit 100. |
| Filtering / sorting | Query params, e.g. `/units?propertyId=…&status=vacant&sort=unitNumber` |
| Partial update | `PATCH` with only changed fields |
| Idempotent creates | Optional `Idempotency-Key` header on `POST /payments` and uploads — a phone retrying on a bad connection never creates two payments |
| Language | Server returns **message keys**, not sentences; the client translates. Emails use the user's stored language. |
| Versioning | `/api/v1`; breaking changes → `/api/v2` |

### 1.1 Error format

```json
{
  "error": {
    "code": "TENANCY_OVERLAP",
    "message": "errors.tenancy.overlap",
    "details": { "conflictingTenancyId": "0193…", "from": "2027-01-15", "to": "2028-01-14" }
  }
}
```

| HTTP | When | Example codes |
|---|---|---|
| 400 | Request fails Zod validation | `VALIDATION_FAILED` (with per-field `details`) |
| 401 | Not logged in / session expired | `UNAUTHENTICATED`, `SESSION_EXPIRED` |
| 403 | Logged in but CSRF missing, 2FA not enrolled, account locked | `CSRF_INVALID`, `TOTP_REQUIRED`, `ACCOUNT_LOCKED` |
| 404 | Not found **or not allowed** (never reveal existence — FR-ACL-004) | `NOT_FOUND` |
| 409 | Business rule conflict | `TENANCY_OVERLAP`, `UNIT_UNAVAILABLE`, `TENANCY_CLOSED`, `ALREADY_RENEWED`, `TENANCY_RENEWED`, `MONTHS_PAID`, `AMENDMENT_EXISTS`, `LAST_ADMIN`, `USER_NOT_ACTIVE`, `PROPERTY_EXISTS`, `UNIT_NUMBER_TAKEN`, `STATUS_NOT_ALLOWED`, `POSSIBLE_DUPLICATE` |
| 413 | File too large | `FILE_TOO_LARGE` |
| 415 | File type not allowed (magic bytes) | `FILE_TYPE_REJECTED` |
| 422 | Valid but needs confirmation | `PAYMENT_EXCEEDS_REMAINING` (resend with `"confirm": true`) |
| 429 | Rate limited | `RATE_LIMITED` (with `retryAfterSeconds`) |

Warnings that should not block (an overlapping viewing, a duplicate renter) are a 422 (or, for renters, 409) with the
warnings in `details`; the same request sent again with `confirm: true` (renters: `force`) is saved.

## 2. Endpoint catalogue

Roles: **A** = Admin · **G** = Agent, limited to available units and their own viewings (FR-ACL-002, CR-006) ·
**Any** = any logged-in user · **Public** = no session (token-protected).

### 2.1 Auth and profile

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| POST | `/auth/invitations/{token}/accept` | Public | Set password → returns TOTP enrolment QR | FR-AUTH-002/003 |
| POST | `/auth/totp/enrol` | Public (enrolment session) | Confirm first TOTP code → returns 10 recovery codes | FR-AUTH-004 |
| POST | `/auth/login` | Public | Email + password → `totpRequired`, session (trusted device), or `enrolmentRequired` with a new QR code after an Admin reset the user's 2FA (finish with `/auth/totp/enrol`) | FR-AUTH-004/005/007/013 |
| POST | `/auth/login/totp` | Public (pending login) | TOTP or recovery code, `trustDevice` flag → session | FR-AUTH-004/007 |
| POST | `/auth/logout` | Any | End current session | — |
| POST | `/auth/password-reset` | Public | Request reset email (always 202, never reveals if email exists) | FR-AUTH-008 |
| GET | `/auth/password-reset/{token}` | Public | Check a reset link before showing the form: 200, 404 `RESET_INVALID` (used or unknown, same answer) or 410 `RESET_EXPIRED` | FR-AUTH-008 |
| POST | `/auth/password-reset/{token}` | Public | Set new password | FR-AUTH-008 |
| GET | `/me` | Any | Profile, role, language, permissions summary | FR-AUTH-015 |
| PATCH | `/me` | Any | Own profile. Now: `{language}` (`en` / `zh-CN`), audited as `user.language_changed`; unknown fields are refused (400), so no one can set their own role. Later: display name, phone, WhatsApp opt-in/number | FR-AUTH-014/015, FR-NOT-011 |

### 2.2 Users and sessions (Admin)

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| GET | `/users` | A | List users: role, status, 2FA set up, active sessions, last seen | FR-AUTH-009 |
| POST | `/users/invitations` | A | Invite email + role | FR-AUTH-001 |
| PATCH | `/users/{id}` | A | Change role (last-admin guard) | FR-AUTH-012 |
| POST | `/users/{id}/deactivate` | A | Deactivate; ends sessions and trusted devices; cancels a pending invitation; cancels the Agent's viewing requests and flags their viewings (that part arrives with viewings, Sprint 5) | FR-AUTH-010/011 |
| POST | `/users/{id}/reactivate` | A | Reactivate: back to active, or to invited if they never finished their invitation | — |
| POST | `/users/{id}/reset-totp` | A | Force 2FA re-enrolment: secret and recovery codes stop working, signed out everywhere | FR-AUTH-013 |
| GET | `/users/{id}/sessions` | A | Active sessions | FR-AUTH-009 |
| DELETE | `/sessions/{id}` | A | Revoke a session | FR-AUTH-009 |

### 2.3 Properties and units

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| GET | `/properties` | A, G (only properties with available units; `unitCount` counts those) | List | FR-PROP-001 |
| POST / PATCH | `/properties`, `/properties/{id}` | A | Create / edit | FR-PROP-001 |
| DELETE | `/properties/{id}` | A | Soft delete → 204. 409 `PROPERTY_HAS_UNITS` | FR-ACL-007 |
| GET | `/units` | A, G (available units only) | List with filters `propertyId`, `status`, `minBedrooms`, `minBathrooms`, `minRentSen`, `maxRentSen` (a unit without that value doesn't match its filter). For Admins each unit also has `occupant` (`{ tenancyId, renterName, moveOutDate }` of the tenancy lived in today, or `null`) and `nextDue` (`{ dueDate, amountSen }` of the next month due today or later, not paid before UnitKeeper or cancelled, or `null`); Agents' rows have neither key (CR-006, CR-009) | FR-PROP-009 |
| POST | `/units` | A | Create | FR-PROP-002 |
| GET | `/units/{id}` | A, G (available units, or read-only for one of their own requests or approved viewings until it ends, FR-VIEW-017) | Unit page bundle: details, status, current tenancy summary, agreement link, photo sets, this month's rent, upcoming viewings (Agents: details, asking rent, status, unit photos only; `statusOptions` empty) | FR-PROP-008, FR-ACL-002 |
| PATCH | `/units/{id}` | A | Edit details | FR-PROP-002 |
| DELETE | `/units/{id}` | A | Soft delete → 204. 409 `UNIT_HAS_TENANCIES` | FR-ACL-007 |
| POST | `/units/{id}/status` | A | Manual status change `{ status, reason? }` (reason ≤ 200). Only the moves in use-cases §3.1; the unit's `statusOptions` lists them. Otherwise 409 `STATUS_NOT_ALLOWED` with `{ from, to }` | FR-PROP-005 |
| GET | `/units/{id}/status-history` | A | Status history, newest first: from, to, reason, when, who (`null` = automatic) | FR-PROP-005 |

### 2.4 Renters

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| GET | `/renters?q=` | A | List by name, ID masked (`idMasked`, never the number); `q` matches part of the name, part of the phone (digits, `+60` = `0`) or the ID's last 4 | FR-RNT-004, FR-SRCH-001 |
| POST | `/renters` | A | Create. `idNumber` may be empty or left out: no ID (`idType` and `idMasked` come back `null`, CR-007). The same phone or ID as an existing renter → 409 `POSSIBLE_DUPLICATE` with `{ matches: [{ id, fullName, idType, idMasked, phone, matchedOn }] }` (what a renter list shows, so a form can pick the match); resend with `allowDuplicate: true` to save anyway (audited) | FR-RNT-001–003 |
| GET | `/renters/{id}` | A | Detail — ID still masked; tenancy history joins with US-12 | FR-RNT-005 |
| POST | `/renters/{id}/reveal-id` | A | `{ idNumber }` formatted (`900101-14-5678`); every call writes `renter.id_revealed` | FR-RNT-004, FR-ACL-006 |
| PATCH | `/renters/{id}` | A | Edit; an empty `idNumber` keeps the current one, or still none (changing `idType` of a recorded ID needs the new number). Duplicate check as for create, but only for the phone or ID if that changed (a duplicate already saved anyway is not re-raised). The audit entry never holds a full ID number | FR-RNT-001 |
| DELETE | `/renters/{id}` | A | Soft delete → 204; audited by id only. 409 `RENTER_HAS_TENANCIES` (past renters: archive / purge) | FR-ACL-007 |
| POST | `/renters/{id}/archive` · `/unarchive` | A | Archive / restore | FR-RET-002 |
| POST | `/renters/{id}/purge` | A | Body `{ "confirmName": "…" }` | FR-RET-003 |

### 2.5 Tenancies, rent, payments, deposits

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| GET | `/tenancies?unitId=` · `?renterId=` | A | A unit's or a renter's tenancies, newest first, with derived `status` and the renter's ID masked (one filter required) | FR-TEN-004, FR-RNT-005 |
| POST | `/tenancies` | A | Create `{ unitId, renterId, startDate, durationMonths, monthlyRentSen, occupantsNote?, notes?, paidUpTo? }` → generates the rent periods; a tenancy that has already started makes the unit Occupied at once. Existing tenants (start before today) must send `paidUpTo`: the last month already paid (`"2026-11"`) or `null` for nothing; those months are created paid, `isMigrated`, with no payments. Otherwise 400 on `paidUpTo` (`required`, `not_allowed` for a future start, `outside` the tenancy's months). 409 `TENANCY_OVERLAP` (also enforced by the database), `UNIT_UNAVAILABLE`. The form previews the end date and due dates with the shared rules, so there is no separate preview endpoint | FR-TEN-001–005, FR-RENT-001/002, FR-PROP-004 |
| GET | `/tenancies/{id}` | A | Detail: status, rent periods, each with `status` (`upcoming` \| `due` \| `partial` \| `overdue` \| `paid` \| `cancelled`), `paidSen`, `remainingSen`, `daysOverdue` (US-21) and its `payments` (voided ones included, marked; US-20); rent changes, deposit entries (US-15). Photo sets and agreements have their own endpoints | FR-TEN-004, FR-RENT-005/007, FR-ACL-006 |
| PATCH | `/tenancies/{id}` | A | Edit notes/occupants (dates locked once payments exist) | FR-TEN-001 |
| DELETE | `/tenancies/{id}` | A | Soft delete (a tenancy entered by mistake) → 204, with its rent months and deposits. If it was lived in today, the unit becomes Vacant unless another tenancy is. 409 `TENANCY_HAS_RENEWAL` (delete the renewal first); payments block it: 409 `TENANCY_HAS_PAYMENTS` (US-20) | FR-ACL-007 |
| POST | `/tenancies/{id}/close` | A | `{ moveOutDate }` (the day the renter leaves) → cancels months due after it; the unit becomes Vacant (or Occupied by a renewal) from that day: at once, or by the nightly job. 409 `TENANCY_CLOSED`, `TENANCY_RENEWED` (ending a renewed one early), `TENANCY_OVERLAP` | FR-TEN-006 |
| POST | `/tenancies/{id}/renew` | A | `{ durationMonths, monthlyRentSen, paidUpTo? }` → new tenancy from the day after the end, `renewedFromId` set. 409 `TENANCY_CLOSED`, `ALREADY_RENEWED` | FR-TEN-008 |
| POST | `/tenancies/{id}/amendments` | A | `{ effectivePeriodNo, monthlyRentSen, reason? }` → every open month recalculated from all amendments. 409 `TENANCY_CLOSED`, `MONTHS_PAID` (paid before UnitKeeper, or with payments recorded), `AMENDMENT_EXISTS` | FR-TEN-009 |
| GET | `/rent-periods?status=overdue&dueFrom=&dueTo=` | A | Cross-unit rent lists for dashboard | FR-RENT-005/007 |
| POST | `/rent-periods/{id}/payments` | A (`payment:manage`) | `{ amountSen, paidOn, method, methodNote?, reference?, confirmOverpayment? }` → 201 `{ payment, rentPeriod }` (the month's new state). Optional `Idempotency-Key` header: the same key again returns the first payment. 400 a future `paidOn` (`paidOn: future`) or `other` without a note; 422 `OVERPAYMENT { remainingSen }` unless `confirmOverpayment`; 409 `PERIOD_CANCELLED`, `PERIOD_PAID_BEFORE`, `IDEMPOTENCY_KEY_REUSED`. Audited `payment.recorded` (amounts and dates only) | FR-RENT-003/004 |
| POST | `/payments/{id}/receipt` | A | The receipt photo itself as the body (JPEG or PNG; re-encoded like every photo, no EXIF) → `{ payment }`; replaces an earlier receipt. Served through `/files/{id}`, Admin only | FR-DOC-014 |
| POST | `/payments/{id}/void` | A | `{ reason }` → `{ payment, rentPeriod }`. Never deleted: kept, marked, left out of every total. 409 `ALREADY_VOIDED`. Audited `payment.voided` | FR-RENT-006 |
| POST · PATCH | `/tenancies/{id}/deposits` (201) · `/deposits/{id}` | A | Add or edit one deposit entry `{ type: security\|utility\|booking\|other, amountReceivedSen, receivedOn?, note?, refundedAmountSen?, refundedOn?, refundNote? }` → `{ deposit }`. PATCH replaces the entry (left-out fields are cleared) and audits only what changed; the audit log records whether a note is set, never its text. A refund date or note needs `refundedAmountSen` (0 for nothing refunded), else 400 on that field. Closed tenancies too. Nothing is ever totalled, here or in the tenancy detail (BR-09) | FR-TEN-010 |

### 2.6 Documents and photos

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| POST | `/tenancies/{id}/agreements?source=upload\|scan&pageCount=` | A | The PDF itself is the request body (`Content-Type: application/pdf`, ≤ 20 MB) → 201 `{ agreement }`, the next version (1, 2, …). Checked by content (`%PDF-` in the first 1024 bytes): otherwise 400 `FILE_NOT_PDF`; another content type 415 `UNSUPPORTED_MEDIA_TYPE`; over 20 MB 413 `PAYLOAD_TOO_LARGE`. Audited `agreement.uploaded` | FR-DOC-001/002/009 |
| GET | `/tenancies/{id}/agreements` | A | Version list, newest first: `{ id, version, fileId, source, pageCount, sizeBytes, uploadedBy, createdAt }` | FR-DOC-001, FR-ACL-006 |
| GET | `/files/{id}` | A (all); G (unit photos of units they may see) | Stream file after permission check; agreements audit-logged (`agreement.viewed`), served as a download (`Content-Disposition: attachment`) with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`; agreements never cached. Condition photos (US-18): `image/jpeg`, `Content-Disposition: inline`, same two headers, `Cache-Control: private, max-age=86400` (photos only); `?size=thumb` gives the 320 px thumbnail. Unit photos (US-19): anyone who may see the unit, an Agent only for available units (`unitScope`); agreements and condition photos Admin only. Any refusal is 404, and a non-Admin's attempt is audited `access.denied` | FR-DOC-003, FR-ACL-006 |
| GET | `/tenancies/{id}/photo-sets` | A | `{ moveIn: Photo[], moveOut: Photo[], max: 60 }`, each in the order added; `Photo` = `{ id, fileId, caption, width, height, createdAt }`. Both optional (BR-10) | FR-DOC-011 |
| POST | `/tenancies/{id}/photo-sets/{kind}/photos` | A | One photo per request (`kind` = `move-in`\|`move-out`): the JPEG or PNG itself is the body (≤ 20 MB; HEIC is converted in the browser first, ADR-011) → 201 `{ photo }`. Checked by content, then re-encoded by sharp: upright, ≤ 2048 px, JPEG, every EXIF field (GPS included) removed, 320 px thumbnail. 400 `FILE_NOT_IMAGE`; 409 `PHOTO_LIMIT` at 60 in the set; 413; 415 for another type. Audited `photo.added` | FR-DOC-011/012, NFR-PRIV-003 |
| GET | `/units/{id}/photos` | A, G (available units) | `{ photos: Photo[], max: 60 }` in the order added. An Agent asking for a unit they may not see gets 404, audited | FR-DOC-013, FR-ACL-002 |
| POST | `/units/{id}/photos` | A (`unit:edit`) | One JPEG or PNG per request, the same checks and re-encoding as condition photos (no EXIF/GPS, ≤ 2048 px, thumbnail) → 201 `{ photo }`; 409 `PHOTO_LIMIT` at 60. Audited `photo.added` on the unit. Captions and removal: `PATCH`/`DELETE /photos/{id}` (Admin) | FR-DOC-013 |
| PATCH / DELETE | `/photos/{id}` | A | PATCH `{ caption }` (≤ 100, trimmed; empty or null removes it) → `{ photo }`, audited `photo.updated`. DELETE → 204: the photo leaves its set, its file row is marked purged and its bytes deleted; audited `photo.removed`. (Reordering: later, if needed) | FR-DOC-011 |

### 2.7 Viewings and calendar

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| GET | `/viewings?when=upcoming\|past&unitId=&mine=` | A (all, or own with `mine=true`), G (own: assigned or attending) | `{ viewings }`: `upcoming` (default) = requested and approved ones not yet ended, soonest first; `past` = the rest, newest first (100) | FR-VIEW-011 |
| POST | `/viewings` | A (approved at once), G (available unit → `requested`) | `{ unitId, date, startTime, durationMin, prospect: { name, phone, preferredMoveIn?, budgetSen?, occupants?, notes? }, notes?, assignedUserId?, attendingUserId?, confirm? }` (Malaysia date and time; a new prospect each booking; only an Admin may set assigned/attending) → 201 `{ viewing }`. 422 `VIEWING_WARNINGS { warnings: [ATTENDING_OVERLAP \| UNIT_OVERLAP \| UNIT_NOT_AVAILABLE] }` until sent with `confirm: true`; 409 `SLOT_BUSY` when an Agent picks a time with an approved viewing of the unit; 400 `startTime: past`. An Admin's booking declines the unit's overlapping requests | FR-VIEW-001–004/008/009/012/013 |
| GET | `/viewings/slots?unitId=&date=` | A, G | `{ slots: [{ startsAt, durationMin, state: busy \| pending, mine }] }`: no names or prospects | FR-VIEW-014 |
| POST | `/viewings/{id}/approve` · `/decline` | A | Approve `{ attendingUserId?, confirm? }` (`attendingUserId` required for a handover request: who attends instead, CR-012; 422 `VIEWING_WARNINGS [ATTENDING_OVERLAP]` until sent with `confirm: true`) → `{ viewing, declined }` (overlapping requests declined with reason `overlap`; 409 `SLOT_BUSY`, `NOT_A_REQUEST`, `VIEWING_STARTED`) / decline `{ reason? }` | FR-VIEW-012/013 |
| POST | `/viewings/{id}/cancel` | A (any), G (the assigned Agent) | `{ reason? }` before it starts; 409 `VIEWING_CLOSED`, `VIEWING_STARTED` | FR-VIEW-012 |
| GET | `/viewings/{id}` | A, G (assigned or attending) | `{ viewing, pendingChangeId }`: detail incl. prospect contact, `replacesId`, `unitUnavailable`, `needsReassignment`; the move or handover request waiting for it, if any | FR-ACL-003, FR-VIEW-015 |
| GET | `/viewings/people` | A | `{ people: [{ id, name, role }] }`: active users, for a handover (an Agent gets 404, audited; FR-ACL-002) | FR-VIEW-006 |
| PATCH | `/viewings/{id}` | A, G (assigned) | `{ date?, startTime?, durationMin?, notes?, confirm? }`. Admin: changes it at once (its people told, overlapping requests declined). Agent: a new request with `replacesId` (same prospect and people); the original stays until it is approved, then is `cancelled` with reason `replaced`. 409 `CHANGE_PENDING` (one at a time), `VIEWING_STARTED`, `UNIT_NOT_AVAILABLE` (an Agent, once the unit is no longer available); 422 warnings as when booking | FR-VIEW-001/015 |
| POST | `/viewings/{id}/handover` | A (at once; may also set `assignedUserId`, clearing `needsReassignment`), G (the assigned Agent, as a request) | Admin `{ attendingUserId, assignedUserId?, confirm? }`; Agent `{ note? }` only (the Admin picks who attends on approval, CR-012); 403 `NOT_ASSIGNED` for the attending Agent; 409 `UNIT_NOT_AVAILABLE` for an Agent once the unit is no longer available | FR-VIEW-006/015, FR-AUTH-011 |
| POST | `/viewings/{id}/outcome` | A, G (attending) | `{ status: completed_interested \| completed_not_interested \| no_show \| cancelled \| converted }` once it has started (409 `VIEWING_NOT_STARTED`), correctable; `converted` notifies every Admin | FR-VIEW-005 |
| POST | `/viewings/{id}/duplicate` | A, G (involved) | `{ unitId, confirm? }` → 201: the same prospect and length, starting when the original ends (an Agent's is a request) | FR-VIEW-010 |
| GET | `/calendar?from=&to=&types=rent,renewal,viewing&agentId=&propertyId=` | A (all), G (own viewings and requests; others' as slots) | Malaysia days, at most 62. Admin: `{ rent: [{ type: rent_due \| rent_overdue, date, tenancyId, unitId, amountSen, … }], renewals: [{ date (end date), tenancyId, … }], viewings }`; `agentId` leaves only that Agent's viewings. Agent: `{ viewings, slots: [{ startsAt, durationMin, state: busy \| pending, unitId, unitNumber, propertyName }] }`, no names or prospects in slots | FR-CAL-001–006 |

### 2.8 Search, dashboard, notifications, settings, audit, health

| Method | Path | Who | Purpose | Requirements |
|---|---|---|---|---|
| GET | `/search?q=` | A, G (scoped) | Grouped results: `units` (unit number or property name, case-insensitive, Chinese as typed, max 20); `renters` for Admins only, as in `GET /renters?q=` (Agents' answers have no `renters` key, CR-006); `prospects` (name, or phone digits; max 20, each with its latest `viewingId`): an Admin's all, an Agent's only those of their own viewings | FR-SRCH-001/002 |
| GET | `/home` | A, G | Home (US-33): `{ role, today, … }`. Admin: `rent` and `ended` (`{ total, items }`, at most 10 items, with the renter's name), `units` (count per status), `deliveryProblems`. Agent: `available` (`{ vacant, noticeGiven }`) only, never rent, tenancies or renters (CR-006) | FR-DASH-001/002, FR-TEN-007 |
| GET | `/notifications?unread=true&before=` | Any (own only) | `{ notifications, more }`, newest first, 30 at a time (`before`: the last one's `createdAt`). Each: `{ id, kind, subjectId, forDate, params, link, createdAt, readAt }`; the web app writes the text from `kind` and `params` in the reader's language (`params` never holds renter personal data) | FR-NOT-014, FR-NOT-009 |
| GET | `/notifications/unread-count` | Any (own only) | `{ count }` for the bell's badge | FR-NOT-014 |
| GET | `/notifications/delivery-problems` | A | `{ count }`: reminder emails that gave up after 3 tries (shown on Home) | FR-NOT-012 |
| POST | `/notifications/{id}/read` · `/notifications/read-all` | Any (own only) | Mark one read → `{ notification }` (someone else's: 404), or all → `{ marked }` | FR-NOT-014 |
| GET / PATCH | `/settings` | A | Run time, lead times, retention years | FR-SET-001/002 |
| POST | `/settings/whatsapp/link` | A | Start linking → returns QR (refreshes) | FR-NOT-010 |
| DELETE | `/settings/whatsapp/link` | A | Unlink | FR-NOT-010 |
| GET | `/audit?from=&to=&userId=&action=&entityId=` | A | Audit log (read-only — no write endpoints exist) | FR-AUD-004 |
| GET | `/retention/prompts` | A | Renters past retention period | FR-RET-001 |
| GET | `/health` | A | Last run, last backup, disk, WhatsApp, delivery problems | NFR-OPS-002 |

## 3. Example: record a payment

```http
POST /api/v1/rent-periods/0193a1c2-…/payments
Cookie: uk_session=…
X-CSRF-Token: …
Idempotency-Key: 6f1e…        (phone generates once per form submit)
Content-Type: application/json

{ "amountSen": 180000, "paidOn": "2027-03-16", "method": "duitnow_qr", "reference": "DN8812" }
```

```http
201 Created
{
  "payment": { "id": "0193a1d0-…", "amountSen": 180000, "paidOn": "2027-03-16", "method": "duitnow_qr" },
  "rentPeriod": { "id": "0193a1c2-…", "dueDate": "2027-03-15", "amountSen": 180000,
                  "paidSen": 180000, "status": "paid", "daysOverdue": 0 }
}
```

Server steps: session → CSRF → Zod (`PaymentCreate`) → load period → `can(user, "payment:create", period)`
(Admin only, CR-006) → reject future `paidOn` (MYT) → if `amountSen` > remaining and no `confirm` → 422
→ `BEGIN` → insert payment → insert audit → `COMMIT` → return recomputed status.

## 4. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Approved | 2026-11-21 |
