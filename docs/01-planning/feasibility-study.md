# Feasibility Study — UnitKeeper

| Field | Value |
|---|---|
| Document | Feasibility Study (SDLC Phase 1 — Planning) |
| Version | 1.1 — Approved 2026-11-20; v1.1 applies CR-005 (2026-11-21). Other post-approval changes: see [Change Log](../change-log.md) |
| Date | 2026-11-20 |
| Companion document | [Project Plan](project-plan.md) |

> **Study note — why a feasibility study?** It answers one question: *should we build this, this way?*
> It checks five dimensions — **technical, economic, operational, legal, schedule** (often remembered as
> **TELOS**) — compares realistic alternatives, and ends with a clear go / no-go recommendation and the
> conditions attached to it. A good one changes the plan: this one did (see §4.4 and §7.3).

---

## 1. Executive summary

**Recommendation: GO**, building a custom, self-hosted, bilingual Progressive Web App (Option E), with
four conditions:

1. **Go-live access method** must be decided before go-live (milestone M8): Tailscale's free plan is
   licensed for **non-commercial use only**, which suits the study phase but not a live rental business (§4.4).
2. **WhatsApp stays experimental** and off by default; it must never carry renter personal data (§7.3).
3. **Scope discipline**: the 200-hour budget is tight; "Could" then "Should" items are cut before the
   schedule slips (§8).
4. **Single USB backup is an accepted risk** (R-07), recorded with the Owner's acceptance.

Option E scored **89 / 100** against four alternatives (§3). The only recurring cost is electricity for
the spare PC, estimated at **≈ RM 8–20 / month** (§5).

## 2. Purpose, scope and method

- **Purpose:** decide whether the system described in the Project Plan is worth building, and how.
- **Scope:** the MVP defined in Project Plan §4.1.
- **Method:** requirements interview with the Owner (decision log D-01…D-28), comparison of alternatives
  with a weighted scoring matrix, desk research on Malaysian law and third-party service terms
  (sources in §11), and cost estimates with stated assumptions.

## 3. Alternatives considered

| Option | Description |
|---|---|
| A | Spreadsheet + shared Google Calendar + Google Drive folders |
| B | Off-the-shelf property-management SaaS subscription |
| C | Custom native apps (desktop + mobile) with a central server |
| D | Custom PWA on free cloud tiers (e.g. managed Postgres + storage + static hosting) |
| **E** | **Custom PWA, self-hosted on the Owner's spare PC, private network access** |

### 3.1 Weighted scoring (1 = poor, 5 = excellent; total normalised to 100)

| Criterion | Weight | A | B | C | D | **E** |
|---|---|---|---|---|---|---|
| Cost (RM 0 budget) | 25 | 5 | 2 | 4 | 5 | 4 |
| Fit to requirements (roles, substitutes, bilingual, reminders) | 25 | 2 | 3 | 5 | 4 | 5 |
| Data control & privacy | 20 | 2 | 3 | 4 | 3 | 5 |
| Learning value (project purpose) | 20 | 1 | 1 | 3 | 4 | 5 |
| Ongoing maintenance effort (5 = least) | 10 | 4 | 5 | 1 | 4 | 2 |
| **Score / 100** | | **55** | **51** | **75** | **81** | **89** |

**Why not the others?**
- **A** cannot enforce "agents see only assigned units" or reliably remind per renter.
- **B** costs a monthly fee, rarely supports the substitute-attendee rule or Simplified Chinese, and stores agreements on a vendor's servers.
- **C** means building a server *and* 2+ client apps; an installer does not secure data — authentication does — so the extra work buys no security.
- **D** is a strong runner-up, but free tiers cap storage (agreements + photos grow), some pause inactive projects, and serverless hosting cannot run the always-on WhatsApp worker.

## 4. Technical feasibility — **Feasible**

### 4.1 Technology maturity
Every component in the stack (Project Plan §8) is mature, open-source and widely used in production:
React, Vite, Fastify, PostgreSQL, Drizzle, pg-boss, FullCalendar, react-i18next, Docker (Docker Desktop on Windows 11, CR-005).
No component is experimental **except the Baileys WhatsApp library**, which is unofficial (§7.3).

