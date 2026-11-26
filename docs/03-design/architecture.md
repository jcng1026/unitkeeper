# Architecture — UnitKeeper

| Field | Value |
|---|---|
| Document | Software Architecture (SDLC Phase 3 — Design) |
| Version | 1.0 — Approved 2026-11-21 (milestone M3) |
| Date | 2026-11-20 |
| Related | [Database](database.md) · [API](api.md) · [Security Design](security-design.md) · [Test Plan](test-plan.md) · [Wireframes](wireframes/index.html) · [SRS](../02-requirements/srs.md) |

> **What a full-stack developer does here:** decides *how* each requirement will be built, before
> building it. "An Agent sees only available units" (CR-006) becomes one scope function, one permission
> function every API route must call, and a test that tries to break it. "Rent is due on the 31st"
> becomes a specific Postgres date expression. Screens are sketched phone-first in both English and
> 中文, so you find the long Chinese labels and cramped layouts on paper, not in code.
> (Full phase guide: Project Plan §7.1.)

This document uses the **C4 model** (Context → Containers → Components), the most common way to
describe software architecture at increasing zoom levels. Significant decisions are recorded as
**Architecture Decision Records (ADRs)** in §9 — short notes that say what was decided and why, so
that in a year you (or a new developer) don't undo a decision without knowing its reason.

## Stack at a glance

> **UnitKeeper is a full-stack TypeScript app: a React front end built with Vite, a Node.js + Fastify back
> end, a PostgreSQL database, all running in Docker containers and reachable only through Tailscale.**

```
FRONT END          INTEGRATION                    BACK END
TypeScript         REST API (HTTPS)               TypeScript
React              packages/shared  + Zod         Node.js 26
Vite               OpenAPI                        Fastify
i18next            Tailscale · Caddy              PostgreSQL + Drizzle
CSS · lucide       Docker Compose                 pg-boss · Nodemailer
                   Gmail (SMTP) · restic
```

Details and reasons: §3 (containers), §5 (shared package) and the ADRs in §9. Not all of these are built
yet; Zod, Caddy, pg-boss, Nodemailer and restic arrive in later sprints and Phase 6.

---

## 1. Goals and constraints that shape the design

| Driver | Design consequence |
|---|---|
| Sensitive personal data (NRIC, agreements) | Private network, no public ports, server-side permission checks, encrypted disk and backups, audit log enforced by the database |
| RM 0 hosting, one home server | Everything in one Docker Compose stack; Postgres doubles as the job queue; files on local disk |
| Solo developer learning full-stack | Explicit, conventional layers (UI → API → DB); one language (TypeScript); shared validation package |
| Phone-first, bilingual | React PWA, mobile layouts first, all text via translation keys |
| Reminders must never be missed or doubled | Daily run recorded in the database; per-delivery uniqueness constraint; catch-up on boot |

### 1.1 Architectural style

C4 (sections 2–4) is a way of *drawing* the architecture. The architecture itself is described by its
**architectural styles** (also called patterns): well-known shapes that many systems share.

**In one sentence:** UnitKeeper is a **client–server web app**: a **single-page PWA** talking to a
**REST API**, built as a **modular monolith** with a **layered** inside, a separate **background worker**, and
everything **self-hosted** on one server.

| Style | What it means | Where it shows in UnitKeeper |
|---|---|---|
| **Client–server** | Users' devices (clients) ask; one central machine (server) answers and holds the data | Phones and PCs are clients; the spare PC is the server |
| **Single-page application (SPA) / PWA** | The browser loads the app once, then only fetches data, not whole new pages | The React app in `apps/web`, installable on phones |
| **REST API** | The client talks to the server through simple web addresses and verbs such as `GET /units` or `POST /payments` | `apps/api`, documented in [api.md](api.md) |
| **Modular monolith** | All the business logic lives in **one** program (the API), split into tidy modules (units, payments, viewings…) | `apps/api/src/modules/…` |
| **Layered architecture** | Each request passes through layers in a fixed order, each with one job | Session → validation → permission check → database (§4) |
| **Background worker / job queue** | Slow or scheduled work runs in a separate program, so users never wait for it | `apps/worker` with pg-boss: the 09:00 reminders and emails (§6.1) |
| **Self-hosted, single-node** | Everything runs on one machine you own, not in the cloud | Docker Compose on the spare PC (§7) |

