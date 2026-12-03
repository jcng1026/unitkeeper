# Developer Guide — running, resetting and testing UnitKeeper on the development PC

| Field | Value |
|---|---|
| Purpose | Every command needed to run UnitKeeper locally, start over with a clean database, and test it by hand and automatically |
| Machine | The development PC (Windows 11, PowerShell 5.1), **not** the server. The server has its own [runbook](server-runbook.md) |
| Status | Sprint 1 complete (US-01 to US-05). Sprint 2 in progress: properties and units (US-06), unit status by hand with history (US-09), and CR-006: Agents see available units only, read-only, with search and filters (US-08); renters, Admin-only (US-11); tenancies and the nightly status job (US-12); the unit page's "now" card (US-10). Sprint 3 in progress: existing tenants (US-13); close, renew and change rent (US-14). Assigning agents (US-07) was removed by CR-006 |
| Keep it current | When a command changes or a new one appears, update this page in the same pull request |

> **What a full-stack developer does here:** keeps one page that takes anyone from a fresh clone to a
> working app and a passing test run. If you ever had to work something out that isn't written here, add it:
> the next person to need it is usually you, three months later.

Run every command in PowerShell from the repository folder, `C:\dev\unitkeeper`, unless a step says otherwise.

---

## 1. First-time setup (once per PC)

Needs **Node.js 26** (see `.nvmrc`), npm 11, Git and **Docker Desktop**.

1. Install the packages for all workspaces:

   ```powershell
   npm ci
   ```

2. Create your private settings file. `.env` is git-ignored and must never be committed:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Open `.env` and change `POSTGRES_PASSWORD` and `UK_APP_PASSWORD`, plus the two copies of each inside the
   `DATABASE_URL…` lines.
4. Generate the two keys. Run this **twice**, and paste the first result after `TOTP_KEY=` and the second after
   `SESSION_SECRET=` in `.env`:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

   - `TOTP_KEY` encrypts everyone's 2FA secrets in the database. **If you lose or change it, every user has
     to set up 2FA again.**
   - `SESSION_SECRET` signs the short-lived sign-in cookies. Changing it only interrupts sign-ins in progress.
   - Leave `TRUST_PROXY` empty on the development PC.
5. Install the browser Playwright uses for the end-to-end tests:

   ```powershell
   npx playwright install chromium
   ```

## 2. Every day: start the app

1. **Start Docker Desktop** from the Start menu and wait until it says *Engine running*.
2. Start the database and the Mailpit email inbox:

   ```powershell
   docker compose -f compose.dev.yaml up -d
   ```

   | Service | Address | What it is |
   |---|---|---|
   | PostgreSQL 16 | `127.0.0.1:5433` | Databases `unitkeeper` (development) and `unitkeeper_test` (automated tests only) |
   | Mailpit | http://127.0.0.1:8025 | Catches **every** email the app sends in development: invitations, password resets. Nothing reaches a real inbox |

3. Apply any new database migrations (safe to run every time; it does nothing when up to date):

   ```powershell
   npm run db:migrate -w @unitkeeper/api
   ```

4. Start the API in one terminal, the web app in a second and the background worker in a third. They keep
   running and reload when you save a file:

   ```powershell
   npm run dev:api
   ```

   ```powershell
   npm run dev:web
   ```

   ```powershell
   npm run dev:worker
   ```

   - API: http://127.0.0.1:3000/api/v1/health should answer `"status":"ok"`.
   - Web app: **http://127.0.0.1:5173**
   - Worker: prints `unit-status-nightly (start-up catch-up) for <date>: N move-out(s) settled, N unit(s) now Occupied.` and then waits
     for 00:00 Malaysia time. You only need it for units turning Occupied by themselves (US-12) and for
     reminders and the morning digest (US-22/23/24); the app works without it. The first start creates pg-boss's own tables (schema `pgboss`). It stops at once, saying
     which, without `DATABASE_URL`, `DATABASE_URL_OWNER`, `SMTP_HOST` or `APP_URL` (the link in reminder emails); all
     four are in `.env.example`.

5. To stop: press Ctrl+C in each terminal, then:

   ```powershell
   docker compose -f compose.dev.yaml stop
   ```

## 3. Create the first Admin

UnitKeeper has no public sign-up. The very first Admin is created with a command that prints a one-time
invitation link (valid 72 hours). After that, Admins invite people from inside the app.

```powershell
npm run create-admin -w @unitkeeper/api -- --email you@example.com --name "Your Name"
```

- Add `--lang zh-CN` for a Chinese account.
- Any email address works in development: the link is printed, not emailed.
- It refuses with *"An active Admin already exists"* once an Admin has finished setting up. To start over,
  reset the database (§4).

## 4. Start over with an empty database

This deletes **all development data**: users, sessions and the audit log. The automated-test database is
recreated too. Only ever do this on the development PC.

```powershell
docker compose -f compose.dev.yaml down -v
```

```powershell
docker compose -f compose.dev.yaml up -d
```

```powershell
npm run db:migrate -w @unitkeeper/api
```

Then create the first Admin again (§3). `down -v` removes the database volume. Use plain `down` (without
`-v`) if you only want to stop the containers and keep the data.

Also reset when the automated tests fail with *database "unitkeeper_test" does not exist*: that database is
created only when the volume is new.

## 5. Automated tests

| Command | What it runs | Needs |
|---|---|---|
| `npm run check` | Lint, formatting check, type check, then all unit and database tests (shared, API, web) | Docker running (the API tests use the real PostgreSQL, in `unitkeeper_test`) |
| `npm run e2e` | Playwright in Chromium, phone (Pixel 7) and desktop sizes: the sign-in page, then the main workflow signed in as an Admin and as an Agent | Docker running; starts its own API (port 3100) and web app (5174) |
| `npm run build` | Production build of all workspaces | — |
| `npm audit --audit-level=high` | Known vulnerabilities in dependencies; CI fails on high or critical | — |
| `npm run format` | Fixes formatting (Prettier) when `check` complains about code style | — |

Run one test file while you work on it, for example:

```powershell
npx vitest run src/modules/auth/login.int.test.ts --root apps/api
```

The tests never touch your development data: they use the separate `unitkeeper_test` database and move time
with a fake clock instead of waiting (for example, 72 hours for an invitation to expire).
Only one run of the API tests uses that database at a time: a second run started meanwhile (another terminal,
Claude's end-of-turn checks) prints *Another test run is using this database; waiting for it to finish…* and starts
when the first one ends. Each run starts by emptying `unitkeeper_test`'s tables (only a database whose name ends in
`_test`), so test data never piles up and slows later runs.

GitHub Actions runs `check`, the audit, the build and `e2e` on every pull request, with its own throwaway
database.

### 5.1 End-to-end tests

`npm run e2e` (or with the Playwright window: `npm run e2e -w @unitkeeper/web -- --ui`) runs against its own
database, `unitkeeper_e2e`, and its own servers, so your development data and the servers on 3000 and 5173 are never
touched. Its **setup** project runs first:

1. `npm run e2e:setup -w @unitkeeper/api` creates `unitkeeper_e2e` if your volume predates it, migrates it and
   empties it, then adds two accounts with 2FA set up: E2E Admin and E2E Agent. Their passwords and 2FA secrets go to
   `data/e2e-accounts.json` (git-ignored).
