# Security Design — UnitKeeper

| Field | Value |
|---|---|
| Document | Security Design, Threat Model and Breach Response (SDLC Phase 3 — Design) |
| Version | 1.0 — Approved 2026-11-21 (milestone M3) |
| Date | 2026-11-20 |
| Related | [Architecture](architecture.md) · [Database](database.md) · [API](api.md) · [Test Plan](test-plan.md) · SRS §4.1–4.2 |

> **What a full-stack developer does here:** puts on an attacker's hat *before* the code exists.
> For each part of the system you ask "how could someone spoof, tamper, deny, leak, block or escalate
> here?" (that's **STRIDE**), then make sure a control exists for each answer — and a test that proves
> the control works. Security added after the build is expensive and leaky; security designed in is
> mostly just careful defaults. (Full phase guide: Project Plan §7.1.)

---

## 1. What we protect (assets)

| Asset | Why it matters | Where it lives |
|---|---|---|
| Renter personal data (names, NRIC/passport, phones) | PDPA; identity theft risk | `renters` table |
| Tenancy agreements (PDFs) | Contain full personal and financial details | `/data/files` |
| Condition photos, receipts | Personal premises; payment details | `/data/files` |
| User credentials and 2FA secrets | Access to everything above | `users`, `sessions` |
| Audit log | Evidence for disputes and breach investigation | `audit_entries` |
| Backups | A full copy of all of the above | USB drive |
| Gmail app password, WhatsApp session | Could send messages as the business | `.env`, `wa-session` volume |

## 2. Who might attack (threat actors)

| Actor | Likely goal | Realistic? |
|---|---|---|
| Internet attacker scanning for servers | Ransomware, data theft | **Low** — no public ports (§4.6) |
| Someone who finds/steals an agent's phone | Read renter data | **Medium** |
| A curious or departing agent (insider) | See renters, tenancies or rent (never shown to Agents, CR-006), or unavailable units; export data | **Medium** |
| Burglar taking the PC and/or USB drive | Resell hardware; data incidental | **Low–medium** |
| Phishing / password reuse | Take over an account | **Medium** |
| Compromised npm dependency | Run code inside the API | **Low–medium** (industry-wide risk) |
| Owner mistake (e.g. committing `.env`, weak backup password) | — | **Medium** |

## 3. Trust boundaries

```mermaid
flowchart LR
    subgraph U["Untrusted: user devices"]
        P["PWA in browser"]
    end
    subgraph N["Boundary 1: Tailscale (WireGuard) + HTTPS"]
        T["tailscale / Serve"]
    end
    subgraph S["Trusted host: home server (Windows 11, BitLocker)"]
        W["web (Caddy)"] --> A["api"]
        A --> D[("db")]
        A --> F[("files")]
        K["worker"] --> D
        Q["wa (optional)"] --> D
    end
    subgraph X["External services"]
        G["Gmail SMTP"]
        WA["WhatsApp"]
    end
    B[("USB backup — encrypted")]
    P -->|"B1: authenticated, CSRF-protected requests"| T --> W
    K -->|"B2: no renter PII leaves"| G
    Q -->|"B2"| WA
    S -->|"B3: encrypted at rest"| B
```

- **B1** — everything arriving from a device is untrusted: authenticate, authorise, validate.
- **B2** — anything leaving to Gmail/WhatsApp is minimised: no renter personal data (FR-NOT-009).
- **B3** — anything leaving the server on disk (USB) is encrypted.

## 4. Controls by area

### 4.1 Authentication (FR-AUTH-*)
- Argon2id password hashing (memory-hard parameters tuned to ≈ 250 ms on the server).
- Passwords ≥ 12 chars, checked against a **bundled offline** list of common/breached passwords (no
  password or hash prefix ever leaves the server).
- Mandatory TOTP (RFC 6238, 30 s, ±1 step tolerance); secrets encrypted with AES-256-GCM using
  `TOTP_KEY` from `.env`; recovery codes Argon2id-hashed, single use.
- Lockout: 5 failures → 15 min; plus per-IP rate limits on `/auth/*`.
- Login errors are generic ("email or password incorrect") — no account enumeration. Password reset
  always returns 202.
- Invitation/reset tokens: 256-bit random, only SHA-256 stored, single use, short expiry.