**Styles deliberately not used**

| Alternative | What it is | Why not |
|---|---|---|
| **Microservices** | Many small, separate programs, each with its own database | Built for large teams and huge traffic; for one developer it means far more to build, run and debug, with no benefit at this size |
| **Serverless** | Code runs as small functions on a cloud provider, which runs the servers for you | Needs a cloud budget, and an always-on WhatsApp sender doesn't fit ([Feasibility Study](../01-planning/feasibility-study.md) option D) |
| **Server-rendered multi-page app** | The server builds every page; each click reloads the whole page | Installing it as a phone app and a smooth phone experience are harder |

A modular monolith is the usual recommendation for a new product with a small team. Because it is already
split into clean modules, one module could later move into its own service if it ever needed to grow on its
own; starting with microservices brings the costs of a big system long before its problems. The reasons for
each individual choice are in the ADRs (§9).

## 2. Level 1 — System context

```mermaid
flowchart TB
    admin(["👤 Admin<br/>phone / PC"])
    agent(["👤 Agent<br/>phone / PC"])
    renter(["Renter<br/>(no login — data subject)"])
    prospect(["Prospect<br/>(no login — data subject)"])

    uk["<b>UnitKeeper</b><br/>Private bilingual PWA for units,<br/>tenancies, rent reminders, viewings"]

    gmail["Gmail SMTP<br/>(dedicated account)"]
    wa["WhatsApp<br/>(optional, unofficial)"]
    ts["Tailscale<br/>private network + HTTPS"]
    usb[("USB backup drive")]

    admin & agent -->|HTTPS via Tailscale| ts --> uk
    uk -->|reminder & digest emails| gmail --> admin & agent
    uk -.->|optional reminders| wa -.-> admin & agent
    uk -->|nightly encrypted backup| usb
    renter -. "details entered by staff" .-> uk
    prospect -. "details entered by staff" .-> uk
```

## 3. Level 2 — Containers (what runs on the server)

```mermaid
flowchart LR
    subgraph phone["User device"]
        pwa["<b>web</b> — React PWA<br/>UI, i18n, scanner (OpenCV.js + pdf-lib)<br/>caches app shell only"]
    end

    subgraph server["Home server — Windows 11, BitLocker, Docker Desktop + Compose"]
        tsd["<b>tailscale</b> sidecar<br/>Tailscale Serve → HTTPS<br/>https://unitkeeper.&lt;tailnet&gt;.ts.net"]
        caddy["<b>web</b> — static file server<br/>serves built PWA, proxies /api"]
        api["<b>api</b> — Node.js + Fastify<br/>auth, permissions, business rules,<br/>file streaming, audit writes"]
        worker["<b>worker</b> — Node.js + pg-boss<br/>daily reminder run, digest,<br/>status job, retention prompts, email"]
        wa["<b>wa</b> — WhatsApp worker<br/>(Baileys, optional, off by default)"]
        db[("<b>db</b> — PostgreSQL 16<br/>data, audit log, pg-boss queue")]
        files[("/data/files<br/>agreements, photos, receipts")]
        backup["<b>backup</b> — restic (cron 02:00)"]
    end

    usb[("USB drive")]
    gmail["Gmail SMTP"]

    pwa -->|HTTPS| tsd --> caddy
    caddy -->|/api/*| api
    api --> db
    api --> files
    worker --> db
    worker -->|SMTP| gmail
    worker -->|queue job| db
    wa -->|polls send jobs| db
    backup -->|pg_dump + files| usb
    backup -.reads.-> db & files
```