### 4.2 Requirement-by-requirement check

| Requirement | How it is met | Risk |
|---|---|---|
| Access on mobile and computer | One responsive PWA, installable from the browser on Android, iOS, Windows, macOS | Low |
| Bilingual EN / 简体中文 | react-i18next; per-user preference; CJK-capable fonts | Low |
| Records by unit and by renter | Relational schema: Renter 1-N Tenancy N-1 Unit N-1 Property | Low |
| Rent reminder 7 days before | pg-boss daily job in `Asia/Kuala_Lumpur`; date maths in Postgres; end-of-month fallback | Medium — edge cases need thorough tests |
| Calendar | FullCalendar MIT core (month/week/day/list) with per-event colours | Low |
| Agreements & photos easily accessible | Files on server disk, streamed via API after permission check; images compressed on upload | Low |
| Agent sees only assigned units | Permission checks in API layer on every query + automated permission test suite | Medium — the classic place for security bugs |
| Substitute attendee access | Time-boxed access grant record tied to the viewing | Medium |
| Scalable as units are added | See §4.3 | Low |
| Email reminders | Nodemailer + Gmail SMTP with app password | Low |
| WhatsApp reminders | Baileys in an isolated worker | **High** (§7.3) |

### 4.3 Capacity and scalability estimate

| Item | Assumption | Estimate |
|---|---|---|
| Agreement PDF | ≈ 2 MB | |
| Photos per set | ≈ 30, compressed to ≈ 1 MB each on upload | |
| Storage per tenancy | 1 PDF + 2 photo sets | ≈ 62 MB |
| Portfolio | 50 units, ≈ 1 new tenancy per unit per year | **≈ 3 GB / year** |
| Database rows | Units, tenancies, 12 rent periods/yr, payments, audit log | Well under 1 GB for many years |

A spare PC with a 256 GB SSD holds decades of data at this rate; PostgreSQL comfortably handles millions
of rows. Growth to hundreds of units needs no redesign — only more disk. The practical limit is the
home internet **upload** speed when users download large photo sets remotely; image compression and
thumbnails mitigate this.

### 4.4 Hosting and private access — **important finding**

The server runs on the spare PC, which keeps Windows 11 for everyday use (CR-005): BitLocker full-disk encryption, Docker Desktop (WSL2), Docker Compose.
Users reach it through a private network so the server has **no open ports** to the internet.

| Option | Cost | Commercial use allowed? | Users install | Notes |
|---|---|---|---|---|
| Tailscale Personal (free) | RM 0 | **No — non-commercial only** | Tailscale app | Up to 6 users, unlimited devices (pricing change April 2026). Ideal for the **study/build phase**. |
| Cloudflare Tunnel + Cloudflare Access (Zero Trust free plan) | Domain only, ≈ RM 40–60 / year | Yes (verify current terms) | Nothing | Email one-time-code gate before the app's own login. TLS terminates at Cloudflare, so Cloudflare can technically see traffic in transit. |
| Tailscale paid plan | Per-user monthly fee | Yes | Tailscale app | Breaks the RM 0 budget. |

**Conclusion:** use Tailscale during development and testing. **Before go-live with a real business**,
switch to Cloudflare Tunnel + Access (needs a domain) or a paid Tailscale plan. The application code is
identical in both cases — only the network layer in front of it changes.

### 4.5 Skills
The Owner chose the stack on merit rather than current skill (D-10). Skill gaps (Linux, Docker, SQL,
React) are the main technical risk to the *schedule*, not to feasibility. Mitigation: Sprint 0 builds a
"walking skeleton" through every layer early, so unknowns surface in week 6, not week 18.

## 5. Economic feasibility — **Feasible**

### 5.1 Costs

