# Database Design — UnitKeeper

| Field | Value |
|---|---|
| Document | Database Design / ERD (SDLC Phase 3 — Design) |
| Version | 1.0 — Approved 2026-11-21 (milestone M3) |
| Date | 2026-11-20 |
| Reference DDL | [schema.sql](schema.sql) |
| Related | [Architecture](architecture.md) · [SRS §5](../02-requirements/srs.md) |

> **What a full-stack developer does here:** turns the SRS's "things the system must remember" into
> tables, columns, keys and constraints. The rule of thumb: **let the database refuse bad data** — an
> overlapping tenancy, a negative payment or an edit to the audit log should be impossible even if
> the application has a bug. The application validates for friendly error messages; the database
> validates for truth. (Full phase guide: Project Plan §7.1.)

---

## 1. Entity-relationship diagram

```mermaid
erDiagram
    users {
        uuid id PK
        citext email UK
        text display_name
        user_role role "admin | agent"
        user_status status "invited | active | deactivated"
        ui_language language "en | zh-CN"
        text password_hash "Argon2id"
        bytea totp_secret_enc
        bool whatsapp_opt_in
    }
    sessions {
        uuid id PK
        uuid user_id FK
        bytea token_hash UK
        timestamptz last_seen_at
        timestamptz revoked_at
    }
    properties {
        uuid id PK
        text name
        text address
        text state
    }
    units {
        uuid id PK
        uuid property_id FK
        text unit_number "unique per property"
        unit_status status
        int asking_rent_sen
    }
    unit_assignments {
        uuid unit_id PK,FK
        uuid user_id PK,FK
    }
    renters {
        uuid id PK
        text full_name
        id_type id_type
        text id_number "masked in API"
        text id_last4
        text phone
        text anon_code "set at purge"
        timestamptz archived_at
        timestamptz purged_at
    }
    tenancies {
        uuid id PK
        uuid unit_id FK
        uuid renter_id FK
        date start_date
        smallint duration_months
        date end_date "generated"
        smallint anchor_day "generated"
        date paid_up_to "migration"
        uuid renewed_from_id FK
        date move_out_date
    }
    rent_amendments {
        uuid id PK
        uuid tenancy_id FK
        smallint effective_period_no
        int monthly_rent_sen
    }
    rent_periods {
        uuid id PK
        uuid tenancy_id FK
        smallint period_no
        date due_date
        int amount_sen
        bool is_migrated
        timestamptz cancelled_at
    }
    payments {
        uuid id PK
        uuid rent_period_id FK
        int amount_sen
        date paid_on
        payment_method method
        uuid receipt_file_id FK
        timestamptz voided_at
    }
    deposits {
        uuid id PK
        uuid tenancy_id FK
        deposit_type type
        int amount_received_sen
        int refunded_amount_sen
        text note
    }
    files {
        uuid id PK
        file_kind kind
        text storage_path UK
        text mime
        bytea sha256
    }
    agreement_versions {
        uuid id PK
        uuid tenancy_id FK
        smallint version
        uuid file_id FK
        agreement_source source "upload | scan"
    }
    photo_sets {
        uuid id PK
        uuid tenancy_id FK
        photo_set_kind kind "move_in | move_out"
    }
    photos {
        uuid id PK
        uuid photo_set_id FK "or"
        uuid unit_id FK "or"
        uuid file_id FK
        text caption
    }
    prospects {
        uuid id PK
        text name
        text phone
    }
    viewings {
        uuid id PK
        uuid unit_id FK
        uuid prospect_id FK
        timestamptz starts_at
        smallint duration_min
        uuid assigned_user_id FK "red"
        uuid attending_user_id FK "blue"
        viewing_status status
    }
    notifications {
        uuid id PK
        uuid user_id FK
        text kind
        uuid subject_id
        date for_date
        timestamptz read_at
    }
    notification_deliveries {
        uuid id PK
        uuid notification_id FK
        channel channel "email | whatsapp"
        delivery_status status
    }
    audit_entries {
        uuid id PK
        timestamptz at
        uuid user_id FK
        text action
        text entity_type
        uuid entity_id
        jsonb details
    }

    users ||--o{ sessions : has
    users ||--o{ unit_assignments : "assigned via"
    properties ||--|{ units : contains
    units ||--o{ unit_assignments : has
    units ||--o{ tenancies : "let through"
    renters ||--o{ tenancies : signs
    tenancies |o--o| tenancies : "renewed from"
    tenancies ||--o{ rent_amendments : has
    tenancies ||--|{ rent_periods : generates
    rent_periods ||--o{ payments : "paid by"
    tenancies ||--o{ deposits : records
    tenancies ||--o{ agreement_versions : has
    agreement_versions }o--|| files : stores
    tenancies ||--o{ photo_sets : has
    photo_sets ||--o{ photos : contains
    units ||--o{ photos : "unit photos"
    photos }o--|| files : stores
    payments }o--o| files : receipt
    units ||--o{ viewings : "shown in"
    prospects ||--o{ viewings : attends
    users ||--o{ viewings : "assigned / attending"
    users ||--o{ notifications : receives
    notifications ||--o{ notification_deliveries : "sent via"
    users ||--o{ audit_entries : performs
```

