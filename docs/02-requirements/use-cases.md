# Use Cases and State Models — UnitKeeper

| Field | Value |
|---|---|
| Document | Use Cases, Flows and State Diagrams (SDLC Phase 2 — Requirements) |
| Version | 1.0 — Approved 2026-11-20 (milestone M2) |
| Date | 2026-11-20 |
| Related | [SRS](srs.md) · [User Stories](user-stories.md) · [Traceability](traceability.md) |

> **What a full-stack developer does here:** user stories are slices; use cases show the **whole
> journey** — including what happens when things go wrong (the *alternative flows*). State diagrams
> pin down every status a record can be in and every legal move between them. In Phase 3 each
> state diagram becomes a database column plus a function that refuses illegal moves, and each
> alternative flow becomes a test. (Full phase guide: Project Plan §7.1.)

Diagrams use **Mermaid**, which GitHub renders automatically. In VS Code, install a Mermaid preview
extension to see them locally.

---

## 1. Use-case overview

```mermaid
flowchart LR
    Admin(["👤 Admin"])
    Agent(["👤 Agent"])
    Sub(["👤 Substitute<br/>(Agent or Admin)"])
    Clock(["⏰ Scheduler<br/>09:00 MYT"])

    subgraph UK["UnitKeeper"]
        UC1["UC-01 Manage users & sessions"]
        UC2["UC-02 Manage properties, units & assignments"]
        UC3["UC-03 Create tenancy with agreement"]
        UC4["UC-04 Scan agreement"]
        UC5["UC-05 Record payment"]
        UC6["UC-06 Send daily reminders & digest"]
        UC7["UC-07 Book viewing"]
        UC8["UC-08 Hand over viewing"]
        UC9["UC-09 Attend viewing & record outcome"]
        UC10["UC-10 View calendar & dashboard"]
        UC11["UC-11 Review audit log"]
        UC12["UC-12 Archive / purge renter"]
        UC13["UC-13 Migrate existing tenant"]
    end

    Admin --- UC1 & UC2 & UC11 & UC12 & UC13
    Admin --- UC3 & UC5 & UC7 & UC8 & UC10
    Agent --- UC3 & UC5 & UC7 & UC8 & UC9 & UC10
    Admin --- UC4
    Sub --- UC9
    Clock --- UC6
    UC3 -.->|includes, optional| UC4
```

Admins can do everything an Agent can, on all units. An Agent is limited to assigned units (SRS §3.2).

---

## 2. Key use-case specifications

### UC-03 Create tenancy with agreement

| Item | Detail |
|---|---|
| Actors | Agent (assigned to unit) or Admin; only an Admin attaches the agreement (CR-004) |
| Preconditions | User logged in; unit not `Unavailable`; renter exists or is created in the flow |
| Trigger | User taps "New tenancy" on a unit page |
| Requirements | FR-TEN-001–005, FR-RENT-001–002, FR-DOC-001–009, FR-TEN-010 |

**Main flow**
1. User selects or creates the renter (UC: record renter).
2. User enters start date, duration (months) and monthly rent.
3. System shows the computed end date and the first three due dates for confirmation.
4. An Admin attaches the agreement: uploads a PDF **or** scans it (UC-04). An Agent skips this step.
5. User optionally adds deposit entries and a move-in photo set.
6. User saves. System creates the tenancy, rent periods and agreement version 1, writes audit entries,
   and — if the start date is today or earlier — sets the unit to `Occupied`.

**Alternative flows**
- **3a. Start date in the past** → continue with UC-13 (migration: "paid up to").
- **3b. Dates overlap another tenancy** → system rejects with the conflicting tenancy's dates; return to step 2.
- **4a. Agreement not available yet, or the user is an Agent** → the tenancy is saved without it and shows "Agreement missing" to Admins until one is attached.
- **4b. File is not a real PDF** → rejected; return to step 4.

**Postconditions:** tenancy and rent periods exist; reminders will be selected by UC-06.

### UC-04 Scan agreement (CR-001)

| Item | Detail |
|---|---|
| Actors | Admin (CR-004) |
| Preconditions | Inside UC-03 step 4 or on an existing tenancy; camera permission granted (or image files chosen) |
| Requirements | FR-DOC-004–010, NFR-PERF-003 |

**Main flow**
1. User taps "Scan agreement"; the scanner module loads (first time only, then cached).
2. Camera viewfinder opens; user captures a page.
3. System detects the four corners, flattens the page, and applies the *Document* filter.
4. User accepts the page, or adjusts corners (4a) or retakes (4b).
5. Steps 2–4 repeat for each page.
6. In the review screen the user may reorder, delete, add, or change a page's filter.
7. User taps "Finish"; the device builds one A4 PDF and uploads it as the next agreement version.

**Alternative flows**
- **3a. Corners not detected** → full image is used; user prompted to adjust corners.
- **4a. Adjust corners** → user drags handles; system re-flattens.
- **4b. Retake** → camera reopens; the new capture replaces that page in place.
- **2a. No camera / camera permission denied** → user selects image files instead; continue at step 3.
- **7a. Upload fails (connection lost)** → the PDF stays on the device; user can retry without rescanning.

### UC-05 Record payment

| Item | Detail |
|---|---|
| Actors | Agent (assigned) or Admin |
| Requirements | FR-RENT-003–007, FR-DOC-014 |

**Main flow:** user opens the unit or a reminder → selects the rent period (defaults to the oldest unpaid)
→ enters amount, date, method, optional reference and receipt → saves → system recalculates the period
status, stops further reminders if `Paid`, writes an audit entry.

**Alternative flows:** amount above remaining → warning + confirm · date in future → rejected ·
mistake found later → **void** with reason (never delete).

