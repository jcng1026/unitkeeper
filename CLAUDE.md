# UnitKeeper

Private, bilingual property management app (npm workspaces: `apps/api`, `apps/web`, `apps/worker`,
`packages/shared`). How to run, reset and test everything: `docs/ops/dev-guide.md`. Review rules:
`REVIEW.md`.

## Verification

### Before saying a change is done

1. The checks: `npm run format:check`, `npm run lint`, `npm run typecheck`, and the tests of the workspaces
   you touched (`npm test -w @unitkeeper/shared`, `… /web`, `… /api`; the API tests need the database).
   The Stop hook runs the relevant ones when you finish.
2. Run the `verify` skill: use the changed feature in the running app, as an Admin and, where it matters,
   as an Agent, at phone and desktop sizes. Report what you did and what you saw.
3. Before committing: `npm run e2e` and `npm run build`, then `/code-review` on the diff; fix or answer each
   finding.

Never say something works unless you ran it. Say what you could not check.

### When something fails

- Fix the root cause. Don't skip, weaken or delete tests, and don't add sleeps or retries to make a test
  pass. Tests move time with the fake clock, not by waiting.
- After **three** failed attempts at the same problem, stop and hand over: what you tried, what you saw,
  what you think the cause is.
- A flaky test: find why. If the cause can't be found, ask before deleting it, and record why in the
  commit message.

### Writing tests

- Prefer tests against the real database (the `*.int.test.ts` files) over mocks.
- For parsers, formatters, date and money maths (`packages/shared`): add property tests (`property-tests`
  skill).
- For a rule computed in two places (see `REVIEW.md`, "Rules implemented in two places"): add a
  differential test (`differential-test` skill).
- Name tests with their test-plan ID (`TC-…`) so the traceability matrix can point to them.

### Turning mistakes into rules

When you get the same thing wrong twice, or the user corrects the same thing twice, propose a one-line rule
for this file (how to work) or for `REVIEW.md` (what to check in a diff), and add it once the user agrees.
Every few weeks, remove rules that no longer earn their place.

### Rules learned in this project

<!-- One line each, newest last. -->