| Item | Type | Estimate | Notes |
|---|---|---|---|
| Development effort | One-off | ≈ 200 hours of Owner's time | No cash cost; opportunity cost only |
| Spare PC (server) | One-off | RM 0 | Already owned |
| Electricity for 24/7 server | Recurring | **≈ RM 8–20 / month** | Assumes 25–50 W average draw (18–36 kWh/month) at ≈ RM 0.40–0.60 / kWh all-in; check against your TNB bill |
| USB backup drive (≥ 64 GB) | One-off | RM 0–60 | If not already owned |
| Software, GitHub, CI, Tailscale (study), Gmail | Recurring | RM 0 | Free tiers / open source |
| Spare SIM for WhatsApp (only if enabled) | One-off + top-ups | ≈ RM 10–30 | Prepaid; must stay active |
| Domain for go-live via Cloudflare (if chosen) | Recurring | ≈ RM 40–60 / year | Only at go-live |
| **Total cash, study phase** | | **≈ RM 8–20 / month + ≤ RM 60 once** | |

> The "RM 0 hosting budget" is met for hosting itself, but **electricity is a real recurring cost** and
> go-live may add ≈ RM 50 / year for a domain. These are flagged, not hidden.

### 5.2 Benefits

| Benefit | Type |
|---|---|
| Rent chased on time → fewer late/missed payments and better cash flow | Tangible |
| Minutes, not tens of minutes, to find an agreement or condition photos | Tangible (time) |
| Move-in/move-out photos as evidence in deposit disputes | Tangible (risk reduction) |
| Agents work independently without seeing other units' data | Intangible (control, privacy) |
| Audit trail demonstrates PDPA accountability | Intangible (compliance) |
| Full-stack skills across every SDLC phase | Intangible (Owner's learning — the project's stated purpose) |

**Break-even view:** with no cash development cost and ≈ RM 100–240 / year running cost, avoiding a
single week of late rent on one unit per year, or winning one deposit dispute with photo evidence,
likely covers the annual cost.

## 6. Operational feasibility — **Feasible, with onboarding effort**

### 6.1 PIECES analysis (current situation → with UnitKeeper)

| Dimension | Today | With UnitKeeper |
|---|---|---|
| **P**erformance | Retrieval depends on memory and chat search | ≤ 3 taps to any unit's documents |
| **I**nformation | Scattered, no single source of truth | One database; history by unit and by renter |
| **E**conomics | Late rent costs cash flow | Reminders 7 days ahead + Admin digest |
| **C**ontrol & security | No per-agent restrictions; no record of who saw what | Role-based access, 2FA, audit log |
| **E**fficiency | Manual tracking of every due date | Automated schedule and reminders |
| **S**ervice | Viewing cover is ad hoc | Assigned (red) / attending (blue) recorded and notified |

### 6.2 Adoption considerations
- **Mobile-first use** by agents at viewings → layouts designed for phones first.
- **Bilingual** UI lowers the adoption barrier for Chinese-preferring staff.
- **Onboarding friction:** each user must set up 2FA and (study phase) install Tailscale. A one-page
  bilingual onboarding guide is a Phase 6 deliverable.
- **Operator burden:** the Owner is also the system administrator — monthly OS updates, monthly
  backup restore test, and swapping/checking the USB drive. Estimated ≈ 1–2 hours / month.
- **Availability:** a home server is unavailable during power or internet outages. Acceptable for a
  small portfolio: reminders run daily and catch up after an outage, and records are not time-critical
  by the minute.

## 7. Legal and regulatory feasibility — **Feasible, with obligations**

### 7.1 Personal Data Protection Act 2010 (as amended 2024)
The system processes personal data of renters and prospects (names, NRIC/passport numbers in
agreements, phone numbers, addresses, photos of premises). The Owner's business is the **data controller**
(the 2024 amendment replaced the term "data user" with "data controller").

| PDPA principle | How the design complies |
|---|---|
| General (lawful purpose) | Data collected only for tenancy management and viewings |
| Notice & choice | A bilingual privacy notice given to renters/prospects (template in Phase 2) |
| Disclosure | No sharing outside Admin/assigned Agent; substitutes get limited, time-boxed access |
| Security | 2FA, encryption at rest (BitLocker + encrypted backups), private network, permission tests, audit log |
| Retention | 7-year prompt + manual archive/purge (BR-11) |
| Data integrity | Edit history in audit log; renters can request corrections via Admin |
| Access | Admin can export a renter's data on request |