| Container | Technology | Responsibility | Talks to |
|---|---|---|---|
| `web` | Vite build of React app served by Caddy | Deliver the PWA; reverse-proxy `/api` to the API | `api` |
| `api` | Node.js 26 LTS, Fastify, Drizzle, Zod | All reads/writes, authentication, permission checks, file upload/streaming, audit entries | `db`, file volume |
| `worker` | Node.js 26 LTS, pg-boss, Nodemailer | Scheduled jobs and outgoing email | `db`, Gmail |
| `wa` | Node.js 26 LTS, Baileys | Sends WhatsApp messages queued by `worker`; holds the linked-device session | `db`, WhatsApp |
| `db` | PostgreSQL 16 | Data, audit log, job queue | — |
| `tailscale` | Tailscale container | Joins the tailnet; Tailscale Serve terminates HTTPS with a valid `*.ts.net` certificate | `web` |
| `backup` | restic + `pg_dump` in a small container with cron | Nightly encrypted snapshot to USB; reports success/failure to `db` | `db`, files, USB |

**Why the worker is separate from the API:** a slow email server or a crashed WhatsApp session must
never make the app slow for users. Jobs are retried independently (FR-NOT-012).

## 4. Level 3 — Components inside the API

```
apps/api/src/
├─ server.ts                 Fastify bootstrap, plugins, error handler
├─ plugins/
│  ├─ session.ts             reads cookie → loads session → request.user
│  ├─ csrf.ts                checks X-CSRF-Token header on state-changing requests
│  ├─ rate-limit.ts          login / reset / 2FA throttles
│  └─ security-headers.ts    CSP, nosniff, frame-ancestors
├─ authz/
│  ├─ can.ts                 can(user, action, resource) — the ONE permission function
│  └─ scopes.ts              visibleUnitIds(user) — SQL filter applied to every unit-related query
├─ modules/                  one folder per area, same shape each time:
│  ├─ auth/                  routes.ts · service.ts · repo.ts · schemas (from packages/shared)
│  ├─ users/
│  ├─ properties/  units/
│  ├─ renters/  tenancies/  deposits/
│  ├─ documents/  photos/    (upload, version, stream)
│  ├─ rent/  payments/
│  ├─ viewings/
│  ├─ calendar/  search/  dashboard/
│  ├─ notifications/  settings/
│  └─ audit/  retention/  health/
├─ audit/write.ts            audit(entry) — called inside the same DB transaction as the change
└─ db/
   ├─ schema/*.ts            Drizzle table definitions (mirror of database.md)
   └─ migrations/            generated, versioned SQL migrations
```

**The request path (every request follows it):**

```mermaid
sequenceDiagram
    participant C as PWA
    participant F as Fastify
    participant S as session plugin
    participant R as route handler
    participant Z as can() + scopes
    participant DB as PostgreSQL

    C->>F: HTTPS request + session cookie (+ CSRF header if write)
    F->>S: load session (hash of cookie → sessions table)
    S-->>F: request.user (or 401)
    F->>R: validated body/params (Zod) or 400
    R->>Z: can(user, "tenancy:update", tenancy)?
    Z-->>R: allow / deny (deny → 404 + audit "denied")
    R->>DB: BEGIN; change rows; INSERT audit_entries; COMMIT
    R-->>C: JSON response
```

## 5. Shared package — one source of truth

`packages/shared` is imported by **both** the PWA and the API:

| Module | Contents | Why shared |
|---|---|---|
| `schemas/` | Zod schemas for every request body (e.g. `PaymentCreate`) | Form validation and API validation can never disagree; OpenAPI is generated from them |
| `rules/dates.ts` | `dueDateFor(anchorDay, year, month)`, `endDate(start, months)`, `rentStatus(period, payments, today)` | The UI previews due dates with exactly the same code the server uses |
| `rules/permissions.ts` | The permission matrix as data (role × action) | UI hides what the server would refuse — but the server still checks |
| `i18n/` | Translation keys + `en.json`, `zh-CN.json` | Emails and UI use the same wording; CI checks both files have identical keys |
| `format/` | `formatRM(sen)`, `formatDate(date)` | `RM 1,800.00` and `15/03/2027` everywhere |

## 6. Key runtime designs

### 6.1 Daily reminder run (FR-NOT-001 to -013, US-22/23/24/34)

