# Project Plan — UnitKeeper

| Field | Value |
|---|---|
| Document | Project Plan (SDLC Phase 1 — Planning) |
| Version | 1.4 — Approved (baseline v1.0 approved 2026-11-20) |
| Date | 2026-11-20 |
| Project owner / sole developer | Project Owner ("Owner") |
| Companion documents | [Feasibility Study](feasibility-study.md) · [Change Log](../change-log.md) |

### Revision history

| Version | Date | Change | Reference |
|---|---|---|---|
| 0.1 | 2026-11-20 | First draft | — |
| 1.0 | 2026-11-20 | Approved by Owner; app named **UnitKeeper** (editorial) | M1 |
| 1.1 | 2026-11-20 | Agreement scanner added (Should); CSV export moved to next release; privacy-notice feature dropped; phase guide added (§7.1) | CR-001, CR-002, EC-001 |
| 1.2 | 2026-11-20 | Substitute access lasts until the viewing ends if that is after 23:59 (BR-08) | CR-003 |
| 1.3 | 2026-11-21 | Agreements and full ID numbers become Admin-only (§5.2) | CR-004 |
| 1.4 | 2026-11-21 | Spare PC keeps Windows; Docker Desktop, BitLocker and Tailscale for Windows (§7.1, §8, §9, D-32) | CR-005 |

> **Study note:** what a full-stack developer actually does in each SDLC phase — including this one — is
> described in the **Phase guide (§7.1)**. Re-read the relevant entry at the start of every phase.

---

## 1. Background and problem statement

The Owner manages a growing portfolio of whole rental units in Malaysia. Today, tenancy records,
agreements, condition photos, rent due dates and viewing appointments are scattered (paper, chat
history, phone gallery, memory). This causes:

- **Late rent chasing** — no systematic reminder before each renter's monthly due date.
- **Slow retrieval** — finding an agreement, move-in photos or a renter's past tenancies takes too long.
- **No access control** — agents either see too much (all units, all renter data) or must ask the Owner.
- **Viewing confusion** — when an assigned agent cannot attend, it is unclear who covered the viewing.

## 2. Vision

A private, bilingual (English / 简体中文) web application, installable on phones and computers, that
gives the Admin full control and gives each Agent exactly the units they are responsible for — with
rent reminders, a calendar, and every tenancy document one tap away.

## 3. Objectives (SMART)

| # | Objective | Measure of success |
|---|---|---|
| O1 | Never miss a rent chase | 100 % of rent due dates generate a reminder 7 days before, verified by automated test and 1 month of live use |
| O2 | Fast record retrieval | Any unit's current agreement, photos and status reachable in ≤ 3 taps/clicks from the dashboard |
| O3 | Records by unit **and** by renter | A renter's full tenancy history across units viewable on one page |
| O4 | Enforced access control | Automated tests prove an Agent cannot read any unassigned unit's data via UI or API |
| O5 | Traceable viewings | Every viewing records assigned person (red) and attending person (blue) |
| O6 | Accountable data handling | Every view/download of an agreement and every data change written to the audit log |
| O7 | Deliver on time | Working MVP deployed on the home server by end of week 20 (≈ 200 hours) |
| O8 | Learning | Owner can explain and has produced each SDLC phase artefact (§7) |

## 4. Scope

### 4.1 In scope (MoSCoW)

**Must have**
- Login with mandatory TOTP two-factor authentication; Admin-invited accounts only (no public sign-up)
- Roles: **Admin** and **Agent** (permission matrix §5.2)
- Properties → Units (whole units only); unit status: `Vacant`, `Reserved`, `Occupied`, `Notice Given`, `Unavailable`
- Renters, with full history viewable **by unit** and **by renter**
- Tenancies: **start date + duration (months)** entered by user → end date computed; agreement PDF upload
- Manual rent payment recording (amount, date, method, optional receipt image); monthly rent status
  `Upcoming`, `Due`, `Paid`, `Partial`, `Overdue`