**2024 amendment points relevant here** (phased in during 2025):
- **Mandatory data breach notification** to the Commissioner, and to affected individuals where significant
  harm is likely — in force from **1 June 2025** per most sources (one source lists 1 April 2025; verify
  against the gazette). → Phase 3 security design must include a **breach response procedure**; the audit
  log is the main evidence source.
- **Data Protection Officer** — required for "large scale" processing; a small portfolio is unlikely to
  qualify, but the Owner should check the Commissioner's DPO guideline thresholds.
- **Data processors** now have their own security duty — relevant if any third party (e.g. an email or
  tunnel provider) processes the data.
- **Cross-border transfer:** the system stores data in Malaysia (home server, local USB). Email via
  Gmail and WhatsApp via Meta transit overseas — hence the rule that **notifications contain no renter
  personal data** (only unit number, due date and amount, with a link into the app).

**Registration:** certain classes of data controllers must register with the Personal Data Protection
Commissioner. The class order covers the real-estate sector (e.g. licensed estate agents and housing
developers). **Action:** confirm whether the Owner's business falls within a registrable class before go-live.

**Agents:** if any "agents" are third parties paid to let units, Malaysian estate-agency law requires them
to be registered; this is a business matter outside the system, noted for completeness.

### 7.2 Software licences
All chosen libraries are permissively licensed (MIT / Apache-2.0 / PostgreSQL licence). FullCalendar's
**premium** views are commercially licensed and are **not** used. No licence fees.

### 7.3 Third-party service terms

| Service | Finding | Consequence |
|---|---|---|
| **WhatsApp via Baileys** | Unofficial client; using it **violates WhatsApp's Terms of Service**; numbers can be banned without warning | Off by default (BR-13); dedicated spare SIM only; messages to internal staff only; no renter personal data in messages; the system never depends on it |
| WhatsApp Cloud API (official alternative) | Meta charges per business-initiated template message; third-party figures for Malaysia utility messages conflict, and Meta announced charging changes from 1 Oct 2026 | Revisit only if Baileys proves unreliable; check Meta's official Malaysia rate card first |
| **Tailscale Personal** | Free for **non-commercial** use; up to 6 users | Study phase only; go-live condition (§4.4) |
| Gmail SMTP | App password required (needs Google 2-Step Verification); daily recipient caps apply (Google documents 2,000/day for Workspace; personal accounts are widely reported at ≈ 500/day) | Ample for reminders + one daily digest |

## 8. Schedule feasibility — **Feasible but tight**

- Budget: **20 weeks × ≈ 10 h = ≈ 200 hours** (Project Plan §11).
- Indicative effort: Phases 1–3 ≈ 50 h · Sprint 0 ≈ 10 h · Sprints 1–6 ≈ 120 h · Testing + deployment ≈ 20 h.
- The Must-have scope fits; Should-haves fit with little slack; WhatsApp (Could) is the first cut.
- **Holiday impact:** Christmas/New Year (weeks 5–6) and Chinese New Year 2027 (early February, Sprint 3).
- **Rule:** if a sprint finishes < 70 % of its planned points, cut the next lowest-priority item rather
  than extending the timeline.

## 9. Risk register

Likelihood (L) and Impact (I): 1 = low, 3 = high. Score = L × I.

