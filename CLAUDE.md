# UnitKeeper

Private, bilingual property management app (npm workspaces: `apps/api`, `apps/web`, `apps/worker`,
`packages/shared`). How to run, reset and test everything: `docs/ops/dev-guide.md`. Review rules:
`REVIEW.md`.

## Verification

Checks are tiered by cost (agreed 2026-11-24): cheap ones on every change, the full suite on every PR (in
CI), the expensive ones once per sprint.

### Every change (before saying it is done)

1. `npm run format:check`, `npm run lint`, `npm run typecheck`, and the tests related to what changed:
   `npm test -w @unitkeeper/<shared|web|api> -- --changed` (the API tests need the database). The Stop hook
   runs these when you finish.
2. Tests for the new behaviour, named with their test-plan ID. Show each new test can fail (break the code
   once, see it fail) only for risky logic: money, dates, permissions, what Agents must never see.

### Every PR

3. Before committing: `npm run build`, then `/code-review` at **medium** effort on the diff; fix or answer
   each finding.
4. The full test suite and e2e run in GitHub Actions on the PR; read the result with `gh pr checks` instead
   of running them locally. Merge only when they pass.
5. A short look in the running app only when the change is something you can see (one screen, one size).

### End of each sprint

6. Run the `verify` skill across the sprint's features: as an Admin and as an Agent, at phone and desktop
   sizes, in English and 中文. Report what you did and what you saw.
7. `/code-review` at **high** effort over the sprint's changes, and a UI audit if screens changed.
8. Run everything locally once: all workspaces' tests, `npm run e2e`, `npm run build`.

Never say something works unless you ran it. Say what you could not check, and which tier it waits for.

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

### When unsure

If you are unsure about something that matters (a requirement, a design choice that is costly to undo), you may use
the `grilling` skill to work it out with the user. Use it when suitable, not for every minor detail; for small things,
pick a sensible default and say so.

### Rules learned in this project

Merge only after gh pr checks is all green. (Mistake: merged PR #9 before CI finished. That became a rule to run gh pr checks)
Don't reformat merged migration snapshots. (Mistake: The AI rewrote 10 old migration files.)
<!-- One line each, newest last. -->
