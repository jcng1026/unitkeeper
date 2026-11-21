# UnitKeeper

Private, bilingual (English / 简体中文) property management web app for whole rental units in Malaysia:
tenancy records by unit and by renter, agreements (with an in-app scanner) and condition photos, rent
reminders, calendar, and viewing reservations — with Admin and Agent roles.

Built as an end-to-end SDLC study project. Each phase's "what a full-stack developer does here" guide is
in [Project Plan §7.1](docs/01-planning/project-plan.md).

## SDLC documents

| Phase | Document | Status |
|---|---|---|
| 1. Planning | [Project Plan](docs/01-planning/project-plan.md) | Approved v1.4 (CR-004, CR-005) |
| 1. Planning | [Feasibility Study](docs/01-planning/feasibility-study.md) | Approved v1.1 (CR-005) |
| 2. Requirements | [Software Requirements Specification](docs/02-requirements/srs.md) | Approved v1.3 (CR-003, CR-004, CR-005) |
| 2. Requirements | [User Stories](docs/02-requirements/user-stories.md) | Approved v1.0 |
| 2. Requirements | [Use Cases & State Models](docs/02-requirements/use-cases.md) | Approved v1.0 |
| 2. Requirements | [Traceability Matrix](docs/02-requirements/traceability.md) | Approved v1.1 (test IDs added) |
| 3. Design | [Architecture](docs/03-design/architecture.md) | Approved v1.0 |
| 3. Design | [Database Design](docs/03-design/database.md) · [schema.sql](docs/03-design/schema.sql) | Approved v1.0 |
| 3. Design | [API Design](docs/03-design/api.md) · [openapi.yaml](docs/03-design/openapi.yaml) | Approved v1.0 |
| 3. Design | [Clickable prototype](docs/03-design/wireframes/index.html) | Approved v1.0 |
| 3. Design | [Brand — house-key logo](docs/03-design/brand/README.md) | Approved v1.0 |
| 3. Design | [Security Design](docs/03-design/security-design.md) | Approved v1.0 |
| 3. Design | [Test Plan](docs/03-design/test-plan.md) | Approved v1.0 |
| — | [Change Log](docs/change-log.md) | Ongoing |
| 4. Implementation | Sprint 0 — walking skeleton (`apps/`, `packages/`) | Done |
| 4. Implementation | Sprint 1 — accounts, sign-in, 2FA, audit log | In progress |
| 4. Implementation | [Developer guide — run, reset, test (all commands)](docs/ops/dev-guide.md) | Current |
| 4. Implementation | [Server runbook 1 — preparing the spare PC (Windows)](docs/ops/server-runbook.md) | Done 2026-11-21 |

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
npm run check               # lint, format check, type check, unit tests
npm run e2e                 # Playwright, phone + desktop (first run: npx playwright install chromium)
```

| Folder | What it is |
|---|---|
| `apps/web` | React + Vite PWA (EN / 简体中文) |
| `apps/api` | Fastify REST API |
| `apps/worker` | Background jobs (reminders, digest, email) |
| `packages/shared` | Rules and formatting used by all three, e.g. rent due dates |