| ID | Risk | L | I | Score | Response | Owner decision |
|---|---|---|---|---|---|---|
| R-01 | Scope exceeds 200-hour budget | 3 | 2 | 6 | MoSCoW cut line; sprint burn-down; walking skeleton early | Mitigate |
| R-02 | Home server outage (power, internet, hardware) | 2 | 2 | 4 | Auto-restart containers; reminders catch up; rebuild runbook | Accept |
| R-03 | Unauthorised access (stolen phone, weak password) | 2 | 3 | 6 | Mandatory 2FA, session timeout, private network, Admin can revoke sessions | Mitigate |
| R-04 | Permission bug lets an Agent see unassigned data | 2 | 3 | 6 | Central permission layer + automated permission test suite (Definition of Done) | Mitigate |
| R-05 | Due-date edge-case bug (29th–31st, leap year, time zone) | 2 | 2 | 4 | Dedicated unit tests; Postgres date maths; fixed `Asia/Kuala_Lumpur` zone | Mitigate |
| R-06 | Disk failure on server | 2 | 3 | 6 | Nightly restic backup to USB; monthly restore test | Mitigate |
| **R-07** | **Fire/flood/theft/ransomware destroys server and the single USB backup together** | 1 | 3 | 3 | Owner declined an off-site copy | **Accepted 2026-11-20** |
| R-08 | WhatsApp number banned / Baileys breaks | 3 | 1 | 3 | Off by default; isolated worker; email + in-app unaffected | Accept |
| R-09 | Reminder emails land in spam | 2 | 2 | 4 | Plain, consistent sender; users whitelist sender; in-app always shows reminders | Mitigate |
| R-10 | Tailscale free plan used commercially at go-live | 2 | 2 | 4 | Decide go-live access (Cloudflare or paid) before M8 | Mitigate |
| R-11 | PDPA breach-notification or registration obligation missed | 1 | 3 | 3 | Breach procedure in Phase 3; registration check before go-live | Mitigate |
| R-12 | Learning curve (Linux, Docker, SQL) delays Sprint 0–1 | 3 | 2 | 6 | Front-load unknowns; buffer; time-box research | Mitigate |
| R-13 | Spare PC hardware is older than expected (no SSD, < 8 GB RAM) | 1 | 2 | 2 | Verify specs in Sprint 0; cheap SSD upgrade if needed | Mitigate |
| R-14 | Renter data sits in the same Windows account used for everyday browsing and downloads (CR-005, one account by Owner's choice) | 2 | 3 | 6 | Windows Security and User Account Control on, Windows and browser kept updated, strong Windows password, BitLocker; the app's own 2FA and permissions still protect access through UnitKeeper | **Accepted 2026-11-21** |
| R-15 | Docker Desktop needs a signed-in user, so after a power cut or restart UnitKeeper stays down until the Owner signs in (CR-005) | 2 | 2 | 4 | No automatic update restarts while signed in; optional Remote Desktop over Tailscale to sign in from elsewhere; the daily reminder run catches up once the stack is back (FR-NOT-013) | **Accepted 2026-11-21** |

## 10. Conclusion

UnitKeeper is **technically, economically, operationally, legally and schedule feasible** as Option E.
Proceed to **Phase 2 — Requirements** after the Owner signs off this study and the Project Plan, with
the four conditions in §1 recorded as go-live gates.

**Items carried into Phase 2:** confirm assumptions A1–A7 (Project Plan §17), draft the bilingual privacy
notice, and define notification message templates containing no renter personal data.

## 11. Sources (accessed 2026-11-20)

- Baker McKenzie — [Malaysia: Personal Data Protection (Amendment) Act 2024 to come into force](https://insightplus.bakermckenzie.com/bm/data-technology/malaysia-personal-data-protection-amendment-act-2024-to-come-into-force)
- Data Protection Report — [New horizons in data protection: Malaysia's PDP (Amendment) Act 2024](https://www.dataprotectionreport.com/2025/01/new-horizons-in-data-protection-malaysias-personal-data-protection-amendment-act-2024/)
- DFDL — [Malaysia: Implementation of the PDP (Amendment) Act 2024](https://www.dfdl.com/insights/legal-and-tax-updates/malaysia-implementation-of-the-personal-data-protection-amendment-act-2024/)
- Rajah & Tann — [Dates of coming into operation of the PDP (Amendment) Act 2024](https://www.rajahtannasia.com/?p=161886)
- Tailscale — [Pricing](https://tailscale.com/pricing/) · [Pricing v4 announcement (April 2026)](https://tailscale.com/blog/pricing-v4) · [Free plans](https://tailscale.com/docs/account/manage-plans/free-plans-discounts.md)
- Meta — [Pricing on the WhatsApp Business Platform](https://developers.facebook.com/docs/whatsapp/pricing)
- respond.io — [WhatsApp API pricing Malaysia](https://respond.io/blog/whatsapp-api-pricing-malaysia)
- Nodemailer — [Using Gmail](https://nodemailer.com/usage/using-gmail)
- Google — [Gmail sending limits in Google Workspace](https://support.google.com/a/answer/166852)

## 12. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Go with conditions (§1) | 2026-11-20 |
