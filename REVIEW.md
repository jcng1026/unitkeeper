# Review guide

What a reviewer (Claude Code Review, `/code-review`, or a person) should focus on in UnitKeeper.
Every line is something a reviewer would otherwise miss. Code Review reads this file from the base branch,
so a pull request cannot change its own rules.

## Always flag

- **Correctness over style.** Logic errors, wrong edge cases, off-by-one, time zones, rounding. Formatting
  is Prettier's job: don't comment on it.
- **Permissions** (`docs/03-design/security-design.md` §4.3).
  - Every new route is guarded before any query: `requireAdmin` (`apps/api/src/auth/session.ts`) or
    `can(role, action)` from `packages/shared/src/rules/permissions.ts`. Hiding a button in the web app is
    not protection.
  - Every unit query goes through `unitScope(viewer)` (`apps/api/src/modules/properties/service.ts`), so
    an Agent only reaches Vacant and Notice Given units (CR-006).
  - Renters, tenancies and rent are Admin-only.
  - A denial answers **404** and writes `access.denied` to the audit log; never 403, never a hint that the
    record exists.
  - Agent responses must not contain fields an Agent may not see (agreement file IDs, full ID numbers),
    even ones the UI ignores.
- **Audit.** Every create, update and delete writes an `audit_entries` row in the same transaction, with
  only the changed fields (`apps/api/src/audit/`). The table is append-only: no update or delete of audit
  rows.
- **Personal data.** NRIC/passport numbers are masked in every response except the reveal endpoint, which
  is audited (`renter.id_revealed`). New log fields that could hold an ID number, phone, password, code or
  cookie are added to the logger's `redact` list in `apps/api/src/app.ts`.
- **CSRF and sessions.** Non-GET routes need the `X-CSRF-Token` check. API responses keep
  `Cache-Control: no-store`.
- **Input.** Every route validates body, params and query with the Zod schemas in
  `packages/shared/src/schemas/` (`z.strictObject`, so unknown fields are rejected). SQL only
  through Drizzle or tagged templates, never string concatenation. `dangerouslySetInnerHTML` is banned
  (ESLint enforces it in the web app).
- **Migrations.** Generated with `npm run db:generate -w @unitkeeper/api -- --name …` after a change in
  `apps/api/src/db/schema/`, never hand-written, and never edited once merged.
- **Tests match the change.** New behaviour has a test that fails without it, named with its test-plan ID
  (e.g. `TC-ACL-004 …`) so `docs/02-requirements/traceability.md` can point to it. Tests are not skipped,
  weakened or deleted to get green, and have no sleeps (time moves with the fake clock in
  `apps/api/src/test/helpers.ts`).
- **Docs that move together.** A changed command, environment variable or setup step updates
  `docs/ops/dev-guide.md` (and `.env.example`) in the same pull request; a new story adds its hand-test rows
  to dev guide §6.

## Project rules

- **Money is integer sen** (ADR-007): `_sen` columns and fields, no floats, no `numeric` in JS. Format
  only at the edge with `formatRM` (`packages/shared/src/format.ts`); parse input with `parseRM`.
- **Dates are ISO strings, never `Date` objects, in the rules** (`packages/shared/src/rules/dates.ts`).
  "Today" is the Malaysia business date from `businessDate()` and is passed in; server and database run in
  UTC. A `new Date()` in business logic is a bug.
- **Both languages.** Every user-facing string, including errors and emails, exists in English and 简体中文
  (`apps/web/src/i18n.ts`, `apps/api/src/mail/templates.ts`). Language comes from the user's profile, not
  the browser.
- **Phone first.** Screens work at 320–375 px wide without sideways scrolling.

### Rules implemented in two places: they must change together

- A tenancy's **end date**: the generated column `tenancies.end_date` in
  `apps/api/src/db/schema/tenancies.ts` (`start_date + make_interval(months => …) - 1 day`) and `endDate()`
  in `packages/shared/src/rules/dates.ts`, which the tenancy form uses for its "Ends …" preview.
- The **rent anchor day**: the generated column `tenancies.anchor_day` and the anchor `rentPeriods()` takes
  from the start date.
- **Who may do what**: the permission matrix in `packages/shared` is used by the API (the real check) and
  by the web app (hiding buttons). A new action needs both.

## Don't flag

- Pre-existing issues in lines the change didn't touch (mention at most once, as pre-existing).
- Personal style preferences that ESLint and Prettier don't enforce.
- Anything listed under "Known issues" below, unless the change makes it worse.
- Features marked "Not yet possible, by design" in dev guide §6.16 (viewings, payments, agreements and
  photos come in later sprints).

## Known issues

- None known when this file was written (2026-11-23): lint, format check, type check and all 211 tests
  passed on `3194c60`.

## Rules added after misses

<!-- When a bug gets past review, add one line here: the pattern, and how to spot it in a diff. -->
