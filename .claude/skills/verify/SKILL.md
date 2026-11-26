---
name: verify
description: Prove a UnitKeeper change works by running the real app and using the changed feature as an Admin and as an Agent, on phone and desktop sizes, in English and 中文. Use before every commit, after finishing a feature or fix, or when asked to "verify", "check it works" or "test it for real". Passing unit tests is not enough on its own.
---

# Verify a UnitKeeper change by running it

Goal: evidence that the change does what was asked, in the running app. Not "the tests pass", but
"I did X, and saw Y". The full hand-test checklists per story are in `docs/ops/dev-guide.md` §6: use the
rows for the stories the change touches.

## 1. Cheap checks first

The Stop hook runs these when you finish; run them yourself while working:

```
npm run format:check      # ~2 s   (npm run format fixes it)
npm run lint              # ~2 s
npm run typecheck         # ~7 s
npm test -w @unitkeeper/shared   # ~1 s
npm test -w @unitkeeper/web      # ~5 s
npm test -w @unitkeeper/api      # ~30 s, needs the database (step 2)
```

One API test file while working: `npx vitest run src/modules/auth/login.int.test.ts --root apps/api`.

**Before a commit**, run `npm run build`. CI runs the full tests and e2e on every pull request (read them with
`gh pr checks`); run these locally once at the end of each sprint (CLAUDE.md, "Verification"):

```
npm run e2e        # Playwright, phone + desktop; ~4 s if the web app is running, else it starts Vite itself
npm run build      # ~2 s
```

## 2. Start the app

Check each port first (`netstat -ano | grep LISTENING | grep -E ':(3000|5173|5433|8025) '`). The user
often has the API and web app running already: **if a port is taken, use what's running and never stop
a process you didn't start.**

| Step                                     | Command                                                                                                                                           | Ready when                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Docker                                   | Start Docker Desktop. In Git Bash `docker` isn't on PATH: `export PATH="/c/Users/$USER/AppData/Local/Programs/DockerDesktop/resources/bin:$PATH"` | `docker info` answers                                                                 |
| Database + Mailpit                       | `docker compose -f compose.dev.yaml up -d`                                                                                                        | `docker compose -f compose.dev.yaml ps` shows `db … healthy`                          |
| Migrations                               | `npm run db:migrate -w @unitkeeper/api`                                                                                                           | prints `Migrations applied.` (safe to repeat)                                         |
| API (port 3000)                          | `npm run dev:api`                                                                                                                                 | `curl -s http://127.0.0.1:3000/api/v1/health` → `"status":"ok"` and `"database":"ok"` |
| Web (port 5173)                          | `npm run dev:web`                                                                                                                                 | `http://127.0.0.1:5173/` loads the sign-in page                                       |
| Worker (only for the nightly status job) | `npm run dev:worker`                                                                                                                              | prints `unit-status-nightly (start-up catch-up) …`                                    |

Start-up facts from the source:

- The API and worker load the repo-root `.env` themselves (`apps/api/src/env.ts`). The API listens on
  `PORT` (default 3000), bound to 127.0.0.1. Without `DATABASE_URL` it serves only `/health`.
- The API reconnects to the database on its own: started while Docker was down, its health turns
  `"database":"ok"` once the database is up. No restart needed.
- The web app proxies `/api` to 127.0.0.1:3000 (`apps/web/vite.config.ts`); port 5173 is strict.
- The worker exits at once without `DATABASE_URL`, `DATABASE_URL_OWNER`, `SMTP_HOST` or `APP_URL`.
- Tests never touch development data: they use `unitkeeper_test`, migrated by the test setup itself.
  "database unitkeeper_test does not exist" means the Docker volume predates it: see dev guide §4.
- Every email (invitations, resets) lands in Mailpit at http://127.0.0.1:8025.

Starting servers yourself: in Windows PowerShell,
`$p = Start-Process npm.cmd -ArgumentList 'run','dev:api' -PassThru -WindowStyle Hidden`
(use `npm.cmd`, not `npm`; Git Bash's `&` gives the wrong PID).

**When you're done, stop only what you started**: `taskkill /T /F /PID <pid>` (npm.cmd → cmd → node
tree), then check the port is free. Leave the database running unless the user says otherwise.

## 3. Sign in

UnitKeeper has no sign-up; accounts need an invitation and an authenticator app (2FA), so **the user
signs in to their own account, not Claude**. For the checks, Claude uses the development **check accounts**
instead (below).