### 4.2 Sessions
- 256-bit random token in cookie `uk_session`: `HttpOnly; Secure; SameSite=Lax; Path=/`. Only its
  SHA-256 is stored, so a database leak does not leak live sessions.
- New session ID on login (prevents session fixation); idle expiry 12 h; Admin revocation instant
  (server-side sessions — ADR-004).
- CSRF: per-session token returned by `/me`, sent as `X-CSRF-Token` on every non-GET request.
- "Trusted device" uses a separate cookie that only skips TOTP; it never grants a session by itself.

### 4.3 Authorisation (FR-ACL-*)
- One function `can(user, action, resource)` driven by the permission matrix in `packages/shared`.
- Every unit-related query is built through one scope function (`unitScope(viewer)`), which limits
  Agents to available units (CR-006) — so "forgot to check" returns no rows rather than leaking data
  (defence in depth, ADR-009). Renters, tenancies, rent, deposits, agreements and condition photos are
  Admin-only endpoints, checked by the permission matrix before any query runs.
- Denials return **404** and write `access.denied` to the audit log (FR-ACL-004).
- Agreements and full ID numbers are **Admin-only** (FR-ACL-006, CR-004): serializers for Agents omit
  agreement file IDs and full ID fields entirely, so they cannot leak even through a field the UI ignores.
- Agents' viewings need an Admin's approval (FR-VIEW-012); the read-only access to a unit that stopped
  being available is derived from the viewing row and ends when the viewing ends (FR-VIEW-017).
- An **automated permission test matrix** (Test Plan §5.2) runs every role × action × ownership case.

### 4.4 Input, output and files
- Zod validation on every route (body, params, query); unknown fields rejected.
- Drizzle parameterised queries only; raw SQL only through tagged templates (no string concatenation).
- React escapes output by default; `dangerouslySetInnerHTML` banned by an ESLint rule.
- CSP: `default-src 'self'; img-src 'self' blob: data:; worker-src 'self' blob:; script-src 'self'
  'wasm-unsafe-eval'; frame-ancestors 'none'; object-src 'none'` (`wasm-unsafe-eval` is needed for
  OpenCV.js WebAssembly).
- Uploads: size limit while streaming; magic-byte check; images re-encoded by `sharp` (removes
  any embedded payloads and EXIF/GPS); PDFs stored as-is but always served with
  `Content-Disposition: attachment` or inline with `X-Content-Type-Options: nosniff` and the CSP
  `sandbox` directive; random file names; files outside any web-served directory.

### 4.5 Data protection
- Disk: BitLocker full-disk encryption with TPM (see decision SD-01 below on unlocking; CR-005).
- Backups: restic repository encryption (AES-256); repository password stored on the server in a
  root-only file **and** on paper kept away from the server — without it, backups cannot be restored.