1. pg-boss runs `daily-reminders` every minute (tz `Asia/Kuala_Lumpur`). It reads the run time from `settings`
   (US-34, default 09:00) and does nothing before it, so a changed time applies from the next day's run.
2. The same check runs on worker **start-up**: if it is past the run time and today's run hasn't **finished**, it
   runs then (catch-up, FR-NOT-013).
3. `daily_runs(run_date)` records the day; a run that **finished** today makes any later one that day do nothing.
   One that stopped half-way simply runs again: step 5's uniqueness keeps it from repeating anything.
4. It picks the open rent months of live tenancies (not paid, cancelled or paid before UnitKeeper; due within the
   rent lead time in Settings or already past it) and asks the shared rule `rentReminderKind()` (packages/shared)
   which reminder each gets today: D−7 (or the first run after it, for a month entered late, FR-NOT-003), the due
   date, then every day overdue; none once the tenancy has ended or the renter has moved out (BR-03). Then the
   tenancies ending within the renewal lead time, not renewed or closed, that have had no renewal reminder yet
   (FR-NOT-006, once per tenancy).
5. For each, one `notifications` row per active Admin (FR-NOT-004), **unique** per kind, subject, user and day,
   inserted `ON CONFLICT DO NOTHING`. A duplicate can never be created, even if the job is retried.
6. The digest (FR-NOT-005, CR-010): what needs attention today (rent due soon, overdue, tenancies ending soon,
   ended but not closed) as one `digest` notification per Admin and day, with its list in `params`, and one
   `notification_deliveries` row (email) for each one created. Nothing to report: no digest. It is the only
   reminder email.
7. Emails are sent from those rows, each claimed first (attempts n → n+1) so two senders never send one twice;
   `email-retry` every 15 minutes resends the pending ones. After 3 tries a delivery is `failed`, which Admins see
   as a "delivery problem" on Home (FR-NOT-012). The in-app notifications are there regardless.
8. A tenancy entered late gets its in-app reminder at once (the API runs step 4–5 for that tenancy alone); by
   email it is in the next morning's digest.

### 6.2 Unit status job
A job at 00:05 MYT sets units to `Occupied` where a tenancy started today (FR-PROP-004). Closing a
tenancy updates the unit status in the same transaction.

### 6.3 File handling (FR-DOC-001 to -014)

| Step | Where | What happens |
|---|---|---|
| Image preparation | **Browser** | HEIC → JPEG (heic2any, lazy-loaded), resize to ≤ 2048 px with canvas — saves upload time on phones |
| Upload | API | Streamed (`@fastify/multipart`), size limit enforced while streaming |
| Verification | API | Magic-byte check (`%PDF-`, JPEG `FF D8 FF`, PNG `89 50 4E 47`); anything else rejected |
| Normalisation | API (`sharp`) | Re-encode images to JPEG, strip all metadata incl. GPS, make 320 px thumbnail |
| Storage | Disk | `/data/files/{yyyy}/{mm}/{uuid}.{pdf\|jpg}` — random names, never the original file name |
| Metadata | DB | `files` row: id, kind, size, sha256, mime, uploaded_by, created_at |
| Download | API | Permission check → audit (agreements) → stream with `Content-Disposition`; agreements `Cache-Control: no-store`, photos `private, max-age=86400` |

### 6.4 Agreement scanner (CR-001, FR-DOC-004 to -010)

Runs **entirely in the browser**; the server only ever sees the finished PDF.

```mermaid
flowchart LR
    cam["Camera viewfinder<br/>getUserMedia (rear camera)<br/>or file picker"] --> cap["Capture frame<br/>→ canvas"]
    cap --> det["Detect paper<br/>OpenCV.js (jscanify's method)<br/>→ 4 corner points"]
    det -->|found| warp["Perspective warp<br/>to A4 ratio"]
    det -->|not found| full["Use full image<br/>+ prompt to adjust"]
    full --> adj
    warp --> rev
    adj["Drag corner handles"] --> warp
    rev["Review page<br/>Retake · Adjust · Delete"] --> filt["Filter<br/>Document / Grey / Colour"]
    filt --> pages["Page list<br/>reorder · add"]
    pages -->|Finish| pdf["pdf-lib<br/>A4 PDF on device"] --> up["Upload as next<br/>agreement version"]
```