Supporting tables not drawn: `invitations`, `password_resets`, `recovery_codes`, `trusted_devices`,
`unit_status_history`, `daily_runs`, `settings`, `backup_runs`.

## 2. Design decisions

| Topic | Decision | Reason |
|---|---|---|
| Keys | UUIDv7 generated by the app | Not enumerable; Postgres 16 has no built-in UUIDv7 generator |
| Money | `int` sen, suffix `_sen` | Exact arithmetic; RM 21,474,836.47 max per value is ample |
| Dates | `date` for calendar dates, `timestamptz` for moments | A due date has no time zone; a login has one |
| Business today | `uk_today()` = today in `Asia/Kuala_Lumpur` | Server runs in UTC; at 07:30 MYT it is still "yesterday" in UTC |
| End date, anchor day | **Generated columns** | Can never disagree with start date + duration |
| Rent status | **View** (`rent_period_status`), not stored | Recomputed from dates and payments — can't drift (ADR-008) |
| Unit status | Stored + `unit_status_history` | Has manual states; history answers "who changed it, when, why" |
| Overlapping tenancies | `EXCLUDE USING gist` constraint | The database itself refuses overlaps (FR-TEN-003), even under concurrent requests |
| Several agents per unit | `unit_assignments` join table, composite PK | A8 confirmed |
| Substitute access | **Derived** from `viewings` (attending ≠ assigned, before the later of the viewing's end and 23:59 that day — CR-003) | No extra table to keep in sync; expires by itself (FR-VIEW-007) |
| Reminder idempotency | `UNIQUE NULLS NOT DISTINCT (kind, subject_id, user_id, for_date)` on `notifications`; `UNIQUE (notification_id, channel)` on deliveries | Retries and restarts can never duplicate (FR-NOT-013) |
| Daily run once | `daily_runs.run_date` primary key | A second run the same day fails on insert |
| Audit immutability | Trigger blocks UPDATE/DELETE/TRUNCATE + app role has no UPDATE/DELETE grant | Two independent locks (FR-AUD-003) |
| Audit vs purge conflict | FR-AUD-003 (never change audit) and FR-AUD-005 (remove personal data at purge) conflict. Resolved by a single `SECURITY DEFINER` redaction function that may change only `details`, and only for the purged renter's entries. Other entities' audit details store `renter_id`, **never** renter personal values, so nothing else needs redaction. | Requirements can conflict; design must resolve it explicitly |
| Soft delete | `deleted_at` on business tables | Mistakes are recoverable; history intact |
| Search | `pg_trgm` GIN indexes on names and unit numbers | Fast "contains" search incl. Chinese characters (FR-SRCH-002) |

## 3. Table catalogue

| Table | Purpose | Key constraints | Requirements |
|---|---|---|---|
| `users` | Admins and agents | email unique; WhatsApp number required if opted in | FR-AUTH-* |
| `invitations`, `password_resets` | Single-use emailed tokens | only SHA-256 hash stored; expiry | FR-AUTH-001/002/008 |
| `recovery_codes` | 10 one-time 2FA recovery codes | Argon2id hashed | FR-AUTH-004 |
| `sessions` | Logged-in sessions | token hash unique; idle timeout from `last_seen_at` | FR-AUTH-006/009 |
| `trusted_devices` | "Trust this device" for 30 days | separate cookie, revocable | FR-AUTH-007 |
| `properties`, `units` | Portfolio | unit number unique per property | FR-PROP-001/002 |
| `unit_status_history` | Status audit trail | — | FR-PROP-005 |
| `unit_assignments` | Agent ↔ unit | composite PK | FR-PROP-006 |
| `renters` | People renting | NRIC 12 digits / passport 5–20; nullable after purge | FR-RNT-*, FR-RET-003 |
| `tenancies` | Agreements over time | generated end date; no overlap per unit | FR-TEN-* |
| `rent_amendments` | Mid-tenancy rent change | one per effective period | FR-TEN-009 |
| `rent_periods` | One row per month | unique (tenancy, period_no) | FR-RENT-001/002 |
| `payments` | Money received | amount > 0; void needs reason | FR-RENT-003–006 |
| `deposits` | Deposit notes | no calculations anywhere | FR-TEN-010 |
| `files` | Metadata for stored files | PDF or JPEG only; ≤ 20 MB | FR-DOC-* |
| `agreement_versions` | Agreement history per tenancy | unique (tenancy, version) | FR-DOC-001 |
| `photo_sets`, `photos` | Condition photos and unit photos | photo belongs to a set **or** a unit | FR-DOC-011/013 |
| `prospects`, `viewings` | Viewing reservations | duration 15–240 in steps of 15 | FR-VIEW-* |
| `notifications`, `notification_deliveries` | In-app + channel deliveries | idempotency keys | FR-NOT-* |
| `daily_runs` | Once-per-day run marker | PK on date | FR-NOT-013 |
| `settings` | Admin-editable business settings | — | FR-SET-* |
| `backup_runs` | Backup outcomes | — | NFR-BAK-002 |
| `audit_entries` | Append-only log | immutable trigger | FR-AUD-* |

## 4. Rent period generation (FR-RENT-001/002, FR-TEN-005, FR-TEN-009)

Done in `packages/shared/rules/dates.ts` (so the UI can preview it) and executed by the API inside the
tenancy-creation transaction:

```
for n in 1..duration_months:
    (y, m)     = month of start_date + (n − 1) months
    due_date   = due_date_for(anchor_day, y, m)          -- clamps 29/30/31 to month end
    amount     = latest rent_amendment with effective_period_no ≤ n, else initial_rent_sen
    is_migrated = paid_up_to IS NOT NULL AND due_date ≤ paid_up_to
    insert rent_period(n, due_date, amount, is_migrated)
```

Worked example — start 31/01/2027, 4 months, RM 1,800:

| period_no | due_date | Note |
|---|---|---|
| 1 | 2027-01-31 | anchor 31 |
| 2 | 2027-02-28 | clamped (February has 28 days) |
| 3 | 2027-03-31 | back to 31 — the anchor never drifts |
| 4 | 2027-04-30 | clamped |

End date = 2027-01-31 + 4 months − 1 day = **2027-05-30**.

## 5. Key queries

### 5.1 What may this user see? (scope filter, ADR-009)

Every unit-related query is joined to this; Admins skip it.

```sql
-- units visible to :user_id as an agent
SELECT ua.unit_id FROM unit_assignments ua
JOIN units u ON u.id = ua.unit_id AND u.deleted_at IS NULL
WHERE ua.user_id = :user_id;
```

Substitute access to a single viewing (read-only):

```sql
SELECT v.* FROM viewings v
WHERE v.id = :viewing_id
  AND v.attending_user_id = :user_id
  AND v.attending_user_id <> v.assigned_user_id
  -- CR-003: until the viewing ends or 23:59 MYT on its day, whichever is later
  AND now() <= GREATEST(
        v.starts_at + make_interval(mins => v.duration_min),
        ((v.starts_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date + time '23:59:59') AT TIME ZONE 'Asia/Kuala_Lumpur');
```

### 5.2 Rent status
Read from the `rent_period_status` view. The API passes the configured lead time (default 7) when it
needs the `due` boundary; the view's hard-coded 7 is only for ad-hoc inspection.

### 5.3 Reminder candidates for today's run (FR-NOT-002/004)

```sql
WITH open_periods AS (
  SELECT s.id, s.due_date, s.amount_sen, s.paid_sen, t.unit_id, t.id AS tenancy_id
  FROM rent_period_status s
  JOIN tenancies t ON t.id = s.tenancy_id AND t.deleted_at IS NULL
  WHERE s.status NOT IN ('paid', 'cancelled')
    AND (    uk_today() = s.due_date - :lead_days    -- D−7
          OR uk_today() = s.due_date                 -- D-day
          OR uk_today() > s.due_date                 -- every day overdue
          -- created late (FR-NOT-003): D−7 already passed, not yet due, never reminded
          OR (    uk_today() > s.due_date - :lead_days
              AND uk_today() < s.due_date
              AND NOT EXISTS (SELECT 1 FROM notifications n
                              WHERE n.subject_id = s.id AND n.kind = 'rent_d7')) )
),
recipients AS (
  SELECT op.id AS period_id, ua.user_id
  FROM open_periods op JOIN unit_assignments ua ON ua.unit_id = op.unit_id
  JOIN users u ON u.id = ua.user_id AND u.status = 'active'
  UNION ALL
  SELECT op.id, u.id                               -- no assigned agent → every admin
  FROM open_periods op JOIN users u ON u.role = 'admin' AND u.status = 'active'
  WHERE NOT EXISTS (SELECT 1 FROM unit_assignments ua WHERE ua.unit_id = op.unit_id)
)
SELECT * FROM recipients;
```

The worker then inserts `notifications` with `ON CONFLICT DO NOTHING`, so re-running is harmless.

### 5.4 Overlap warning for viewings (FR-VIEW-008)

```sql
SELECT id FROM viewings
WHERE status = 'scheduled' AND id <> :id
  AND (attending_user_id = :attending OR unit_id = :unit)
  AND tstzrange(starts_at, starts_at + make_interval(mins => duration_min))
   && tstzrange(:starts_at, :starts_at + make_interval(mins => :duration));
```

## 6. Purge procedure (FR-RET-003, FR-AUD-005)

Runs in **one transaction**; if any step fails nothing changes.

1. Refuse if the renter has a tenancy without `move_out_date`.
2. Collect file IDs: agreements, condition photos and payment receipts of the renter's tenancies.
3. Set `renters` personal columns to NULL, set `anon_code` (4 random hex chars, unique), `purged_at`.
4. Delete `agreement_versions`, `photos`, `photo_sets` rows; null `payments.receipt_file_id`; mark
   `files.purged_at`.
5. Call `redact_audit_for_renter(renter_id, anon_code)`.
6. Insert audit entry `renter.purged` (who, when, anon code — no name).
7. **After commit**, delete the files from disk (a crash here leaves orphan files that a nightly sweep
   removes; the reverse order could lose data that the DB still references).

Tenancy dates, unit, rent periods and payment amounts remain (FR-RET-003).

## 7. Migrations, seed data, volume

- **Migrations:** Drizzle Kit generates SQL migrations from the TypeScript schema; each is committed
  and applied on start-up by the `uk_owner` role. Drizzle cannot express the `EXCLUDE` constraint,
  triggers or the redaction function, so those live in hand-written SQL migrations alongside.
- **Seed data (dev/CI only):** 3 properties, 40 units, 2 agents + 1 admin, 60 renters, tenancies with
  anchor days 1, 15, 29, 30 and 31, a leap-year tenancy, migrated tenancies, overdue and partial periods,
  and viewings in all three scenarios. Fake names and IDs only — real data never leaves the server.
- **Performance test data (NFR-PERF-001):** generator script for 500 units / 5,000 tenancies.
- **Estimated size at 50 units after 10 years:** rows < 100 MB; files ≈ 30 GB (Feasibility §4.3).

## 8. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Approved | 2026-11-21 |