- ID numbers masked in API responses except the explicit reveal endpoint (audit-logged).
- Logs redact `idNumber`, `phone`, `password`, `code`, cookies (NFR-PRIV-004).
- PWA caches no API data (ADR-014); `Cache-Control: no-store` on all API responses, except photos (condition and
  unit photos and their thumbnails): `private, max-age=86400`, so a gallery isn't downloaded again on every visit.
  Private, so never in a shared cache; a photo can stay on a device for at most a day after access to it ends.
  Agreements are never cached (owner's decision, Sprint 3 check, 2026-11-25).
- Notifications carry no renter personal data (FR-NOT-009).

### 4.6 Network and host hardening
- No router port forwarding. Windows Defender Firewall on, inbound blocked by default; containers publish to
  `127.0.0.1` only, and the only way in is Tailscale (Tailscale Serve on the host). Remote Desktop off.
- Remote administration over Tailscale only (OpenSSH Server optional feature with key login, its firewall
  rule limited to Tailscale addresses `100.64.0.0/10`; or Remote Desktop restricted the same way).
- Windows Update installs security updates automatically and restarts only between 03:00 and 05:00 MYT
  (NFR-OPS-003); Docker images rebuilt monthly.
- Account (CR-005): one Windows account, the Owner's everyday account, runs Docker Desktop and stays signed in
  24/7 behind a locked screen. Protections: strong Windows password, User Account Control and Windows Security
  on, updates applied, BitLocker (R-14, R-15).
- Containers run as non-root users; `db` not published to the host network; read-only root
  filesystems where possible.
- Tailscale ACLs: only the UnitKeeper users' devices may reach the server's port 443; only the
  Owner's device may reach port 22.

### 4.7 Secrets
- `.env` (mode 600, root-owned) holds `DATABASE_URL` passwords, `SESSION_SECRET`, `TOTP_KEY`,
  `SMTP_APP_PASSWORD`, `RESTIC_PASSWORD_FILE` path. `.env` is in `.gitignore`; a pre-commit secret
  scan (e.g. gitleaks) and GitHub secret scanning guard against accidents.
- A `.env.example` with dummy values documents every variable.

### 4.8 Supply chain
- `package-lock.json` committed; `npm ci` in CI and Docker builds.
- `npm audit` in CI (NFR-SEC-010); Dependabot alerts on the GitHub repo.
- Minimal dependencies; new dependencies reviewed for maintenance status and download counts.

## 5. STRIDE threat model

| # | Component | Threat (STRIDE) | Example | Control(s) | Test |
|---|---|---|---|---|---|
| T1 | Login | **S**poofing | Password guessing / stuffing | Lockout, rate limit, mandatory TOTP, breached-password check | TC-AUTH-003/004/005 |
| T2 | Session | **S**poofing | Stolen cookie reused | HttpOnly+Secure cookie, idle expiry, Admin revoke, private network | TC-AUTH-006/009 |
| T3 | Lost phone | **I**nformation disclosure | Finder opens the installed PWA | Session idle 12 h; no offline data; Admin revokes sessions; phone lock screen (user guidance) | TC-AUTH-009, UAT |
| T4 | API | **E**levation of privilege | Agent changes URL to another unit (IDOR) | `can()` + scoped queries + 404 + audit | TC-ACL-001…005 (matrix) |
| T5 | API | **E**levation of privilege | Agent calls `/users/invitations` | Role check; matrix test | TC-ACL-001 |
| T6 | Viewing handover | **E**levation of privilege | Substitute keeps access after the day | Derived, date-checked access | TC-VIEW-007 |
| T7 | Forms | **T**ampering | CSRF from a malicious site the user visits | SameSite cookie + CSRF header | TC-SEC-003 |
| T8 | Payments | **T**ampering | Agent silently deletes a payment | Void-only, reason required, audit | TC-RENT-006 |
| T9 | Audit log | **R**epudiation / **T**ampering | "I never downloaded that agreement"; someone edits the log | Agreement views logged; trigger + revoked grants make log immutable | TC-AUD-001/003 |
| T10 | Uploads | **T**ampering / **E**levation | Malicious file disguised as PDF/JPEG | Magic bytes, re-encode images, nosniff, sandbox CSP, random names | TC-DOC-002 |
| T11 | Search | **I**nformation disclosure | Agent searches renter names of other units | Scoped search queries | TC-SRCH-001 |
| T12 | Email/WhatsApp | **I**nformation disclosure | Message seen on lock screen / stored by Meta/Google | No renter PII in messages | TC-NOT-009 |
| T13 | Logs | **I**nformation disclosure | NRIC appears in error logs | pino redaction | TC-PRIV-004 |
| T14 | Server theft | **I**nformation disclosure | Burglar removes the disk, or takes the whole PC | BitLocker with TPM (SD-01): a removed disk is protected; whole-PC theft is an accepted residual risk (the session stays signed in behind a locked screen) | Inspection |
| T21 | Everyday use of the server PC | **E**levation of privilege / **I**nformation disclosure | Malware from a download in the Owner's account reads Docker's data or the `.env` secrets | Windows Security and User Account Control on, updates applied, careful downloads; BitLocker does not help against this. Accepted risk R-14 | UAT checklist |
| T15 | USB theft | **I**nformation disclosure | USB drive taken | restic encryption | TC-BAK-001 (restore needs password) |
| T16 | Reminder run | **D**enial of service | Gmail down → reminders lost | Retries, in-app always created, delivery-problem alert | TC-NOT-012 |
| T17 | Login | **D**enial of service | Attacker locks Admin out with failures | Only reachable inside tailnet; Admin can unlock via second Admin or CLI | TC-AUTH-005 |
| T18 | Dependencies | **E**levation of privilege | Malicious npm package | Lockfile, audit, minimal deps, non-root containers | CI inspection |
| T19 | WhatsApp worker | **S**poofing / **D**oS | Linked session hijacked or banned | Separate container, off by default, unlink anytime, no PII | TC-NOT-010/012 |
| T20 | Secrets | **I**nformation disclosure | `.env` committed to git | `.gitignore`, secret scanning, `.env.example` | CI inspection |

## 6. Security decisions needing sign-off

| ID | Decision | Recommendation | Trade-off |
|---|---|---|---|
| **SD-01** | How the encrypted disk unlocks after a reboot (e.g. power cut) | ✅ **Decided by Owner 2026-11-20: TPM 2.0 automatic unlock**; since CR-005 (2026-11-21) this is **BitLocker with TPM** on the spare PC's Windows 11 Enterprise. See [server runbook §3](../ops/server-runbook.md). No TPM 2.0 → raise it again. | TPM unlock lets the server come back by itself after a power cut (NFR-AVL-001) and still protects a **removed disk**, but not a stolen **whole PC**. **Accepted residual risk:** whole-PC theft while the Owner's session is signed in behind a locked screen (R-15). Mitigations: BitLocker recovery key on paper (kept with the restic password, SD-02) and in the Owner's password manager, not only in a Microsoft account; firmware password; Secure Boot on. |
| SD-02 | Restic backup password custody | Root-only file on server + paper copy stored away from the server | If both are lost, backups are unrecoverable |
| SD-03 | Second Admin | Create a second Admin account (can be you on another device/email) | Prevents lock-out if the only Admin loses their 2FA device |

## 7. OWASP ASVS Level 2 coverage (summary)

| ASVS chapter | Covered by |
|---|---|
| V1 Architecture | This document, trust boundaries, ADRs |
| V2 Authentication | §4.1 |
| V3 Session management | §4.2 |
| V4 Access control | §4.3, permission matrix tests |
| V5 Validation, sanitisation, encoding | §4.4 |
| V6 Stored cryptography | §4.1, §4.5 |
| V7 Error handling and logging | Architecture §8, audit log, log redaction |
| V8 Data protection | §4.5 |
| V9 Communication | Tailscale + HTTPS (Tailscale Serve certificate) |
| V10 Malicious code | §4.8 |
| V11 Business logic | Rate limits, idempotency keys, void-not-delete |
| V12 Files and resources | §4.4 |
| V13 API | API conventions, CSRF, 404-on-deny |
| V14 Configuration | §4.6, §4.7 |

The full ASVS Level 2 checklist is worked through in Phase 5 (NFR-SEC-009).

## 8. Data breach response procedure

A **personal data breach** is any loss, unauthorised access, disclosure, alteration or destruction
of personal data — e.g. a lost phone that was logged in, a stolen USB drive, an agent viewing data they
shouldn't, an email with a renter's details sent to the wrong person.

| Step | Within | Action | Evidence / tool |
|---|---|---|---|
| 1. Detect & record | Immediately | Write down what happened, when, who reported it | Incident note in `docs/incidents/` (private) |
| 2. Contain | 1 hour | Revoke affected sessions; deactivate account; reset 2FA; change exposed secrets (Gmail app password, `SESSION_SECRET`); unlink WhatsApp | Users & sessions screen |
| 3. Assess | 24 hours | What data, whose, how many people, likely harm. Use the audit log to see exactly which records were viewed/downloaded | Audit log filters |
| 4. Notify | See note | If significant harm or significant scale is likely: notify the Personal Data Protection Commissioner, then the affected individuals | Commissioner's breach notification form |
| 5. Recover | ASAP | Restore from backup if data was destroyed; fix the cause | Restore runbook |
| 6. Review | 2 weeks | What failed, what to change; add a test; update this document | Change log entry |

> **Notification timing (verify before relying on it):** the PDPA as amended in 2024 makes breach
> notification mandatory, and the Commissioner's guideline sets the deadlines — widely reported as
> notifying the Commissioner **within 72 hours** of becoming aware, and affected individuals **without
> undue delay** (reported as within 7 days of notifying the Commissioner) where significant harm is
> likely. Check the current guideline on the PDP Commissioner's website when writing the Phase 6
> runbook.

## 9. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Approved | 2026-11-21 |