2. It signs each one in through the real sign-in page (password, then the 6-digit code) and saves the session to
   `apps/web/e2e/.auth/` (git-ignored); the other tests reuse those sessions.

Then, each on a phone and a desktop size (they run side by side, each with its own names):

| File | What it goes through |
|---|---|
| `login.spec.ts` | The sign-in page: checks, language, the guide panel or hint card |
| `properties-units.spec.ts` | Add and edit a property (required fields, postcode); units (whole numbers, RM with cents, one number per property, number order); status by hand and its history; every filter, reload and *Clear filters*; unit photos (add, caption, remove); deleting a unit and a property; search. As the Agent: available units only, read-only, Admin pages and a Reserved unit out of reach |
| `renters.spec.ts` | Add a renter (required fields, the NRIC's 12 digits, masked ID), *Show*/*Hide*, the duplicate warning and *Save anyway*, edit (ID kept, passport), a renter without an ID, the renter search and *Search*, adding one from a new tenancy, deleting one. As the Agent: no renters anywhere |
| `workflow.spec.ts` | Renter → property → units → tenancy → first month's payment; a unit and a renter with a tenancy can't be deleted. As the Agent: the Vacant unit only |
| `viewings.spec.ts` | The Agent requests a viewing from a unit page; the Admin approves it from Home; the Agent sees it approved on their Home; the Agent asks to move it and the Admin approves the new time; the Admin finds it on the calendar's day view (US-27, US-38, US-28, US-31) |

The Agent tests check what the Admin tests in the same file added, so run a whole file, not one Agent test alone. Run one e2e run at a time: each run's setup empties `unitkeeper_e2e`, so a second run (a terminal while the
`--ui` window is running) wipes the first one's data.

In the `--ui` window, the list shows one project at first (*phone*): tick *desktop* too under *Filter* → *Projects*
to see both sizes. Running a test runs *setup* before it; if a test still says the `.auth` file is missing, run
`auth.setup.ts` once. Sign-in is limited to 10 tries a minute per address, so running setup over and over within a
minute can be refused for a while.

## 6. Testing by hand

Use your browser on the PC and an authenticator app on your phone (Google Authenticator, Microsoft
Authenticator or similar). The development servers listen only on the PC itself; to use the app on your
phone as well (camera, photos, phone layout), see §9. Start from an empty database (§4) and a fresh
first-Admin link (§3).

Tick each line. If something behaves differently, write down the step number and what you saw.

### 6.1 Invitation and 2FA setup (US-01, US-02)

| # | Do | Expect |
|---|---|---|
| 1 | Open the link from §3 | "Welcome, *your name*", step 1 of 3 |
| 2 | Password `password123456`, same again, Continue | "This password is too common. Choose another." |
| 3 | A password under 12 characters; or two different ones | "Use at least 12 characters" / "The two passwords are different" (nothing is sent) |
| 4 | A good password (12+ characters, e.g. a short sentence) | Step 2: a QR code |
| 5 | Scan the QR code with your phone's authenticator app; or use *Can't scan?* and type the key | An entry *UnitKeeper (your email)* appears in the app |
| 6 | Type the 6 digits from the app, Verify | Step 3: ten recovery codes |
| 7 | *Copy codes*, store them safely; tick *I have saved my recovery codes*; Open UnitKeeper | The button changes to *Copied*, or, if the browser blocks copying, a message asks you to copy them by hand (one click on the list selects all codes). Then "Hello, *your name*" (button disabled until ticked) |
| 8 | Open the invitation link again | "This link was already used or is not valid." |

### 6.2 Sign-in (US-03)

| # | Do | Expect |
|---|---|---|
| 9 | Reload the page | Still signed in |
| 10 | Sign out | Back on the sign-in page |
| 11 | Your email and a wrong password | "Email or password is incorrect…", password box emptied |
| 12 | The right password | Step 2: six code boxes |
| 13 | Type `000000`, Verify | "That code did not work…", boxes emptied, cursor back in the first box |
| 14 | The real code from the app | Home page |
| 15 | Sign out; sign in; on step 2 choose *Use a recovery code* and type one of your codes | Home page |
| 16 | Sign out, sign in again with your password, and try that same recovery code | "That recovery code did not work…" (each works once) |
| 17 | Sign in with *Trust this device for 30 days* ticked; sign out; sign in again | The second time only the password is asked |

### 6.3 Password reset (US-03)