- Rent reminder engine: due date = start date's day-of-month each month; reminder 7 days before (configurable)
- Notifications: **in-app + email**
- Calendar (due dates, renewals, viewings)
- Viewing reservations covering the 3 attendance scenarios, including substitute attendee
- Bilingual UI: English / Simplified Chinese, per-user setting
- Admin-only, append-only audit log
- Nightly backup to an encrypted USB drive

**Should have**
- Renewal reminder 60 days before tenancy end (configurable)
- Deposits recorded manually with a free-text note (no calculation)
- Optional move-in and move-out photo sets
- Admin daily digest of everything due/overdue
- Dashboard (units by status, rent due this week, overdue, today's viewings)
- Data retention: prompt at 7 years after tenancy end + manual archive/purge at any time
- **Agreement scanner** (CR-001): multi-page camera capture → auto edge detection and perspective
  correction → manual corner adjustment → retake / delete / reorder / add page → document filter →
  combined into one PDF on the device → upload

**Could have**
- WhatsApp reminders (experimental, off by default, opt-in per user — see D-14)

**Won't have (this release)** — candidates for a later release
- Renter self-service portal · public viewing-booking page · online payment gateway ·
  accounting / invoicing · native iOS/Android/desktop apps · room-level letting ·
  CSV export (moved out by CR-001) · PDPA privacy-notice template and tracking (CR-002)

### 4.2 Out of scope
Utility billing, maintenance work orders, tenancy agreement generation, stamp-duty handling,
multi-company (multi-tenant SaaS) support.

## 5. Stakeholders and users

### 5.1 Stakeholders

| Stakeholder | Role in project | Interest |
|---|---|---|
| Owner | Sponsor, product owner, developer, tester, operator | Everything |
| Admin user(s) | Primary user | Full control, daily digest, oversight |
| Agents | Secondary users | Their units, their viewings, their reminders |
| Renters | Data subjects (do **not** log in) | Their personal data is protected (PDPA) |
| Prospects | Data subjects for viewings | Name/phone handled lawfully |

### 5.2 Permission matrix (summary — final version in [SRS §3.2](../02-requirements/srs.md))

| Capability | Admin | Agent (assigned units) | Substitute attendee (that viewing, that day) |
|---|---|---|---|
| Manage users, assignments, settings | ✅ | ❌ | ❌ |
| View/edit properties & units | ✅ all | ✅ assigned only | View unit details + photos only |
| View/edit renters and tenancies | ✅ all | ✅ assigned only | ❌ |
| Agreements (upload, scan, view, download) and full ID numbers | ✅ | ❌ (CR-004) | ❌ |
| Record payments, deposits | ✅ | ✅ assigned only | ❌ |
| Create/edit viewings | ✅ | ✅ assigned only | View that viewing + prospect contact |
| Delete (soft delete) / archive / purge | ✅ | ❌ | ❌ |
| View audit log | ✅ (read-only) | ❌ | ❌ |
| Link WhatsApp sender number | ✅ | ❌ | ❌ |

Agents are assigned **per unit**, with an "assign all units in this property" shortcut.

## 6. Key business rules (agreed during planning)

| ID | Rule |
|---|---|
| BR-01 | Rent due date = the tenancy **start (move-in) date's day-of-month**, monthly. Start dates on the 29th–31st fall back to the last day of shorter months. |
| BR-02 | Rent reminder fires **7 days before** each due date (configurable) and stays active until that month is marked `Paid`. |
| BR-03 | Tenancy end date = start date + duration (months) entered at agreement upload. Rent reminders stop after the end date. |
| BR-04 | Renewal reminder fires **60 days before** end date (configurable). |
| BR-05 | Rent reminders go to the **assigned agent(s)**; Admin receives **one daily digest**. |
| BR-06 | Viewing scenarios: (1) Admin brings the prospect; (2) assigned/originating Agent attends; (3) assigned Agent cannot attend and someone else (any Agent or Admin) attends instead. |
| BR-07 | A viewing shows **both** names: assigned person in **red**, attending person in **blue**, each with a text label ("Assigned" / "Attending") for colour-blind users. |
| BR-08 | Substitute attendee gets temporary, read-only access to that viewing's unit details, photos and prospect contact, until the viewing ends or 23:59 on the viewing day, whichever is later (CR-003). No agreements or current renter data. Both people are notified. |
| BR-09 | Deposits (security, utility, booking, other) are entered manually with a note. The system performs **no** deposit calculation. |
| BR-10 | Move-in and move-out photo sets are both **optional**. |
| BR-11 | Retention: ended tenancies and renter data kept 7 years after tenancy end, then Admin is prompted to archive or purge. Admin may archive or purge manually at any time. |
| BR-12 | Audit log is stored in the same database, visible to Admin only, and append-only — no one can edit or delete entries through the application. |
| BR-13 | WhatsApp is **off by default**. Admin links a dedicated spare-SIM number once; each user then opts in individually. Email + in-app always work regardless. |
| BR-14 | UI language is chosen per user (English / 简体中文). User-entered text is not translated. |

## 7. SDLC approach

**Hybrid model.** Phases 1–3 are document-gated (waterfall style) so each artefact is produced and
understood; Phase 4 runs in **2-week sprints** tracked on a GitHub Projects board; testing happens in
every sprint and again as a dedicated phase.

| Phase | Key deliverables | What the full-stack developer is doing |
|---|---|---|
| 1. Planning | Project Plan, Feasibility Study | Defining scope, choosing approach, checking it is worth doing |
| 2. Requirements | Software Requirements Specification (SRS), user stories with acceptance criteria, use-case diagrams, permission matrix (final) | Turning wishes into testable statements |
| 3. Design | Architecture doc, ERD / database schema, API specification (OpenAPI), wireframes (EN + 中文), security design, test plan | Deciding *how* before writing code |
| 4. Implementation | Working code in sprints, unit tests, PRs with CI passing | Building frontend, backend, database, jobs |
| 5. Testing | System test report, UAT checklist signed, security checklist, bug log | Proving it works and is safe |
| 6. Deployment | Server build runbook, backup & restore runbook, user onboarding guide | Getting it running reliably for real users |
| 7. Maintenance | Patch schedule, monitoring checklist, change log | Keeping it running, secure and improving |

### 7.1 Phase guide — what a full-stack developer does in each phase

Each entry follows the same shape: **what you are really doing**, a **concrete UnitKeeper example**, the
**hats you wear**, the **question the phase answers**, its **outputs**, and **when it is done**.

#### Phase 1 — Planning
> **What a full-stack developer does here:** decides *whether* to build and *how* to deliver, before a
> single line of code. Phase 1 turned "I need a property system" into two roles, a MoSCoW scope, a tech
> stack, a 20-week schedule and a risk register — and the feasibility research found that Tailscale's free
> plan is non-commercial only, which changed the go-live plan. A cheap discovery on paper beats an
> expensive one in production.

- **Hats:** product owner, project manager, architect, analyst.
- **Question answered:** *Is this worth building, and what exactly are we committing to?*
- **Outputs:** Project Plan, Feasibility Study, decision log.
- **Done when:** the sponsor signs off (milestone M1). Changes after that go through the change log.

#### Phase 2 — Requirements
> **What a full-stack developer does here:** turns the Phase 1 decisions into **testable statements**.
> Phase 1 said "remind the user before rent is due". Phase 2 has to say exactly what happens when a
> tenancy starts on the 31st, when an existing tenant is entered mid-tenancy, and when rent is still
> unpaid 5 days after the due date. Every requirement gets an ID (`FR-RENT-003`), and every user story
> gets Given/When/Then acceptance criteria that will later become automated tests.

- **Hats:** business analyst, product owner, tester (thinking "how would I prove this works?").
- **Question answered:** *What must the system do, and how will we know it does it?*
- **Outputs:** SRS, user stories with acceptance criteria, use cases and state diagrams, final
  permission matrix, traceability matrix.
- **Done when:** every requirement is unambiguous and testable, every Must item traces to a story, and
  the Owner signs off (milestone M2).

#### Phase 3 — Design
> **What a full-stack developer does here:** decides *how* each requirement will be built, before
> building it. "An Agent sees only assigned units" becomes a `unit_assignments` table, one permission
> function every API route must call, and a test that tries to break it. "Rent is due on the 31st"
> becomes a specific Postgres date expression. Screens are sketched phone-first in both English and
> 中文, so you find the long Chinese labels and cramped layouts on paper, not in code.

- **Hats:** software architect, database designer, UX designer, security engineer.
- **Question answered:** *How will the pieces fit together, and what could go wrong with them?*
- **Outputs:** architecture document, ERD and database schema, API specification (OpenAPI), wireframes,
  security design (threat model, breach-response procedure), test plan.
- **Done when:** every Must requirement maps to a design element and the Owner signs off (M3).

#### Phase 4 — Implementation
> **What a full-stack developer does here:** builds the system in **vertical slices** — one user story
> at a time through every layer. "Record a payment" is one branch and one pull request containing: a
> database migration for the `payments` table, a `POST /payments` route with Zod validation and a
> permission check, a React form with EN/中文 strings, a Vitest test proving the month flips to `Paid`,
> and a Playwright test that does it on a phone-sized screen. The daily loop is: pick story → branch →
> code → test → PR → CI green → merge. Each 2-week sprint ends with a demo and a retrospective.

- **Hats:** frontend developer, backend developer, database developer, DevOps engineer.
- **Question answered:** *Does each story work end to end, with tests to prove it?*
- **Outputs:** working code on `main`, tests, merged PRs, sprint review and retrospective notes.
- **Done when:** every story meets the Definition of Done (§14) and all sprints are complete (M6).

#### Phase 5 — Testing
> **What a full-stack developer does here:** stops building and **tries to break it**. Unit tests
> already passed in Phase 4; now you test whole journeys: create a tenancy starting 31 January and check
> that a reminder arrives on 21 February for rent due 28 February. Log in as Agent A and paste the URL of
> a unit only Agent B may see — the answer must be "403 Forbidden", not the data. Switch the language to
> 中文 halfway through a form. Then the Owner runs UAT (user acceptance testing) as a real user would.

- **Hats:** QA engineer, security tester, end user.
- **Question answered:** *Does the whole system work, and is it safe enough to put real data in?*
- **Outputs:** system test report, bug log, security checklist, signed UAT checklist.
- **Done when:** no open critical/high bugs and UAT is signed (M7).

#### Phase 6 — Deployment
> **What a full-stack developer does here:** gets the system running **reliably for real users**.
> Turn on BitLocker and set up the dedicated server account on the spare Windows PC, bring the stack up with Docker Compose, put
> Tailscale (or the go-live access method) in front, schedule the nightly backup — then *prove* the
> backup works by restoring it onto another machine. Write runbooks so "the server died, what now?" has
> a step-by-step answer, and onboard users: 2FA setup and installing the PWA on their phones.

- **Hats:** DevOps / site-reliability engineer, trainer.
- **Question answered:** *Can real people use it every day, and can we recover when something breaks?*
- **Outputs:** deployed system tagged `v1.0.0`, server build runbook, backup & restore runbook,
  bilingual onboarding guide.
- **Done when:** users are onboarded, a restore drill has succeeded, and go-live gates in the
  feasibility study are met (M8).

#### Phase 7 — Maintenance
> **What a full-stack developer does here:** keeps the system **alive, secure and improving**. Every
> month: apply OS and dependency security updates, run `npm audit`, test-restore a backup, check disk and
> USB space. Bugs reported by users go through the same branch → PR → CI flow as features. New ideas —
> a renter portal, the official WhatsApp API — arrive as change requests and each runs a small SDLC of
> its own: requirement → design → build → test → deploy.

- **Hats:** maintainer, support, product owner (prioritising the next release).
- **Question answered:** *Is it still working, still safe, and still what the users need?*
- **Outputs:** patch log, change log, monthly restore-test record, next-release backlog.
- **Done when:** never — it ends only when the system is retired.

## 8. Technology stack (decision D-15)

Chosen to teach a clear frontend / backend / database separation while costing RM 0 to run.

| Layer | Choice | Pros | Cons | Main alternative considered (why not) |
|---|---|---|---|---|
| Language | **TypeScript** (front + back) | One language end-to-end; types catch bugs before runtime; most in-demand web skill | Extra build step; type errors frustrating early on | Plain JS (no safety net); Python backend (two languages) |
| Frontend | **React + Vite**, installable **PWA** | Largest ecosystem/job market; very fast tooling; one codebase installs on phone and PC | React is a library — you choose router, data fetching etc.; iOS limits PWA notifications (not needed: reminders go by email/WhatsApp) | Vue (easier, smaller ecosystem); Flutter (native apps but still needs a web backend) |
| UI | **Tailwind CSS + shadcn/ui** | You own component code; accessible by default; professional quickly | Long class strings; no ready-made theme | MUI (heavy, harder to customise) |
| Calendar | **FullCalendar** (MIT core) | Mature; month/week/day views; per-event colours (red/blue) | Premium views are paid (not needed) | Building our own (weeks of work) |
| i18n | **react-i18next** | De facto standard; runtime language switching; plurals | Every string needs a key in two files | Hard-coded text (impossible to add a language later) |
| Backend API | **Node.js + Fastify** | Fast, light, explicit — you see every piece; built-in schema validation | You design folder structure/patterns yourself | NestJS (heavy, "magic"); Express (older, slower, weaker typing) |
| Validation | **Zod** | One schema validates both forms and API, shared front/back | One more library | Manual checks (inconsistent) |
| Database | **PostgreSQL 16** | Rock-solid, free, relational (units ↔ tenancies ↔ payments); excellent date maths for due dates | Must be run as a service (Docker handles it); schema designed up front | MySQL (similar, fewer features); MongoDB (non-relational, poor fit); SQLite (weak with concurrent writers + background worker) |
| ORM | **Drizzle ORM** | SQL-like, so you learn real SQL; type-safe; lightweight | Younger, fewer tutorials than Prisma | Prisma (beginner-friendly but hides SQL) |
| Auth | **Server sessions (httpOnly cookies) + Argon2 + TOTP 2FA** | Secure; real logout/revocation; teaches how auth actually works | More code than a hosted service | Clerk/Auth0 (internet-dependent, free limits, data leaves server); JWT (hard to revoke) |
| File storage | **Server disk**, streamed through API after permission check | Simple, free; every download checked and audit-logged | Separate from DB in backups; not for millions of files (not needed) | MinIO/S3 (overkill for one server); files in DB (bloated backups) |
| Background jobs | **pg-boss** (Postgres-based queue + cron) | Reuses Postgres; retries + scheduling built in | Smaller community | BullMQ + Redis (extra service); plain cron (no retries/tracking) |
| Email | **Nodemailer + Gmail SMTP** (app password) | Free; minutes to set up | Daily send cap (ample here); may hit spam; needs app password | Resend/SendGrid (need a domain; capped free tiers) |
| WhatsApp *(Could)* | **Baileys** in a separate optional worker | Free; crash/ban cannot take down the main app | Against WhatsApp ToS; ban risk; breaks when WhatsApp changes | Official WhatsApp Cloud API (paid per message) |
| Deployment | **Docker Compose** in **Docker Desktop (WSL2)** on the spare PC's **Windows 11**, BitLocker-encrypted (CR-005) | One command brings everything up; the PC stays usable for everyday work | Docker Desktop needs a signed-in user: UnitKeeper is down after a restart until the Owner signs in (R-15) | Ubuntu Server 24.04 (the original plan: a cleaner server, but the PC could no longer be used normally) |
| Private access | **Tailscale** (study phase) — see feasibility study §4.4 for go-live | No open router ports; only invited devices reach the server | Each user installs Tailscale once; free plan is non-commercial | Cloudflare Tunnel + Access (needs a domain) |
| Backups | **restic** → encrypted USB drive, nightly | Encrypted, deduplicated, verifiable | Single on-site copy (accepted risk R-07) | Cloud bucket (declined by Owner) |
| Quality | **Vitest**, **Playwright**, ESLint + Prettier, **GitHub Actions CI** | Fast unit tests, real-browser E2E tests, automatic checks on every push | Writing tests takes time (it is part of the job) | Jest (slower, Vite friction) |
| Source control | Private **GitHub** repo, **npm workspaces** monorepo | Free; integrates with Projects board and CI | — | pnpm/Turborepo (not installed; unnecessary at this size) |

## 9. High-level architecture

```
 Admin / Agents (phone or PC)                      Home server: spare PC, Windows 11 + Docker Desktop, BitLocker
 ┌────────────────────────┐   Tailscale          ┌──────────────────────── Docker Compose ───────────────┐
 │ PWA (React)            │   private network    │  web     : serves the PWA (static files)               │
 │ - EN / 简体中文         │ ───── HTTPS ───────▶ │  api     : Fastify — auth, permissions, business rules │
 │ - no permanent data    │                      │  db      : PostgreSQL 16 (+ audit log, pg-boss jobs)   │
 └────────────────────────┘                      │  worker  : reminders, digest, retention prompts, email │
        ▲ email / WhatsApp                       │  wa      : optional WhatsApp worker (off by default)   │
        └─────────────────────────────────────── │  files   : /data/files (agreements, photos)            │
                                                 └───────────────────────────┬───────────────────────────┘
                                                                             │ nightly restic (encrypted)
                                                                             ▼
                                                                        USB drive
```

## 10. Work breakdown structure (WBS)

1. **Project management** — plan, board, weekly review, change log
2. **Requirements** — SRS, user stories, acceptance criteria, use cases
3. **Design** — architecture, ERD, API spec, wireframes, security design, test plan
4. **Environment** — repo, monorepo scaffolding, lint/format, CI, Docker Compose, server OS + Tailscale
5. **Auth & users** — invite flow, login, 2FA, sessions, roles, assignments, language preference
6. **Core records** — properties, units, unit status, renters, tenancies, deposits
7. **Documents & media** — agreement upload, photo sets, secure streaming, image compression
8. **Rent** — schedule generation, payments, rent status, reminder engine
9. **Notifications** — in-app centre, email, Admin digest, (WhatsApp worker)
10. **Calendar & viewings** — calendar views, viewing CRUD, 3 scenarios, substitute access, colours
11. **Compliance** — audit log, retention prompts, archive/purge
12. **Testing** — unit, integration, E2E, permission tests, UAT, security checklist
13. **Deployment & ops** — production deploy, backup/restore runbook, onboarding guide

## 11. Schedule and milestones

Assumes **≈ 10 hours/week**, **20 weeks**, starting **Mon 23 Nov 2026**. ≈ 10 % buffer is built into sprints;
if a sprint slips, "Could" items are cut first, then "Should" items.

| Weeks | Dates (2026–27) | Phase / Sprint | Main output | Milestone |
|---|---|---|---|---|
| 1 | 23 Nov – 29 Nov | Phase 1 Planning | Plan + feasibility signed off | **M1 Plan approved** |
| 2–3 | 30 Nov – 13 Dec | Phase 2 Requirements | SRS, user stories, acceptance criteria | **M2 Requirements baselined** |
| 4–5 | 14 Dec – 27 Dec | Phase 3 Design | ERD, API spec, wireframes, security design, test plan | **M3 Design approved** |
| 6 | 28 Dec – 3 Jan | Sprint 0 | Repo, CI, Docker Compose, server OS + Tailscale, "hello world" end-to-end | M4 Walking skeleton |
| 7–8 | 4 Jan – 17 Jan | Sprint 1 | Auth, 2FA, invites, roles, i18n shell, audit-log foundation | |
| 9–10 | 18 Jan – 31 Jan | Sprint 2 | Properties, units, statuses, assignments, renters | |
| 11–12 | 1 Feb – 14 Feb | Sprint 3 | Tenancies, agreement upload, **agreement scanner (CR-001)**, photo sets, deposits, secure file access | |
| 13–14 | 15 Feb – 28 Feb | Sprint 4 | Rent schedule, payments, reminder engine, email, dashboard | **M5 Core rent loop works** |
| 15–16 | 1 Mar – 14 Mar | Sprint 5 | Calendar, viewings (3 scenarios + substitute), renewal reminders, Admin digest | |
| 17–18 | 15 Mar – 28 Mar | Sprint 6 | Retention/archive/purge, WhatsApp worker (if time), hardening | M6 Feature complete |
| 19 | 29 Mar – 4 Apr | Phase 5 Testing | System test, UAT, security checklist, bug fixes | **M7 UAT signed** |
| 20 | 5 Apr – 11 Apr | Phase 6 Deployment | Production deploy, backup + restore drill, onboarding | **M8 Go-live** |
| 21+ | from 12 Apr 2027 | Phase 7 Maintenance | Monthly patching, restore test, change requests | |

> Holiday note: weeks 5–6 and early February (Chinese New Year 2027) may lose hours — use the buffer.
>
> **CR-001 impact:** the scanner adds ≈ 12–18 h; dropping CSV export frees ≈ 4–6 h. The net ≈ 8–12 h
> comes out of the ≈ 20 h sprint buffer. Sprint 3 also falls over Chinese New Year, so it is the sprint
> most at risk — if it slips, the manual corner adjustment ships first and auto edge detection follows
> in Sprint 6.

## 12. Resources and budget

| Resource | Source | Cost |
|---|---|---|
| Developer time | Owner, ≈ 200 h | RM 0 (opportunity cost only) |
| Development PC | Owner's existing PC | RM 0 |
| Server | Owner's existing spare PC | RM 0 + electricity (est. in feasibility study) |
| USB backup drive | Existing or ≈ RM 30–60 one-off | ≤ RM 60 |
| Software, libraries, GitHub, Tailscale (study), Gmail | Free / open source | RM 0 |
| WhatsApp spare SIM (only if enabled) | Prepaid SIM | ≈ RM 10–30 one-off + top-ups |

**Budget constraint:** RM 0 recurring hosting. See feasibility study §5 for the go-live cost caveat.

## 13. Risk management (top risks — full register in feasibility study §9)

| ID | Risk | Response |
|---|---|---|
| R-01 | Scope too large for 200 h | MoSCoW cut line; weekly burn-down; cut Could/Should first |
| R-02 | Home server outage (power/internet/hardware) | Docker restart policies; documented rebuild; accepted for small portfolio |
| R-03 | Data breach (lost phone, weak password) | Mandatory 2FA, session timeout, private network, audit log |
| R-07 | Single USB backup lost with server (fire/theft) | **Accepted by Owner on 2026-11-20** |
| R-08 | WhatsApp number banned | Off by default; separate worker; email + in-app always on |
| R-10 | Tailscale free plan is non-commercial only | Fine for study; decide go-live access method before M8 |

## 14. Quality plan

- **Definition of Done (per user story):** acceptance criteria met · unit/integration tests written and
  passing · permission test added if data access changed · strings in both EN and 中文 · CI green ·
  self-review of the PR diff · audit-log entry for any data change · docs updated.
- **Testing levels:** unit (Vitest) → API integration against a real Postgres in Docker → E2E (Playwright,
  phone + desktop viewports) → UAT by Owner with a real-world scenario script.
- **Must-pass test suites:** due-date maths (including 29th–31st and leap years), reminder timing in
  `Asia/Kuala_Lumpur`, Agent cannot access unassigned units (UI **and** API), substitute access expiry.

## 15. Configuration and change management

- Git: `main` always deployable; one `feature/<short-name>` branch per story; merge via PR after CI passes.
- Commits follow **Conventional Commits** (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`).
- Versioning: semantic versions tagged at each milestone (`v0.1.0` = walking skeleton … `v1.0.0` = go-live).
- **Change requests** after M1 are logged in `docs/change-log.md` with impact on scope/schedule and
  an accept/reject decision — this is how real teams stop scope creep.

## 16. Communication and reporting (solo project)

- **Weekly (15 min):** update the board, note hours spent vs. plan, top risk.
- **End of sprint:** short sprint review (what shipped, demo to yourself on phone) + retrospective
  (what to change) appended to `docs/sprints/`.
- **Phase gates:** each phase document gets an explicit sign-off line before the next phase starts.

## 17. Assumptions and constraints

**Constraints:** solo developer · RM 0 recurring budget · ≈ 10 h/week · Malaysia (PDPA 2010 as amended
2024, MYR, `Asia/Kuala_Lumpur`) · whole units only · spare PC available as server.

**Assumptions** (all resolved in Phase 2 — see [SRS §2.5](../02-requirements/srs.md)):
- A1 — The tenancy **start date is the move-in date** and also the first rent due date.
- A2 — If a tenancy is entered fewer than 7 days before a due date, the reminder fires immediately.
- A3 — Rent amount is fixed for the tenancy (a rent change = new tenancy or an amendment record).
- A4 — Fewer than 6 people need access during the study phase (Tailscale free-plan limit).
- A5 — Spare PC has ≥ 8 GB RAM and an SSD; home internet is fibre.
- A6 — Prospects for viewings are entered by staff; prospects never log in.
- A7 — A viewing has exactly one assigned person and one attending person (may be the same person).

## 18. Decision log (from the planning interview, 2026-11-20)

| ID | Decision |
|---|---|
| D-01 | Two roles only: Admin and Agent. Renter portal deferred. |
| D-02 | Whole units only (Property → Unit). |
| D-03 | Monthly rent due on start date's day-of-month; reminder 7 days before; user enters start date + duration with agreement. |
| D-04 | Payments recorded manually; no payment gateway. |
| D-05 | Notifications: in-app + email; WhatsApp opt-in only (D-14). |
| D-06 | Responsive web app installable as PWA on phone and PC; bilingual EN / 简体中文. |
| D-07 | Viewings booked internally by staff only. |
| D-08 | Built as a study project but to production standard (could go live with real data). |
| D-09 | Jurisdiction Malaysia: PDPA, MYR, Asia/Kuala_Lumpur. |
| D-10 | Stack chosen on merit, not limited to current skill level. |
| D-11 | Solo developer, RM 0 hosting budget, ≈ 10 h/week, MVP ≈ 20 weeks. |
| D-12 | Planning docs as Markdown in this git repo under `docs/`. |
| D-13 | Self-hosted on spare PC behind Tailscale; Cloudflare Tunnel + Access is the go-live alternative. Originally Ubuntu Server 24.04 + LUKS; superseded by D-32. |
| D-14 | WhatsApp via unofficial Baileys on a dedicated spare SIM, off by default; Admin links number, each user opts in. |
| D-15 | Technology stack as in §8. |
| D-16 | Agents assigned per unit (with property-wide shortcut); only Admin deletes. |
| D-17 | Substitute attendee: temporary limited access; viewing shows assigned (red) and attending (blue). |
| D-18 | Unit statuses and monthly rent statuses as in §4.1. |
| D-19 | Renewal reminder 60 days before end date. |
| D-20 | Deposits entered manually with notes; no calculation. |
| D-21 | Move-in and move-out photo sets both optional. |
| D-22 | Assigned agent receives rent reminders; Admin receives daily digest. |
| D-23 | Simplified Chinese; per-user language. |
| D-24 | Audit log in same DB, Admin-only, append-only. |
| D-25 | Mandatory TOTP 2FA for all users. |
| D-26 | Retention 7 years after tenancy end + manual archive/purge any time. |
| D-27 | Backups: nightly encrypted restic to a single USB drive. Off-site copy declined; risk R-07 accepted. |
| D-28 | Hybrid SDLC: document-gated Phases 1–3, 2-week sprints in Phase 4. |
| D-29 | PDPA privacy-notice template and tracking dropped for now (CR-002). All other PDPA safeguards stay: ID masking, audit log, no personal data in notifications, retention/purge, 2FA. |
| D-30 | Agreement scanner added as a Should-have in Sprint 3; CSV export moved to next release (CR-001). |
| D-31 | App named **UnitKeeper**; repository at `C:\dev\unitkeeper` (EC-001). |
| D-32 | Spare PC keeps **Windows 11 Enterprise**; the stack runs in Docker Desktop (WSL2) in the Owner's everyday account, signed in 24/7; BitLocker with TPM; Tailscale for Windows with Tailscale Serve (CR-005, 2026-11-21). |

Requirement-level decisions made during Phase 2 (overdue reminders daily, 09:00 send time, etc.) are
recorded in the [SRS](../02-requirements/srs.md), not here.

## 19. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Approved | 2026-11-20 |