- OpenCV.js (`@techstark/opencv-js`, ≈ 10 MB) is loaded with a dynamic `import()` only when the scanner
  opens, then kept for the session (the service worker will cache it once there is one). It is reached through
  `scanner/opencv-entry.ts`: OpenCV's exports include a `then` that resolves to itself, so awaiting its module
  directly never ends.
- Corner detection follows **jscanify's method** (edges → largest four-sided outline → perspective warp), written
  against OpenCV directly: the jscanify package needs native `canvas` (a build step on Windows and in CI) and a
  global `cv` in the browser. (US-17, 2026-11-25.)
- Detection runs on the main thread, **not a Web Worker** as first planned: it runs once per captured photo on an
  800 px copy (about 20 ms on a laptop), while the screen shows "Straightening…", so the viewfinder is never
  live during it. A worker can be added if a real phone misses NFR-PERF-003. (US-17, 2026-11-25.)
- Pages are kept **in memory only** while scanning, not IndexedDB: a failed upload keeps them, and *Finish*
  retries without rescanning (UC-04 7a); leaving the scanner (after a confirmation) drops them. No scan data
  persists after the flow ends.

### 6.5 Internationalisation
react-i18next with namespaces per screen. Language comes from the user profile (not the browser), so
it follows the user across devices. The worker renders emails from the same keys in the recipient's
language. A CI script fails if `en.json` and `zh-CN.json` key sets differ (NFR-LOC-001).

### 6.6 PWA and offline policy
The service worker caches **only** the app shell (HTML, JS, CSS, fonts, icons, OpenCV module). API
responses are never cached (`Cache-Control: no-store`), except photos, which the browser itself may keep for a
day (`private, max-age=86400`; security design §4.5). Offline → a full-screen "You're offline"
banner; no data is available offline (decision Q6, Phase 3).

## 7. Deployment view

```
Windows 11 host (spare PC, BitLocker, CR-005)
├─ Tailscale for Windows (unattended)   tailscale serve: https :443 → http://127.0.0.1:8080
└─ Docker Desktop (WSL2), in the Owner's everyday account (signed in 24/7)
   docker-compose.yml
   ├─ web      image: caddy             127.0.0.1:8080 only; /srv = built PWA; /api/* → api:3000
   ├─ api      build: apps/api          env: DATABASE_URL, SESSION_SECRET, FILES_DIR, TOTP_KEY
   ├─ worker   build: apps/worker       env: DATABASE_URL, SMTP_USER, SMTP_APP_PASSWORD
   ├─ wa       build: apps/wa           profile: whatsapp  (not started unless enabled)
   ├─ db       image: postgres:16       volume: pgdata (no published port)
   └─ backup   build: ops/backup        volumes: pgdata (ro), files (ro), USB drive (e.g. E:\ → /mnt/usb)
   volumes: pgdata, files, wa-session
   secrets: .env (git-ignored) in the Owner's profile
```

- All services: `restart: unless-stopped` (NFR-AVL-001).
- Only Tailscale Serve on the Windows host is reachable from outside, and only from the tailnet; containers
  publish to `127.0.0.1` only, so nothing reaches them from the local network (CR-005).
- Docker Desktop has no supported way to run without a signed-in user, so the Owner's everyday account stays
  signed in 24/7 and Docker Desktop starts at sign-in. After a power cut or restart, UnitKeeper is down until
  the Owner signs in again (ADR-017, R-15). The same account is used for everyday work (R-14).
- **Environments:** `dev` (developer PC, Docker Compose without tailscale, seeded fake data),
  `ci` (GitHub Actions, Postgres service container), `prod` (home server).

## 8. Cross-cutting concerns

