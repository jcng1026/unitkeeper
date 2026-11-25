# UnitKeeper

Private, bilingual (English / 简体中文) property management web app for whole rental units in Malaysia. Admins
keep the portfolio, renters, tenancies, rent schedules and deposits; Agents bring customers to viewings and see
only the units that are available. Agreements (with an in-app scanner), condition photos, rent reminders, a
calendar and viewing requests follow in the next sprints.

Built as an end-to-end SDLC study project. Each phase's "what a full-stack developer does here" guide is
in [Project Plan §7.1](docs/01-planning/project-plan.md).

## What works today

| Area | Done |
|---|---|
| Accounts | Invitations, sign-in with 2FA and recovery codes, password reset, trusted devices, users and sessions, audit log (Sprint 1) |
| Portfolio | Properties and units, statuses and their history, search, filters; Agents see only Vacant and Notice Given units (Sprint 2, CR-006) |
| Renters | Records with the IC or passport masked (optional since CR-007), duplicate warnings (US-11, CR-007) |
| Tenancies | New tenancies with their rent schedule, existing tenants with "rent paid up to", move-out, renewal, rent changes, deposits and refunds, units turning Occupied and Vacant by themselves (US-12 to US-15) |
| Housekeeping | Delete a property, unit, renter or tenancy entered by mistake (CR-008) |
| Documents and photos | Agreement PDFs with versions, served only after a permission check (US-16); scanning a paper agreement into one A4 PDF on the phone (US-17, CR-001); move-in and move-out condition photos with GPS removed (US-18); unit photos that Agents see for viewings (US-19) |
| Layout | Units list with filters and groups by property, unit and tenancy pages as in the [layout plan](https://www.figma.com/design/zTz5TsgMBDt9V6BQzVguR8) (CR-009); the unit page shows who lives there, the agreement and photos (US-10) |

Sprint 3 is built; its end-of-sprint check (both roles, phone and desktop, EN and 中文) is next. After that:
payments, reminders, the calendar, viewings and the dashboard (Sprints 4–6).

## SDLC documents

| Phase | Document | Status |
|---|---|---|
| 1. Planning | [Project Plan](docs/01-planning/project-plan.md) | Approved v1.4 (CR-004, CR-005) |
| 1. Planning | [Feasibility Study](docs/01-planning/feasibility-study.md) | Approved v1.1 (CR-005) |
| 2. Requirements | [Software Requirements Specification](docs/02-requirements/srs.md) | Approved v1.3; changed since by CR-006 to CR-008 |
| 2. Requirements | [User Stories](docs/02-requirements/user-stories.md) | Approved v1.0; changed since by CR-006 to CR-008 |
| 2. Requirements | [Use Cases & State Models](docs/02-requirements/use-cases.md) | Approved v1.0; changed since by CR-006 |
| 2. Requirements | [Traceability Matrix](docs/02-requirements/traceability.md) | Approved v1.1 (test IDs added); kept up to date per story |
| 3. Design | [Architecture](docs/03-design/architecture.md) | Approved v1.0 |
| 3. Design | [Database Design](docs/03-design/database.md) · [schema.sql](docs/03-design/schema.sql) | Approved v1.0; kept up to date per story |
| 3. Design | [API Design](docs/03-design/api.md) · [openapi.yaml](docs/03-design/openapi.yaml) | Approved v1.0; kept up to date per story |
| 3. Design | [Clickable prototype](docs/03-design/wireframes/index.html) | Approved v1.0 |
| 3. Design | [Layout plan (Figma)](https://www.figma.com/design/zTz5TsgMBDt9V6BQzVguR8): Units, unit and tenancy pages, Home | Approved 2026-11-24 (CR-009) |
| 3. Design | [Brand — house-key logo](docs/03-design/brand/README.md) | Approved v1.0 |
| 3. Design | [Security Design](docs/03-design/security-design.md) | Approved v1.0 |
| 3. Design | [Test Plan](docs/03-design/test-plan.md) | Approved v1.0 |
| — | [Change Log](docs/change-log.md) | Ongoing (CR-001 to CR-008) |
| 4. Implementation | Sprint 0 — walking skeleton (`apps/`, `packages/`) | Done |
| 4. Implementation | Sprint 1 — accounts, sign-in, 2FA, audit log | Done |
| 4. Implementation | Sprint 2 — properties, units, statuses, renters, tenancies (US-06, US-08 to US-12) | Done |
| 4. Implementation | Sprint 3 — existing tenants, move-out and renewal, deposits (US-13 to US-15), CR-007, CR-008 | In progress |
| 4. Implementation | [Developer guide — run, reset, test (all commands)](docs/ops/dev-guide.md) | Current |
| 4. Implementation | [Server runbook 1 — preparing the spare PC (Windows)](docs/ops/server-runbook.md) | Done 2026-11-21 |
| 4. Implementation | [How Claude works here](CLAUDE.md) · [what to check in a diff](REVIEW.md) | Current |

## Development

Requirements: **Node.js 26** (see `.nvmrc`), npm 11 and Docker Desktop. First time: copy `.env.example` to `.env`,
change the passwords and generate the two keys.

**The full list of commands, how to start over with an empty database, and the step-by-step hand-test
checklist are in the [Developer guide](docs/ops/dev-guide.md).** The summary:

```powershell
npm ci                      # install all workspaces
docker compose -f compose.dev.yaml up -d   # PostgreSQL 16 on 127.0.0.1:5433, Mailpit inbox on http://127.0.0.1:8025
npm run db:migrate -w @unitkeeper/api    # apply database migrations
npm run create-admin -w @unitkeeper/api -- --email you@example.com --name "Your Name"   # first Admin, once
npm run dev:api             # API on http://127.0.0.1:3000/api/v1/health
npm run dev:web             # web app on http://127.0.0.1:5173 (proxies /api to the API)
npm run dev:worker          # nightly jobs (unit status at 00:00 Malaysia time); catches up once at start
npm run check               # lint, format check, type check, all tests (the API tests need the database)
npm test -w @unitkeeper/web -- --changed   # only the tests related to what you changed
npm run e2e                 # Playwright, phone + desktop (first run: npx playwright install chromium)
npm run build               # production build
```

To try it on a phone (needed for the camera), see [Developer guide §9](docs/ops/dev-guide.md): HTTPS through
Tailscale Serve.

Checks are tiered by cost ([CLAUDE.md](CLAUDE.md), "Verification"): format, lint, typecheck and the related tests on
every change; the full suite and e2e in GitHub Actions on every pull request; the hand-test sweep, a deep code
review and a full local run at the end of each sprint.

| Folder | What it is |
|---|---|
| `apps/web` | React + Vite PWA (EN / 简体中文) |
| `apps/api` | Fastify REST API, PostgreSQL through Drizzle |
| `apps/worker` | Background jobs (nightly unit status; reminders, digest and email to come) |
| `packages/shared` | Rules and formatting used by all three, e.g. rent due dates, rent per month, permissions |
| `docs/` | The SDLC documents above, the developer guide and the server runbook |