### UC-06 Send daily reminders and digest

| Item | Detail |
|---|---|
| Actor | Scheduler (system clock), 09:00 MYT |
| Requirements | FR-NOT-001–013 |

```mermaid
sequenceDiagram
    autonumber
    participant S as Scheduler (pg-boss)
    participant W as Worker
    participant DB as PostgreSQL
    participant E as Email (Gmail SMTP)
    participant WA as WhatsApp worker (optional)

    S->>W: 09:00 MYT — start daily run (once per day)
    W->>DB: Select unpaid periods where today = due−7, today = due, or today > due
    W->>DB: Select tenancies with end date = today + 60 and no renewal
    W->>DB: Select today's viewings
    loop each reminder × recipient (assigned agents, else Admins)
        W->>DB: Already sent today (period, user, channel)? → skip
        W->>DB: Create in-app notification
        W->>E: Send email in recipient's language (no renter personal data)
        opt user opted in AND WhatsApp linked
            W->>WA: Send WhatsApp copy
        end
        W->>DB: Record delivery (sent / failed, retry ≤ 3)
    end
    W->>DB: Build one digest per Admin (skip if empty)
    W->>E: Send digests
    W->>DB: Mark run complete for today
    Note over S,W: If the server was down at 09:00, the run starts once on boot the same day.
```

### UC-08 Hand over viewing

| Item | Detail |
|---|---|
| Actors | Assigned person of the viewing, or Admin |
| Requirements | FR-VIEW-006–007, FR-ACL-003, FR-NOT-007, FR-CAL-005 |

```mermaid
sequenceDiagram
    autonumber
    actor A as Agent A (assigned)
    participant UK as UnitKeeper
    actor B as Agent B (substitute)

    A->>UK: Open viewing, choose "Hand over", pick B
    UK->>UK: Check A is assigned person (or Admin), B is active
    UK->>UK: Set attending = B; grant B read-only access until the viewing ends or 23:59 that day, whichever is later
    UK->>UK: Audit entry "handover A → B"
    UK-->>A: Confirmation; viewing shows A (red, Assigned) + B (blue, Attending)
    UK-->>B: Notification (in-app + email): unit, date, time
    B->>UK: On the day: open viewing → unit details, unit photos, prospect contact
    B->>UK: Record outcome
    Note over UK,B: After the later of the viewing's end and 23:59 that day, B's access ends (CR-003).
```

**Alternative flows:** A changes mind → hands back to self; B's access is removed immediately ·
B is deactivated before the viewing → viewing flagged for reassignment (FR-AUTH-011) ·
an Agent who is *not* the assigned person cannot hand over.

### UC-13 Migrate existing tenant

| Item | Detail |
|---|---|
| Actors | Admin (typically) or Agent |
| Requirements | FR-TEN-005, FR-NOT-003 |

**Main flow:** as UC-03, but the start date is in the past → system asks "Rent paid up to which month?"
→ user picks a month → periods up to that month are created `Paid (migrated)` with no payment records →
later periods behave normally; any already past D−7 appear in-app at once and in the next 09:00 run.

---

## 3. State models

### 3.1 Unit status (FR-PROP-003 to -005)

```mermaid
stateDiagram-v2
    [*] --> Vacant : unit created
    Vacant --> Reserved : manual (booking made)
    Reserved --> Vacant : manual (booking fell through)
    Vacant --> Occupied : auto — tenancy start date reached
    Reserved --> Occupied : auto — tenancy start date reached
    Occupied --> NoticeGiven : manual
    NoticeGiven --> Occupied : manual (renter stays)
    NoticeGiven --> Vacant : auto — tenancy closed (move-out)
    Occupied --> Vacant : auto — tenancy closed (move-out)
    Vacant --> Unavailable : manual (maintenance)
    Unavailable --> Vacant : manual
    NoticeGiven: Notice Given
```

### 3.2 Tenancy status (FR-TEN-004, derived)

```mermaid
stateDiagram-v2
    [*] --> Upcoming : saved, start in future
    [*] --> Active : saved, start ≤ today
    Upcoming --> Active : start date reached
    Active --> Expired : end date passed, no move-out
    Active --> Closed : move-out recorded
    Expired --> Closed : move-out recorded
    Closed --> [*]
```

### 3.3 Rent period status (FR-RENT-005, derived daily and on every payment)

```mermaid
stateDiagram-v2
    [*] --> Upcoming : generated
    Upcoming --> Due : today ≥ due − 7
    Upcoming --> Partial : part payment
    Due --> Partial : part payment
    Partial --> Overdue : today > due
    Due --> Overdue : today > due
    Upcoming --> Paid : paid in full
    Due --> Paid : paid in full
    Partial --> Paid : paid in full
    Overdue --> Paid : paid in full
    Paid --> Overdue : payment voided (after due)
    Paid --> Due : payment voided (before due)
    Upcoming --> Cancelled : tenancy closed early
    Due --> Cancelled : tenancy closed early
```

Reminder selection does not depend on the displayed status: every period that is not `Paid` or
`Cancelled` gets a reminder on D−7, on D-day, and every day after D-day (FR-NOT-002).

### 3.4 Viewing status (FR-VIEW-005)

```mermaid
stateDiagram-v2
    [*] --> Scheduled
    Scheduled --> Scheduled : rescheduled / handed over
    Scheduled --> Cancelled
    Scheduled --> NoShow : prospect did not come
    Scheduled --> Interested : completed
    Scheduled --> NotInterested : completed
    Interested --> Converted : booking made
    Scheduled --> Converted : booking made on the spot
    NoShow: No-show
    Interested: Completed – Interested
    NotInterested: Completed – Not interested
```