| Concern | Approach |
|---|---|
| Logging | Fastify's pino JSON logs; a redaction list removes `idNumber`, `phone`, `password`, `totp`, cookies (NFR-PRIV-004) |
| Errors | One error format `{ error: { code, message, details? } }`; message keys translated on the client |
| Time | Server and DB run in UTC; all business date maths done explicitly in `Asia/Kuala_Lumpur` |
| Money | Integer sen in DB and API; formatted only at the edge |
| IDs | UUIDv7 everywhere (not guessable by counting) |
| Configuration | Environment variables for secrets; `settings` table for business settings editable by Admin |
| Versioning | API under `/api/v1`; app version shown in "More → About" |

## 9. Architecture Decision Records (ADRs)

| ADR | Decision | Status | Rationale (short) | Alternatives rejected |
|---|---|---|---|---|
| ADR-001 | Self-host on home server with Docker Compose | Accepted (D-13; host OS changed by ADR-017) | RM 0, full data control | Free cloud tiers, VPS |
| ADR-002 | React PWA instead of native apps | Accepted (D-06) | One codebase, installable, private | Flutter / Electron |
| ADR-003 | REST + OpenAPI 3.1 generated from Zod | Accepted (Phase 3 Q8) | Teaches HTTP; industry standard; one schema source | tRPC, GraphQL |
| ADR-004 | Server-side sessions, not JWT | Accepted | Instant revocation (FR-AUTH-009/010) | JWT access + refresh tokens |
| ADR-005 | Postgres as job queue (pg-boss) | Accepted | No extra service | Redis + BullMQ |
| ADR-006 | UUIDv7 primary keys | Accepted | Not enumerable; time-ordered for index locality | serial integers, UUIDv4 |
| ADR-007 | Money as integer sen | Accepted | No floating-point errors | numeric/decimal in JS |
| ADR-008 | Rent-period and tenancy status computed, unit status stored | Accepted | Derived data can't drift; unit status has manual states | Store everything |
| ADR-009 | Permission = `can()` function + SQL scope filter on every query | Accepted | Single review point; defence in depth | Per-route ad-hoc checks |
| ADR-010 | Audit log immutability enforced in the database | Accepted | Survives application bugs | App-only enforcement |
| ADR-011 | Image preparation in the browser, normalisation on server with `sharp` | Accepted | Smaller uploads from phones; server still strips metadata. Prebuilt `sharp` cannot decode iPhone HEIC, so HEIC → JPEG happens in the browser | Server-only processing |
| ADR-012 | Scanner fully client-side (OpenCV.js + pdf-lib) | Accepted (CR-001) | Privacy (no raw photos uploaded), no server CPU | Server-side OpenCV |
| ADR-013 | HTTPS via Tailscale Serve (`*.ts.net` certificate), run by Tailscale for Windows on the host (CR-005) | Accepted | Camera API needs a secure context; no domain needed | Self-signed cert (browsers warn, camera blocked) |
| ADR-014 | App-shell-only offline cache | Accepted (Phase 3 Q6) | Lost phone doesn't leak data | Offline data cache |
| ADR-015 | Separate `wa` container behind a Compose profile | Accepted (D-14) | Off unless enabled; failure isolated | WhatsApp inside worker |
| ADR-016 | Node.js 26 LTS (was 22) and TypeScript 6.0 (not 7) | Accepted (Sprint 0, EC-002) | Node 26 entered LTS in Oct 2026 and is supported to Apr 2029. TypeScript 7 (native compiler) is not yet supported by typescript-eslint, which requires < 6.1 | Node 22 (maintenance only), TypeScript 7 |
| ADR-017 | Spare PC keeps Windows 11 Enterprise; Docker Desktop (WSL2) in the Owner's everyday account, signed in 24/7; BitLocker; Tailscale for Windows | Accepted (CR-005) | The Owner still uses the PC every day and wants one account. Docker Desktop is the simplest reliable Docker on Windows, but needs a signed-in user | Ubuntu Server (PC no longer usable normally); separate admin/server accounts with auto sign-in (declined by the Owner); Docker Engine inside WSL2 started by Task Scheduler (reported unreliable) |

## 10. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Approved | 2026-11-21 |