- Open http://127.0.0.1:5173 in the browser pane. If it shows the sign-in page, ask the user to sign in
  there (bring the pane back with Ctrl+Shift+B if it's hidden). "Trust this device for 30 days" saves them
  the code next time, and the pane keeps the sign-in across sessions.
- Never ask for, type or store their password, code or recovery codes.
- **Calling the API as the signed-in user:** run `fetch()` in the signed-in page (the browser's JavaScript
  tool), so the session cookie is sent without you ever handling it. `GET /api/v1/me` returns `user` and
  `csrfToken`; send the token as the `x-csrf-token` header on every non-GET request (without it: 403).
  Unknown fields in a body get 400.
- **Check accounts (Admin and Agent).** `npm run check-accounts -w @unitkeeper/api` creates Check Admin and
  Check Agent (or renews their password and 2FA secret) and writes them to `data/check-accounts.json`
  (git-ignored). Sign in at **http://localhost:5173**, not 127.0.0.1: the browser keeps separate cookies per
  host, so the user's own session stays signed in. Read the email and password from the file (never repeat them
  in chat); get the current code with `npm run check-accounts -w @unitkeeper/api -- code agent`, type the six
  digits, then press _Verify_ (the code isn't sent on its own). Development only: the script refuses to run in
  production.
- Without a signed-in user you can still check: signed-out pages, `GET /api/v1/health`, and that protected
  endpoints refuse (`GET /api/v1/me` and `GET /api/v1/units` → 401).
- In Git Bash, pass URLs whole (`http://127.0.0.1:5173/api/v1/me`); a bare `/api/...` argument gets
  rewritten into a Windows path.

**Test data.** The development database may be empty. Create what you need through the app or the API
with a `VERIFY-` prefix (e.g. property "VERIFY-Setup Property", unit "VERIFY-1"). There are no delete
endpoints: tell the user what you created; they can remove it with psql or reset the database (dev guide
§4). API quirks: `GET /api/v1/tenancies` needs `?unitId=` or `?renterId=` (400 without); an unknown id
answers 404.

## 4. What to check for each kind of change

Work out from the diff (`git diff`, `git diff --staged`) which areas changed:

| Changed                                                                                                   | Check in the app                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/modules/auth/`, `apps/web/src/routes/Login*`, `PasswordReset*`, `Reenrol*`, `AcceptInvite*` | Sign-in, 2FA, recovery codes, reset (dev guide §6.1–6.4). Wrong inputs show the right message and empty the field                                                                                             |
| `apps/api/src/modules/users/`, `apps/web/src/routes/Users*`                                               | Admin → Users and sessions (§6.6). An Agent typing `/users` is sent Home                                                                                                                                      |
| `apps/api/src/modules/properties/`, `routes/Units*`, `UnitPage*`, `UnitForm*`, `Properties*`, `Search*`   | §6.8, §6.10, §6.11. **As an Agent:** only Vacant and Notice Given units, read-only; a Reserved unit's address gives "does not exist or is no longer available" (a 404, plus `access.denied` in the audit log) |
| `apps/api/src/modules/renters/`, `routes/Renter*`                                                         | §6.12. NRIC shown masked (`******-**-5678`); _Show_ writes `renter.id_revealed`. **As an Agent:** no Renters anywhere; `/renters` sends them Home                                                             |
| `apps/api/src/modules/tenancies/`, `routes/Tenanc*`, `packages/shared/src/rules/dates.ts`                 | §6.13–6.16. Due dates on the 31st clamp to month end; rent shows as `RM 1,800.00`; the unit's status changes as described. **As an Agent:** no Tenancies section                                              |
| `apps/worker/`, `apps/api/src/jobs.ts`                                                                    | Restart the worker; it prints the catch-up line (§6.13 row 97)                                                                                                                                                |
| `apps/web/src/i18n.ts` or any UI text                                                                     | Press 中文: every text changes, including errors (§6.5, §6.7)                                                                                                                                                 |
| Any screen                                                                                                | Phone (375 px, and 320 px for the narrowest) and desktop (1280 px): nothing scrolls sideways; on phones the guide panel becomes a hint card                                                                   |

Every change to data should write an audit entry. Read the newest ones with:
`docker compose -f compose.dev.yaml exec -T db psql -U uk_owner -d unitkeeper -c "select at, action, details from audit_entries order by at desc limit 10;"`
(`-T` because Claude's shell has no terminal.)

Name test data so it's easy to spot and delete later (e.g. a `VERIFY-` prefix on unit numbers and names).

## 5. Report

```
Verified: <what changed>
- Did: <action> → Saw: <result>            (one line per check, say which role and screen size)
- Not checked: <anything you could not run, and why>
Result: PASS | FAIL
```

If something fails: fix it and verify again. After **three** failed rounds on the same problem, stop and
hand over to the user with what you tried and what you saw.

Never claim PASS for something you did not actually run.

## Keep this skill honest

When a bug gets past this skill, add the step that would have caught it here. When a step is slow or
flaky, fix or remove it.