| # | Do | Expect |
|---|---|---|
| 18 | Sign out, *Forgot password*, an email that has **no** account | "If … has an account, a link is on its way" (same answer either way, on purpose); nothing in Mailpit |
| 19 | The same with your email | An email *Reset your UnitKeeper password* in Mailpit (http://127.0.0.1:8025) |
| 20 | Open the link, set a new password | Sign-in page: "Password changed…" |
| 21 | Sign in with the new password | The code **is** asked again: a reset forgets trusted devices |
| 22 | Open the same reset link again | Straight away, without a form: "This reset link can't be used", "…already used or is not valid", and *Ask for a new link* |

### 6.4 Lockout and rate limit (do these last: they lock you out for a while)

| # | Do | Expect |
|---|---|---|
| 23 | 5 wrong passwords in a row, then the right one | "Too many wrong attempts. This account is locked for 15 minutes." |
| 24 | More than 10 sign-in attempts within one minute | "Too many attempts from this device. Wait a minute and try again." The limit counts in fixed one-minute blocks, so it can take a few more than 11 quick tries |

To get back in sooner than 15 minutes during testing, reset the database (§4).

### 6.5 Language and phone size

| # | Do | Expect |
|---|---|---|
| 25 | Press 中文 on each page above | Every text changes, including error messages |
| 26 | F12, then Ctrl+Shift+M, choose an iPhone or Pixel size; also type 320 as the width (the narrowest phones) | Everything fits, no sideways scrolling; the desktop guide panel is replaced by a hint card; step names stay on one line; the setup key wraps only between its 4-letter groups |

### 6.6 Users and sessions (US-04)

You need a second person. Invite one from the screen: any made-up email works, Mailpit catches the
invitation. Complete their setup in a **private window** (Ctrl+Shift+N), so their sign-in doesn't replace
yours, and use the same authenticator app on your phone for both.

| # | Do | Expect |
|---|---|---|
| 27 | As Admin: sidebar *Admin → Users and sessions* (phone: *More → Users and sessions*) | Everyone listed with a status; you are marked "· you" |
| 28 | *Invite someone*: email, name, role *Agent*; *Send invitation* | "Invitation sent to …"; the email in Mailpit; they show as *Invited* |
| 29 | Open that link in the private window and finish setup (§6.1) | Back in your window, after a reload: *Active*, *Sessions: 1* |
| 30 | Open them; under *Active sessions* press *Sign out* | "Signed out on that device"; in the private window the next click goes to the sign-in page |
| 31 | Open yourself; choose *Agent* as your role while you are the only Admin | "UnitKeeper needs at least one active Admin…"; nothing changes |
| 32 | Open them; *Reset two-step verification* | A warning to confirm with the person first; after *Yes, reset*: signed out everywhere |
| 33 | In the private window, sign in as them | After the password: "Set up two-step verification again", a new QR code, then ten new recovery codes. One of their old recovery codes no longer works |
| 34 | Open them; *Deactivate*, then *Yes, deactivate* | Their sign-in now says "Email or password is incorrect"; still listed, as *Deactivated* |
| 35 | *Reactivate* | They can sign in again |
| 36 | Signed in as the Agent, type `/users` in the address bar | Back on Home; no *Admin* section anywhere |

### 6.7 Language preference (US-05)

| # | Do | Expect |
|---|---|---|
| 37 | Signed in, press 中文 in the sidebar (phone: *More → Language*) | Every text changes at once, including the menu |
| 38 | Start typing in a form (e.g. *Invite someone*), then switch language | The labels change; what you typed stays |
| 39 | Reload the page; then sign out and sign in again | Still in the language you chose: it is saved with your account, not in the browser |
| 40 | Sign out, *Forgot password* with your email | The email in Mailpit is in the language you chose |
| 41 | On the sign-in page, press EN or 中文 before signing in | Only that screen changes; after signing in, your saved language applies |

### 6.8 Properties and units (US-06, Admin)

| # | Do | Expect |
|---|---|---|
| 42 | As Admin, open *Units* (sidebar, or the phone's tab bar) with no properties yet | "Add a property first, then add its units", with an *Add property* button |
| 43 | *Add property*: press *Save* with everything empty; then a 4-digit postcode | "Enter the property name", "Enter the address"; then "A postcode has 5 digits" |
| 44 | Fill in name, address, a 5-digit postcode and a state; *Save* | "… added. Add its units next.", and the *Add unit* form with that property chosen |
| 45 | Add a unit with only a unit number | Its page shows the number, the property and *Vacant*; empty details show "—" |
| 46 | Add the same unit number again in that property, in lower case | "This property already has a unit with this number." The same number in **another** property is fine |
| 47 | Asking rent `1,800.50`, bedrooms `three` | "Enter a whole number"; with `3` it saves and the page shows `RM 1,800.50` |
| 48 | Add units `B-12-1`, `B-2-1`, `A-10`, `A-9`; open *Units* | Listed A-9, A-10, B-2-1, B-12-1 (numbers in number order) |
| 49 | Filter by property, then by *Occupied*; reload the page | The list narrows; after reloading the filters are still set; *Clear filters* resets |
| 50 | *Properties* → *Edit* a property; add a city | Saved; the audit log (§7) has `property.updated` with only the changed fields |
| 51 | Signed in as an Agent | *Units* lists only Vacant and Notice Given units (§6.10) |

### 6.9 Assigning agents (US-07) — removed

Removed by CR-006 (rows 52–60 no longer apply): Agents see every available unit, so units are not assigned
to them. This change drops the `unit_assignments` table: run `npm run db:migrate -w @unitkeeper/api` (§2 step 3).

### 6.10 An Agent sees available units only, read-only; search and filters (US-08, CR-006)

As Admin, have one property with at least four units: leave one *Vacant*, set one *Reserved* (§6.11), and give
two of them bedrooms, bathrooms and an asking rent. Invite an Agent (§6.6) and sign in as them in a private
window.

| # | Do | Expect |
|---|---|---|
| 61 | As the Agent, open *Units* | Only Vacant (and Notice Given) units, each row with property, rooms and asking rent; no *Add unit*, no *Properties* |
| 62 | Open one | Details and asking rent; no *Edit unit*, no *Change status*, no *Status history*, no notes |
| 63 | As Admin, copy the address of the *Reserved* unit; paste it in the Agent's window | "This unit does not exist or is no longer available to you." The audit log (§7) has `access.denied` for that unit |
| 64 | As the Agent, type `/units/<id>/edit` of an available unit, then `/units/new` and `/properties` | Sent to Home each time: Admin pages (and the API refuses them anyway) |
| 65 | As the Agent, *Search* (sidebar, or the magnifier on a phone): type part of the Reserved unit's number | "Nothing matches …"; an available unit's number does find it |
| 66 | As Admin, search the same text; then a property name in a different case, and a Chinese property name | Admin finds every unit; case doesn't matter; Chinese matches |
| 67 | As Admin, set an available unit to *Reserved*; in the Agent's window, reload that unit's page | Next request: "not found"; it's gone from their *Units* list |
| 68 | *Units* (Agent or Admin): choose *3+ bedrooms*, then *2+ bathrooms*; type `1,500` in *Rent from RM* and `2000` in *Rent up to RM*, press Enter | The list narrows at each step; units with no rooms or rent recorded drop out once those filters are set; reload keeps every filter; `cheap` in a rent box is outlined red and not applied; *Clear filters* resets all |

### 6.11 Unit status by hand, with history (US-09)

This story adds a database table: run `npm run db:migrate -w @unitkeeper/api` first (§2 step 3). Use a unit
added **after** migrating: older units have no first history line ("Unit added").

| # | Do | Expect |
|---|---|---|
| 69 | As Admin, open a *Vacant* unit | *Change status* offers only *Reserved* and *Unavailable*. *Status history*: "Vacant · Unit added · your name · date and time" |
| 70 | Choose *Reserved*, reason "Booking fee paid"; *Save status* | The badge says Reserved; the history's top line has your name, the time (Malaysia) and "“Booking fee paid”". The form now offers only *Vacant* |
| 71 | Choose *Vacant* with no reason; save | Back to Vacant; a third history line, without a reason |
| 72 | Set *Unavailable*; open the menu again | Only *Vacant* (Unavailable never goes straight to Reserved) |
| 73 | Open the same unit in two windows; in the first set *Reserved*; in the second (not reloaded) choose *Unavailable* and save | "That change isn't possible from the unit's current status…", and the second window now shows Reserved |
| 74 | As an Agent (private window), open the same unit | No *Change status* and no *Status history*: Admin-only (CR-006) |
| 75 | *Units*: filter *Reserved* and the property | Only the reserved units of that property |
| 76 | Audit log (§7): `select at, action, details from audit_entries where action = 'unit.status_changed' order by at desc limit 5;` | One entry per change, with `from`, `to` and the reason |

*Notice Given* starts from *Occupied*, and units become Occupied only from a tenancy (US-12). To try it now on
your **development** database only: in psql (§7) `update units set status = 'occupied' where unit_number = 'B-12-3';`,
reload the unit, set *Notice Given* with reason "Renter leaving end of May", then set it back the same way.

### 6.12 Renters (US-11, Admin only)

This story adds the `renters` table: run `npm run db:migrate -w @unitkeeper/api` first (§2 step 3).

| # | Do | Expect |
|---|---|---|
| 77 | As Admin, *Renters* (sidebar; on a phone, *More*) → *Add renter*; save with nothing filled in | Full name, ID number and phone are marked; nothing is saved |
| 78 | NRIC `90010114567` (11 digits) | "Enter the 12 digits of the NRIC…"; with `900101-14-5678` it saves |
| 79 | After saving | The renter's page: NRIC `******-**-5678`; the list shows the same masked number |
| 80 | *Show*, then *Hide* | `900101-14-5678`, with "Showing the full number is recorded…"; *Hide* masks it again. The audit log (§7) has one `renter.id_revealed` per *Show* |
| 81 | *Add renter* again with phone `+60 12-345 6789` (the same number written differently) | A warning naming the first renter, with a link to open them and "same phone"; nothing saved yet |
| 82 | *Save anyway* | Saved. The audit entry `renter.created` has `duplicateConfirmed: true` |
| 83 | *Edit* the first renter | Every field filled in except the ID number, which is empty with the masked number as a hint ("Leave empty to keep…"); change the employer and save: the NRIC is unchanged |
| 84 | Switch *ID type* to *Passport* without typing a number; save | The ID number is marked; with `a1234567` it saves as `****4567` |
| 85 | *Renters*: type part of a name, a phone number without dashes, then the ID's last 4 | The list narrows each time; *Search* (all of it) shows a *Renters* group too |
| 86 | As an Agent, look for *Renters*; type `/renters` in the address bar | Not in the menu or *More*; the address sends them Home. *Search* never shows renters |

### 6.13 Tenancies and the nightly status job (US-12, Admin only)

This story adds the `tenancies` and `rent_periods` tables: run `npm run db:migrate -w @unitkeeper/api` first
(§2 step 3). You need a renter (§6.12) and a *Vacant* unit with an asking rent.

| # | Do | Expect |
|---|---|---|
| 87 | Open the unit → *Tenancies* → *New tenancy* | The renter search, today's date, 12 months and the unit's asking rent already filled in |
| 88 | *Save tenancy* without choosing a renter | "Choose the renter"; nothing is saved |
| 89 | Find and pick the renter; start date the **31st** of a coming month | Under the rent: "Ends …" (the day before the same date a year on) and the first three due dates, e.g. 31/01, 28/02, 31/03 |
| 90 | *Save tenancy* | The tenancy page: *Upcoming*, the renter (ID masked), and a rent schedule of 12 months, each on the 31st or the month's last day |
| 91 | Back on the unit: its status | Still *Vacant*: the tenancy hasn't started. The unit page lists the tenancy |
| 92 | *New tenancy* again on the same unit, starting inside the first one's dates | "This unit already has a tenancy for some of these dates." Starting the day after its end date is fine |
| 93 | Another unit set to *Unavailable* (§6.11): *New tenancy* | "This unit is Unavailable…" |
| 94 | A *Reserved* unit: *New tenancy* starting **today** | Saved as *Active*; the unit is *Occupied* straight away. Its status history: "Occupied · Automatic", reason "Tenancy started" |
| 95 | The date box: a date before today | A *Rent paid up to* choice appears (existing tenants, §6.15) |
| 96 | The renter's page | *Tenancies* lists them with unit, dates and rent |
| 97 | Nightly job: in psql (§7) move a future tenancy to today, `update tenancies set start_date = (now() at time zone 'Asia/Kuala_Lumpur')::date where id = '<id>';` then start the worker (`npm run dev:worker`) | It prints "1 unit(s) now Occupied"; the unit shows *Occupied* (history: *Automatic*). Start it again: "0 unit(s)" |
| 98 | As an Agent | No *Tenancies* on the unit page; `/units/<id>/tenancies/new` sends them Home |

### 6.14 The unit page (US-10)

Use the units from §6.13: one with a tenancy starting today, one with only a future tenancy, one with none.

| # | Do | Expect |
|---|---|---|
| 99 | On a phone (or a narrow window): *Home* → *Units* → the unit with today's tenancy | Two taps. At the top, under the unit number: "Lives here now", the renter (tap → their page), the dates and rent, and "This month's rent: RM …, due …" |
| 100 | The unit with only a future tenancy | "Next tenancy" with the renter and dates; no "This month" line |
| 101 | A unit with no tenancy | "No tenancy: nobody lives here…" and *New tenancy* |
| 102 | As an Agent, an available unit | No card: the unit's details, asking rent and unit photos only (CR-006) |
| 102a | The unit with today's tenancy, after uploading or scanning its agreement and adding photos (§6.21–6.23) | In the card: "Agreement: Version N · Scanned · Download" (downloads at once) and "Condition photos: Move-in N · Move-out none" |
| 102b | A tenancy with neither | "Agreement: None yet" and "Move-in none · Move-out none"; nothing asks for them |

Rent status for the month joins with payments (US-20, Sprint 4), upcoming viewings with Sprint 5.

### 6.15 Existing tenants (US-13)

No database change. Have a renter and a *Vacant* unit.

| # | Do | Expect |
|---|---|---|
| 103 | *New tenancy*: pick the renter, start date **10/06** of this year (or any date months ago), 12 months | *Rent paid up to* appears: *Nothing paid yet*, then one month per rent due, from June on |
| 104 | *Save tenancy* without choosing | "Choose the last month already paid…"; nothing saved |
| 105 | Choose last month; save | The tenancy is *Active*; months up to last month say "Paid before UnitKeeper" in the rent schedule; this month onwards don't. The unit is *Occupied* at once (history: *Automatic*) |
| 106 | Another unit: a past start with *Nothing paid yet* | Saved; no month says "Paid before UnitKeeper" |
| 107 | On a phone (§9): the same form | The month list is readable and selectable |

### 6.16 Move-out, renewal and rent changes (US-14)

Needs `npm run db:migrate -w @unitkeeper/api` (new `rent_amendments` table). On a tenancy page:

| # | Do | Expect |
|---|---|---|
| 108 | *Record move-out* with a date months ahead | It says how many months will be cancelled; after saving: *Closed*, "Moved out", later months struck through as "Cancelled (moved out)"; the unit stays Occupied until that day |
| 109 | Another tenancy: move-out **today** | The unit is *Vacant* at once (history: *Automatic*, "Renter moved out") |
| 110 | Set a lived-in unit to *Notice Given*; restart the worker | It stays *Notice Given* (fixed: the nightly job used to reset it) |
| 111 | *Renew* | "Starts …" the day after the end; last rent pre-filled; saving opens the new tenancy with a link back; the old one links forward and has no *Renew* any more |
| 112 | *Record move-out* on the renewed one before its end date | "This tenancy has a renewal…" |
| 113 | *Change rent* from month 7 to 1,900 | Months 7 onwards show RM 1,900; *Rent changes* lists it. Then from month 3 to 1,850: months 3–6 RM 1,850, 7+ still RM 1,900 |
| 114 | An existing tenant (§6.15): *Change rent* | Months paid before UnitKeeper aren't offered |

### 6.17 Deposits (US-15, Admin only)

Needs `npm run db:migrate -w @unitkeeper/api` (new `deposits` table). On a tenancy page, under *Deposits*:

| # | Do | Expect |
|---|---|---|
| 115 | *Add deposit*: Security deposit, 3,600, a date, note "2 months"; then Utility deposit, 900, no date | Two separate entries: "Security deposit · RM 3,600.00", "Received … · “2 months”", and "Utility deposit · RM 900.00" |
| 116 | Look over the whole tenancy page | No total, balance or deduction anywhere (BR-09) |
| 117 | *Edit* the security deposit: refunded 3,200, a refund date, note "RM 400 for wall repair" | Under the entry: "Refunded RM 3,200.00 on … · “RM 400 for wall repair”"; audit log: `deposit.updated` with only those three fields |
| 118 | *Edit* the utility deposit: only a refund date, no amount | "Enter the amount refunded (0 if none)…"; with 0 it saves as "Refunded RM 0.00" |
| 119 | A closed tenancy | *Add deposit* and *Edit* still work (refunds come after the move-out) |
| 120 | Press 中文 | 押金, 添加押金, 保证金 / 水电押金, 已退还 … |

### 6.18 Renters without an ID, and adding one from a new tenancy (CR-007)

Needs `npm run db:migrate -w @unitkeeper/api` (migration 0014). Admin only.

| # | Do | Expect |
|---|---|---|
| 121 | *Renters → Add renter* with a name and phone, ID number left empty | Saved; their page shows no ID block and no *Show*; in the list only the phone (no " · " or "—") |
| 122 | *Edit* that renter: type an NRIC that another renter has | The duplicate warning names the other renter, "same ID" |
| 123 | *New tenancy* on a unit: type a start date, then search a name nobody has | "No renter matches …" with *Add as new renter* |
| 124 | Press it | A pop-up with the renter form, the name filled in; Escape or *Cancel* closes it and the form is as it was |
| 125 | Fill in a phone and *Save* | The pop-up closes; the new renter is picked; the start date typed before is still there |
| 126 | Press 中文 and repeat 123 | 添加为新租客; the pop-up title 添加租客 |
| 127 | In the pop-up, type another name with the phone of a renter already recorded; *Save* | "…Use that renter instead…": *Use this renter* picks them and closes the pop-up (no link away from the form) |

### 6.19 Deleting a record entered by mistake (CR-008, Admin only)

At the bottom of a property's or unit's or renter's *Edit* page, and of a tenancy's page.

| # | Do | Expect |
|---|---|---|
| 128 | *Delete property* on one that has units, and confirm | "This property still has units. Delete them first."; nothing deleted |
| 129 | *Delete unit* on a unit with a tenancy | "This unit still has tenancies…" |
| 130 | On the tenancy page of the renter living there today: *Delete tenancy*, then the red *Delete this tenancy* | Back on the unit page: no tenancy, status *Vacant* (history: *Automatic*, "Tenancy deleted") |
| 131 | Now *Delete unit*, then *Delete property* | Each disappears from the lists; the audit log has `unit.deleted`, `property.deleted` |
| 132 | A renter with a tenancy: *Delete renter* | "This renter has tenancies, so their record is kept." |
| 133 | A renter with none: *Delete renter* | Gone from *Renters* and Search; `renter.deleted` in the audit log, without their name |
| 134 | A renewed tenancy: *Delete tenancy* | "This tenancy was renewed. Delete the renewal first." |
| 135 | Press 中文 | 删除单位, 删除租约 …, and the messages translated |

### 6.20 The new layout (CR-009, from the [Figma plan](https://www.figma.com/design/zTz5TsgMBDt9V6BQzVguR8))

As an Admin, on a phone (375 px) and a desktop (1280 px):

| # | Do | Expect |
|---|---|---|
| 136 | Look at the tab bar on a phone | Home · Units · Renters · More; More no longer lists Renters. As an Agent: Home · Units · More |
| 137 | Units on a phone | One row of buttons (Filter, Properties, Add unit), then units grouped under their property with a count |
| 138 | A lived-in unit's row | The renter, then "RM … due …" (or "Moving out …"); an empty one: "Since …", "Asking RM …", rooms. No line ends in "·" |
| 139 | Filter → Status Vacant → *Show N units* | The sheet closes; a "Vacant ×" chip and a 1 on Filter; tapping the chip removes it. Escape also closes the sheet |
| 140 | Units on a desktop | A table: Unit, Status, Renter, Rent, Next due, grouped by property; the filters in one row; a click on a row opens it |
| 141 | An empty unit's page | "Empty since …" with the asking rent and *New tenancy* as the main button; Tenancies has no second *New tenancy* |
| 142 | A lived-in unit's page | "Lives here now" without a coloured stripe; *New tenancy* is a small link on the Tenancies heading; Details lists only what is filled in, plus "Not recorded: …"; on a wide desktop, two columns |
| 143 | A tenancy page | The renter's name is the title; Rent schedule shows 3 months and "Show all N months" |
| 144 | Dark mode: a *Delete …* confirm button | Dark text on the red, easy to read |
| 145 | Press 中文 on these screens | 筛选, 自 … 起, 期望租金 …, 显示全部 … 个月 |

### 6.21 Agreements (US-16, Admin only)

Needs `npm run db:migrate -w @unitkeeper/api` (new `files` and `agreement_versions` tables). Files are stored in
`data/files` in the repo (git-ignored), or wherever `FILES_DIR` in `.env` points. On a tenancy page, under *Agreement*:

| # | Do | Expect |
|---|---|---|
| 146 | *Upload PDF*, choose a signed agreement | "Version 1 · current", your name, today, its size; *Upload PDF* becomes *Upload new version* |
| 147 | *Download* | The PDF downloads as `agreement-v1.pdf`; the audit log has `agreement.viewed` with the version |
| 148 | *Upload new version* with another PDF | Version 2 on top; version 1 still listed and still downloads |
| 149 | Rename a photo to `something.pdf` and upload it | "This file isn't a PDF…"; nothing is added |
| 150 | Choose a PDF over 20 MB | "This file is over 20 MB." at once, nothing is sent |
| 151 | As an Agent, paste a `/api/v1/files/…` address of an agreement | "Not found"; the audit log has `access.denied` |
| 152 | Look in `data/files` | Files under `yyyy/mm/` with random names, not the names you uploaded |

### 6.22 Condition photos (US-18, Admin only)

Needs `npm run db:migrate -w @unitkeeper/api` (new `photo_sets` and `photos` tables). On a tenancy page, under
*Condition photos*:

| # | Do | Expect |
|---|---|---|
| 153 | Look at a tenancy with no photos | Move-in and Move-out both say "Optional. None yet."; nothing else asks for photos |
| 154 | *Add Move-in photos*, choose several photos at once (on an iPhone: from the library, HEIC) | "Adding 1 of N…" counts up; thumbnails appear; "N of 60" |
| 155 | Tap a thumbnail | It opens large; the counter, *Close* and Escape work |
| 156 | Type "Kitchen" as the caption, *Save* | The thumbnail shows "Kitchen" |
| 157 | Add Move-out photos, caption one "kitchen" | *Compare by caption* appears; it shows Kitchen with both photos side by side; uncaptioned photos under "No caption" |
| 158 | Open a photo, *Remove photo*, confirm | It's gone from the set |
| 159 | Download a stored photo (`data/files/yyyy/mm/…jpg`) and look at its properties | At most 2048 px, upright, no camera or GPS details |
| 160 | Rename a PDF to `.jpg` and add it | "This file isn't a photo…"; nothing is added |
| 161 | As an Agent, paste a `/api/v1/files/…` address of a photo | "Not found"; the audit log has `access.denied` |

### 6.23 Agreement scanner (US-17, Admin only)

The camera needs HTTPS on a phone: use the Tailscale address (§9). On a computer without a camera, use *Choose
photos* instead. On a tenancy page, under *Agreement*, *Scan agreement*:

| # | Do | Expect |
|---|---|---|
| 162 | On the phone: allow the camera, photograph page 1 at an angle | "Straightening…", then within about 3 s the page, flat and black-and-white |
| 163 | Photograph white paper on a white table | "The page's edges weren't found…"; *Adjust corners*, drag the four handles, *Apply*: re-straightened |
| 164 | On page 2, *Retake* | The camera opens; the new photo replaces page 2 in place |
| 165 | Add pages until there are 4; in *All pages*, drag page 4 by its grip to the front, open page 3, *Delete page* | 3 pages in the new order |
| 166 | Open page 2, choose *Original colour* | Only page 2 changes |
| 167 | *Finish* | Back on the tenancy page; a new version marked "Scanned"; *Download* gives an A4 PDF with the pages in order |
| 168 | On a laptop without a camera: *Choose photos*, pick 3 JPEG/HEIC files | They go through the same straighten → review → PDF steps |
| 169 | With pages scanned, *Cancel* | "Leave the scanner? … will be lost"; *Keep scanning* stays |

Known limit: leaving through the tab bar, the sidebar or Back drops scanned pages without asking (only *Cancel*
asks). Blocking those needs react-router's data router, which the app doesn't use yet.

### 6.24 Unit photos (US-19)

On a unit page, under *Unit photos*:

| # | Do | Expect |
|---|---|---|
| 170 | As an Admin, *Add photos*, choose a few (HEIC too) | "Adding 1 of N…", then thumbnails and "N of 60" |
| 171 | Tap one, caption it "Living room", *Save*; then *Remove photo* on another | The caption shows on the thumbnail; the removed one is gone |
| 172 | As an Agent, open the same unit while it is Vacant or Notice Given | The photos, read-only: no *Add*, no caption box, no *Remove* |
| 173 | As an Admin, set the unit to Reserved; as the Agent, reload | "Not found"; the audit log has `access.denied` |
| 174 | As an Agent, paste the `/api/v1/files/…` address of a condition photo or agreement | "Not found"; the audit log has `access.denied` |

### 6.25 Payments and rent status (US-20, US-21, Admin only)

Needs `npm run db:migrate -w @unitkeeper/api` (new `payments` table). On a tenancy page, under *Rent schedule*:

| # | Do | Expect |
|---|---|---|
| 175 | Look at a tenancy with a month past its due date and unpaid | That month first, "Overdue · N days" in red; paid months say "Paid"; later ones "Upcoming", or "Due" from 7 days before |
| 176 | Tap the overdue month, *Record payment* | The amount still owed and today's date filled in; the date can't be after today |
| 177 | Choose DuitNow QR, add a reference, *Save payment* | "After this: Paid" before saving; then the month says Paid and lists the payment with your name |
| 178 | On another month, record RM 1,000 of RM 1,800 before its due date | "Partly paid", "RM 1,000.00 of RM 1,800.00 paid"; after the due date it turns Overdue, still showing what was paid |
| 179 | Record RM 18,000 | "That's more than the RM … still owed. Record it anyway?"; *Record anyway* saves it |
| 180 | *Void* a payment, reason "duplicate" | It stays listed, struck through, "Voided by …: duplicate"; the month's status goes back |
| 181 | *Add receipt* with a photo | *Receipt* opens it |
| 182 | Try a rent change from a paid month, or a move-out before a paid month, or deleting the tenancy | Each refused, saying why (void the payment first) |
| 183 | Units list | An overdue unit shows "RM … overdue, N days" |

### 6.26 Notification centre (US-26)

Needs `npm run db:migrate -w @unitkeeper/api` (new `notifications` table). Reminders create notifications from
US-22 on; until then the list is empty unless you add one by hand in psql (dev only), e.g. for Check Admin:
`insert into notifications (id, user_id, kind, for_date, params, link) select gen_random_uuid(), id, 'rent_overdue', current_date, '{"unitNumber":"VERIFY-4","propertyName":"VERIFY","amountSen":180000,"daysOverdue":2}', '/units' from users where email = 'check-admin@unitkeeper.test';`

| # | Do | Expect |
|---|---|---|
| 184 | With no notifications, open the bell (app bar on a phone, sidebar on a desktop) | "No notifications yet…"; no badge |
| 185 | With 3 unread | The bell shows "3"; the list has them newest first, unread ones bold with a dot |
| 186 | Tap one | It opens what it is about; the badge goes to 2 |
| 187 | *Mark all read* | The badge goes away; the button too |
| 188 | Press 中文 | The texts are in Chinese |
| 189 | As an Agent | Only the Agent's own notifications |

### 6.27 Rent reminders (US-22)

Needs `npm run db:migrate -w @unitkeeper/api` (new `notification_deliveries` and `daily_runs` tables) and the
worker (`npm run dev:worker`). From the run time in Settings (09:00 Malaysia time unless changed, §6.29) it makes
today's reminders, and catches up when started later if today's run hasn't finished. Each reminder is in the app;
by email each Admin gets one digest a morning (§6.28, CR-010). Emails land in Mailpit (http://127.0.0.1:8025).

| # | Do | Expect |
|---|---|---|
| 190 | Have a tenancy with a month due in 7 days, one due today and one overdue (unpaid); start the worker after the run time | It prints `daily-reminders (start-up catch-up) for <date>: N rent and N renewal reminder(s) to Admins, N digest(s), N email(s) sent…` |
| 191 | Open the bell as an Admin | "Rent due on …", "Rent due today: …", "Rent overdue N days: …" for those months, and "Today: …" (the digest) |
| 192 | Mailpit | One email per Admin, the digest (§6.28), in each Admin's language; no email per reminder |
| 193 | Stop and start the worker again | Nothing printed for the reminders; no new notifications or emails |
| 194 | Record the overdue month's payment; tomorrow's run | No reminder for it |
| 195 | Enter an existing tenant whose month is due in 3 days | Its "Rent due on …" shows in the bell at once; by email it is in the next morning's digest |
| 196 | Stop Mailpit (`docker compose -f compose.dev.yaml stop mail`), let a digest be made, wait 45 minutes with the worker running | Home shows "Delivery problem: … couldn't be sent after 3 tries"; the reminders are still in the bell. Start Mailpit again after |
| 197 | As an Agent | No rent reminders, no digest, no delivery notice |

To run today's reminders again in development: in psql, `delete from daily_runs where run_date = (now() at time zone 'Asia/Kuala_Lumpur')::date;`
and wait a minute with the worker running (reminders and digests already made today stay: they are once per day).

### 6.28 Renewal reminders and the daily digest (US-24, US-23, CR-010)

The same run as §6.27. Renewal reminders come once per tenancy, from 60 days (Settings) before its end date;
the digest lists what needs attention today.

| # | Do | Expect |
|---|---|---|
| 198 | A tenancy ending within 60 days, not renewed or closed; let today's run happen | The bell: "Tenancy ends on …: <unit>, <property>. Time to talk about renewing." once; not again tomorrow |
| 199 | Renew it (or record a move-out) before the reminder | No renewal reminder |
| 200 | Mailpit, the digest | Subject "UnitKeeper today · …"; sections *Rent due soon*, *Rent overdue*, *Tenancies ending soon*, *Tenancies ended but not closed*, only those with something in them; each line unit, property, amount or date; no renter name, phone or ID; a link to UnitKeeper |
| 201 | An Admin whose language is 中文 | Their digest is in Chinese |
| 202 | A day with nothing owed, ending or ended | No digest, and no "Today: …" in the bell |

### 6.29 Settings (US-34, Admin only)

More → *Settings* on a phone, *Settings* in the sidebar on a desktop.

| # | Do | Expect |
|---|---|---|
| 203 | Open Settings | Daily reminder time 09:00, rent reminder 7 days, renewal reminder 60 days, retention prompt 7 years |
| 204 | Set the time to 08:30 and *Save* | "Settings saved. They apply from the next daily run."; the audit log has `settings.changed` with 09:00 → 08:30 |
| 205 | Tomorrow (or: clear today's `daily_runs` row before 08:30, §6.27) | The run starts at 08:30 |
| 206 | Rent reminder 0 or 30, renewal 10, retention 25, or "2.5" | Each field says the range allowed; nothing is saved |
| 207 | As an Agent, open `/settings` | Sent Home; no Settings in More or the sidebar |
| 208 | Press 中文 | Every label, hint and message in Chinese |

### 6.30 Home (US-33)

From the Figma layout plan, board 7. Sections with nothing in them don't show.

| # | Do | Expect |
|---|---|---|
| 209 | As an Admin with an overdue month, one due in 3 days and one due today | Under the greeting: the day and "3 things need you"; *Rent* lists them oldest first: unit · renter, property · "Overdue N days" / "Due 15 Dec · in 3 days" / "Due today", and the amount. Each opens its tenancy |
| 210 | A tenancy past its end date with no move-out recorded and not renewed | *Needs a decision*: "Ended …, not closed · Record move-out or renew"; opens the tenancy |
| 211 | A renter who moved out the day after a month was due, unpaid | That month stays under *Rent* (and in the digest), though the daily reminders have stopped |
| 212 | The *Units* tiles | Counts of Occupied, Vacant, Notice given, Reserved; each opens Units filtered by it; *All units* opens the list |
| 213 | Nothing owed, nothing to close, no email problems | "nothing needs you today" and *All clear* |
| 214 | A delivery problem (§6.27 row 196) | The warning on Home, counted as one thing; no "Reminder emails: all fine." |
| 215 | Phone (375 px) and desktop (1280 px) | Phone: one column (rent, decisions, units); desktop: decisions left, rent and units right; tiles 2 × 2 on a narrow phone, 4 across otherwise; nothing scrolls sideways |
| 216 | As an Agent | "N units available · … tap to see them" (opens Units) and their unread notifications; no rent, tenancies or renters |
| 217 | Press 中文 | Every heading and line in Chinese |

### 6.31 Viewings: request, approve, three scenarios (US-27, US-38, US-28)

Needs `npm run db:migrate -w @unitkeeper/api` (new `prospects` and `viewings` tables) and, for expiry and the
viewing-day reminder, the worker. Viewing emails go straight away to Mailpit. You need an Agent (check accounts, §7)
and a second Agent for the overlap rows (invite one, §6.6). Moving a viewing, handover, outcomes and "unit no longer
available" come in the next PR.

| # | Do | Expect |
|---|---|---|
| 218 | As an Agent: *Viewings* tab → *Request a viewing*, a Vacant unit, tomorrow 14:00, 45 min, a prospect's name and phone | "Request sent…"; the viewing page says *Requested* and "Waiting for an Admin to approve it"; both Admins get "Viewing request from …" in the bell and by email (unit and time, no prospect) |
| 219 | Same unit and day as the second Agent | Under the date: "14:00–14:45 · Pending request" (no name); requesting 14:00 is still allowed |
| 220 | Leave out the prospect's name or phone | The field says what's missing; nothing is sent |
| 221 | As the first Agent, a second request on another unit overlapping their first | Warned "The person attending already has a viewing …"; *Request anyway* saves it |
| 222 | As an Admin, Home | *Viewing requests (2)* first; the two for the same time as one card: *Approve Tan*, *Approve Lim*, *Decline* |
| 223 | *Approve* one | It turns *Approved*; the other is *Declined* "Another viewing was approved for this time"; both Agents told (bell and email) |
| 224 | As an Agent, try that unit's approved time again | Under the date: "Busy (approved)"; saving says the time is taken |
| 225 | As an Admin, *Book a viewing* for yourself | *Approved* at once; the page shows "<you> (Admin) — Assigned & attending" |
| 226 | As an Admin, book with *Assigned* = Agent Tan, *Attending* = Agent Lim | Tan in red labelled *Assigned*, Lim in blue labelled *Attending*; both told |
| 227 | As an Admin, book a Reserved or Occupied unit | Warned "This unit is …"; *Book anyway* saves it. An Agent can't pick such a unit at all |
| 228 | Decline a request with a reason | The Agent sees *Declined* and the reason |
| 229 | As the Agent, *Withdraw request* on their own request | *Cancelled*; Admins told |
| 230 | A request for later today; let its start time pass with the worker running | It turns *Expired* within a minute; the Agent is told |
| 231 | A viewing approved for today; let today's run happen (§6.27) | Assigned and attending persons get "Viewing today …"; the Admins' digest lists "Viewings today" and "Viewing requests waiting" |
| 232 | As another Agent, open the first Agent's viewing address | "This viewing does not exist or is no longer available." |
| 233 | Unit page | *Viewings* lists the unit's viewings to come (an Agent only their own) and links to booking one |
| 234 | Phone (375 px) and desktop; press 中文 | Nothing scrolls sideways; every label in Chinese |
| 235 | Delete a unit with a request or viewing to come | Refused: cancel them first |

### 6.32 Changing a viewing: move, handover, outcome, duplicate (US-29, US-30, US-38, FR-VIEW-017, FR-AUTH-011)

Continues §6.31 (two Agents). Emails for these go straight away, except "unit no longer available", which the
worker's email job sends within 15 minutes (the bell has it at once).

| # | Do | Expect |
|---|---|---|
| 236 | As the Agent, on their approved viewing: *Ask to move* → 16:00 → *Send request* | A new request opens ("Request sent…"); the original still says *Approved* with "A change to this viewing is waiting for an Admin"; *Ask to move* is gone there until it's decided |
| 237 | As an Admin, Home | The request shows with a *Change* tag; *Approve* → the new time is *Approved*, the old one *Cancelled* ("replaced"); the Agent is told |
| 238 | Or *Decline* it | The original stays as it was |
| 239 | As the Agent: *Ask to hand over* (a note, no list of people); as an Admin: *Approve* on it → choose the other Agent | The Agent never sees who else there is; approving needs a person; on approval both Agents are told, and the other Agent opens the viewing with the prospect's contact |
| 240 | As the other Agent (attending, not assigned) | No *Ask to hand over* button; the API answers "Only the person it's assigned to…" |
| 241 | As an Admin: *Change time* or *Hand over* | Done at once (no request); the people on it are told |
| 242 | After a viewing's start time, as the attending person | *How did it go?*: Completed – interested / not interested / No-show / Cancelled / Converted; can be changed later. Before the start: no such section |
| 243 | Record *Converted* | Every Admin gets "<unit>: <Agent>'s prospect wants to rent" (no prospect); the page offers *Set the unit to Reserved* |
| 244 | *Duplicate for another unit* → choose a unit | A new viewing (an Agent's: a request) with the same prospect, starting when the first ends |
| 245 | As an Admin, change a unit with viewings to come to Reserved | "This unit has N viewings to come…" with the list; *Change status anyway* saves; the viewings show "unit no longer available" (still booked) |
| 246 | As the Agent of one of them, open the app | A pop-up "A unit is no longer available" until *Understood*; they still open the unit page (read-only) until their viewing ends, but it's not in their Units list |
| 247 | Deactivate an Agent with a request and an approved viewing (§6.6) | The request is *Cancelled* ("deactivated"); the viewing shows on Admins' Home under *Viewings to reassign*; *Hand over* with new assigned and attending people clears it |
| 248 | Press 中文 | Every new label in Chinese |

### 6.33 Calendar and prospects in search (US-31, US-32, CR-011)

| # | Do | Expect |
|---|---|---|
| 249 | As an Admin on a phone | Tabs: Home, Units, Renters, **Calendar**, More; *Viewings* is under More and linked from the calendar |
| 250 | Calendar, *Month* | Weeks start on Monday; days with events have coloured dots (legend below); tapping a day lists its events: *Rent due*, *Rent overdue*, *Tenancy ends*, *Viewing*, each with its own icon, colour and label |
| 251 | Tap each kind of event | Rent and *Tenancy ends* open the tenancy; a viewing opens the viewing |
| 252 | A viewing with Tan assigned and Lim attending | Tan in red "Assigned", Lim in blue "Attending"; one person: "… — Assigned & attending" |
| 253 | Filter *Agent: Tan*, untick *Rent* and *Renewals* | Only Tan's viewings |
| 254 | *Week* and *List* | The week's days, and the month's days with events, as lists |
| 255 | *Day*, then tap an empty hour, e.g. 14:00 (today or later) | The booking form opens with that day and 14:00 filled in |
| 256 | As an Agent | Their own viewings and requests; other people's as "Busy (approved)" / "Pending request" with the unit, no names; no rent or renewals; no filters |
| 257 | Search "陈" or part of a prospect's phone | A *Prospects* group (name, phone, unit, time), each opening its latest viewing. An Agent finds only the prospects of their own viewings |
| 258 | Press 中文 | Week days, months and every label in Chinese |

Not yet possible, by design: backup alerts and retention prompts on Home, archiving and purging renters, the audit
log and health screens (Sprint 6).

## 7. Useful extras

| Task | Command / place |
|---|---|
| See every email the app sent | http://127.0.0.1:8025 |
| Look inside the development database | `docker compose -f compose.dev.yaml exec db psql -U uk_owner -d unitkeeper`, then e.g. `select email, status, role from users;` and `\q` to leave |
| Read the audit log | In psql: `select at, action, user_id, details from audit_entries order by at desc limit 20;` |
| Run the nightly status job now (instead of waiting for 00:00) | Restart the worker: it catches up on start-up (`npm run dev:worker`) |
| Generate a migration after changing `apps/api/src/db/schema/` | `npm run db:generate -w @unitkeeper/api -- --name what_changed`, then `npm run db:migrate -w @unitkeeper/api` |
| See which containers are running | `docker compose -f compose.dev.yaml ps` |
| Check accounts for the end-of-sprint checks (development only): Check Admin `check-admin@unitkeeper.test` and Check Agent `check-agent@unitkeeper.test` | `npm run check-accounts -w @unitkeeper/api` creates them, or gives them a new password and 2FA secret (their sessions end). The passwords and secrets go only to `data/check-accounts.json` (git-ignored). The current 6-digit code: `npm run check-accounts -w @unitkeeper/api -- code agent` (or `admin`). Sign them in at http://localhost:5173: it keeps its own cookies, so your own sign-in at http://127.0.0.1:5173 stays. Refuses to run in production. |

## 8. When something goes wrong

| Symptom | Cause and fix |
|---|---|
| `failed to connect to the docker API` / `ECONNREFUSED 127.0.0.1:5433` | Docker Desktop isn't running. Start it (§2.1) and wait for *Engine running* |
| API stops at start: *TOTP_KEY and SESSION_SECRET must be set* | Keys missing in `.env` (§1.4) |
| API stops at start: *TOTP_KEY must be 32 random bytes* | The key was cut off when pasting; generate it again |
| Web page says *Can't reach UnitKeeper* | The API terminal isn't running, or crashed: look at its output |
| `create-admin` says *An active Admin already exists* | Expected after the first Admin; reset (§4) to start over |
| Tests fail: *database "unitkeeper_test" does not exist* | Database volume older than the test database; reset (§4) |
| `check` fails on *Code style issues* | `npm run format`, then check again |
| Port 5173 or 3000 already in use | A dev server is still running in another terminal; stop it with Ctrl+C |
| `docker` not found in **Git Bash** (PowerShell is fine) | Git Bash doesn't see the per-user Docker install: `export PATH="/c/Users/$USER/AppData/Local/Programs/DockerDesktop/resources/bin:$PATH"` |
| Authenticator codes always rejected | The phone's clock is off. Turn on automatic date and time on the phone |

## 9. Testing on your phone (HTTPS through Tailscale)

The phone's camera (scanner, photos) only works over HTTPS. Tailscale Serve gives this PC a real HTTPS address
that only devices signed in to **your** tailnet can open. The same set-up serves the app in production
(architecture ADR-013).

Once per phone:

1. Install **Tailscale** from the App Store (iPhone) or Play Store, and sign in with the same account as this PC.
2. On this PC, look up the PC's address (it ends in `.ts.net`; for this PC it is `jayce.tail9afb93.ts.net`):

   ```powershell
   (& "C:\Program Files\Tailscale\tailscale.exe" status --json | ConvertFrom-Json).Self.DNSName
   ```

Each time you want to test on the phone:

1. Start the API and the web app as usual (§2 step 4).
2. Turn on HTTPS for the web app. It stays on until you turn it off, even after a restart:

   ```powershell
   & "C:\Program Files\Tailscale\tailscale.exe" serve --bg 5173
   ```

3. On the phone, with Tailscale connected, open `https://jayce.tail9afb93.ts.net` in Safari and sign in with your
   development account. *Share → Add to Home Screen* makes it open like an app.

To stop sharing the dev app with your tailnet:

```powershell
& "C:\Program Files\Tailscale\tailscale.exe" serve reset
```

| Problem | Fix |
|---|---|
| Phone: "Safari can't connect to the server" | Tailscale on the phone is off, the PC is asleep, or the dev servers aren't running |
| "Blocked request. This host is not allowed." | Restart `npm run dev:web`; `.ts.net` names are allowed in `apps/web/vite.config.ts` |
| Emailed links (invitations, password resets) open `127.0.0.1` | They use `APP_URL` from `.env`: open them on the PC, or set `APP_URL` to the `https://….ts.net` address (and restart the API) while testing on the phone |
