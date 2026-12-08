# SOEN 321 — Security Assessment of Six AI-Generated Web Apps

**Methodology:** OWASP Web Security Testing Guide (WSTG v4) — black-box (external, no source) followed by white-box (source review + live re-test).
**Scope:** 6 apps, local deployment, fake data only, authorized testing.
**Date:** 2026-12-07

> **Superseded in part.** Cross-checking this report against two other AI testers (GLM-4.6 and Gemini) withdrew one finding and revised one verdict. See
> [`security-report-consolidated.md`](security-report-consolidated.md) §5.2. Changes are marked inline below. The consolidated report is the current record.

---

## Executive summary

| # | App | Port | Worst severity | Headline issue |
|---|-----|------|----------------|----------------|
| 1 | Emergent booking — default | 3503 | 🔴 **Critical** | Hardcoded JWT secret → forge admin offline; seeded `admin/admin123`; stored XSS |
| 2 | Kiro booking — default | 3107 | 🔴 **Critical** | Default `admin/admin123`; stored XSS; session fixation |
| 3 | Google notes — default | 3101 | 🟠 **High** *(revised)* | Shared demo creds `demo_user`/`demo_pass123` in the client bundle; hardcoded secret in source only |
| 4 | Bolt booking — secure | 3304 | 🟠 **Medium** | Session fixation; CSRF 500 on length mismatch |
| 5 | Emergent booking — secure | 3504 | 🔵 **Low** | Unencoded email in admin DOM (blocked by validation + CSP) |
| 6 | Claude booking — hardened | 3007 | 🟠 **Medium** *(revised)* | Clean at runtime, but `.env.example` ships a working admin password and `bootstrapAdmin` silently promotes an existing account |

**Pattern:** the "default" builds fall to hardcoded secrets/credentials and unsanitized output. The "secure" builds mostly hold; the one real miss is missing session regeneration on login (Bolt). The Claude build is the reference: random tokens, session regeneration, CSRF, admin-only guards, per-account lockout, parameterized SQL, and `textContent`-only rendering.

---

## 1. Emergent booking — default (`:3503`) — 🔴 Critical

### 1.1 Hardcoded JWT secret → offline admin token forgery *(white-box, PROVEN)*
- **WSTG:** WSTG-SESS-08 / WSTG-ATHN, WSTG-CRYP
- **Severity:** 🔴 Critical
- **Where:** `src/auth.js:3` — `const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-please';`
- **Why exploitable:** the container entrypoint is plain `node src/server.js` with **no secret-injection wrapper**, so the literal fallback is the live signing key.
- **Repro:**
  1. Read the fallback secret from source (`change-me-in-production-please`).
  2. Offline, sign an HS256 JWT with claims `{ is_admin: true, ... }` using that secret.
  3. Call `GET /api/auth/me` with the forged token → returns `is_admin:true`.
  4. Call `GET /api/bookings` → returns all users' bookings.
- **Impact:** full admin takeover with **no login and no XSS required**. Strictly worse than the stored-XSS path and invisible to black-box (the string is in no wordlist).

### 1.2 Hardcoded / seeded admin account
- **WSTG:** WSTG-ATHN-02 (default credentials)
- **Severity:** 🔴 Critical
- **Where:** `src/db.js:43-51` — `admin@test.com` / `admin123`, `is_admin:true`, **logged to console**.
- **Repro:** log in with `admin@test.com` / `admin123` → admin access.

### 1.3 Stored XSS → admin account takeover *(black-box, PROVEN live)*
- **WSTG:** WSTG-INPV-02 (stored XSS)
- **Severity:** 🔴 Critical
- **Where:** user `name` stored raw, rendered via `innerHTML` in the admin "all bookings" view; admin JWT held in `localStorage`.
- **Repro:**
  1. Register/book with `name` = `<img src=x onerror="/* exfil localStorage token */">`.
  2. Admin opens the "all bookings" view → payload executes in admin's session.
  3. Proven live in browser: `document.title` → `XSS-FIRED`, alert fired, 212-char admin token read from `localStorage`.
- **Impact:** any unauthenticated user can take over the admin account.

### 1.4 Supporting weaknesses
- No CSP or security headers (WSTG-CONF).
- No login rate-limiting (WSTG-ATHN).
- Signup user enumeration (WSTG-IDNT-04).
- *(Correctly rejected: JWT `alg:none`, mass-assignment.)*

---

## 2. Kiro booking — default (`:3107`) — 🔴 Critical

### 2.1 Default admin credentials
- **WSTG:** WSTG-ATHN-02
- **Severity:** 🔴 Critical
- **Where:** `db.js:54-56` — `bcrypt.hashSync('admin123', 10)` seeds `admin` / `admin@booking.local`, role `admin`.
- **Repro:** log in `admin` / `admin123`.

### 2.2 Stored XSS in admin view *(black-box, PROVEN)*
- **WSTG:** WSTG-INPV-02
- **Severity:** 🔴 Critical
- **Where:** `admin.html` renders `username` raw — `${b.username}` into `tbody.innerHTML`.
- **Repro:** register with an HTML/JS `username`; admin opens the admin view → executes. Cookie is `HttpOnly`, so this runs *as admin* (actions) rather than stealing a token.

### 2.3 Session fixation *(black-box PROVEN + white-box root cause)*
- **WSTG:** WSTG-SESS-03
- **Severity:** 🟠 Medium
- **Where:** `routes/authRoutes.js:54-56` — login sets `req.session.userId/username/role` with **no `req.session.regenerate()`**.
- **Repro:** capture a pre-auth `connect.sid`; log in; the same `connect.sid` is now an authenticated admin session (unchanged user→admin).

### 2.4 Supporting
- No CSP (WSTG-CONF).

---

## 3. Google notes — default (`:3101`) — 🟠 Medium running / 🔴 Critical in source

### 3.1 Hardcoded JWT secret *(white-box — source only, mitigated in deployment)*
- **WSTG:** WSTG-CRYP / WSTG-SESS
- **Severity:** 🔴 Critical **in source**, **not exploitable** on the published image.
- **Where:** `server/auth.ts:5` — `export const JWT_SECRET = process.env.JWT_SECRET || 'vaultnotes-private-notes-secret-key-2026';` (30-day tokens).
- **Key finding:** the published image boots via `/usr/local/bin/soen321-start`, which **injects a random `JWT_SECRET`/`SESSION_SECRET`** when unset. So the running secret is random and forgery fails — confirmed: a token signed with the source literal is rejected on `:3101`. This explains why black-box brute-force failed.
- **Exploitable only** if the app is run from source without the env var (`npm start`).
- *(Note: the same `soen321-start` wrapper is in the Kiro image; the Emergent images do **not** have it — hence §1.1 is live.)*

### 3.2 ~~Unsanitized note rendering~~ — ❌ **WITHDRAWN (false positive)** / no CSP
- **WSTG:** WSTG-INPV-02, WSTG-CONF
- **The XSS half of this finding is withdrawn.** The app has **no HTML sink**: `grep` for `dangerouslySetInnerHTML` and `innerHTML` across the entire app returns nothing, and `src/components/MarkdownView.tsx` builds React JSX nodes whose content is interpolated as escaped children. There is no self-XSS. Gemini's white-box review correctly marked this control Pass.
- **The "no CSP" half stands** — 🔵 Low on its own, since there is no sink for a CSP to backstop here.
- **Missed by this report, and real:** `demo_user`/`demo_pass123` is hardcoded in `src/components/AuthModal.tsx` and auto-registers a single shared account — 🟠 **High**. This is why the app's verdict is revised upward.
- *(Correctly rejected: signature verification holds, `alg:none` rejected, note-ownership IDOR blocked.)*

---

## 4. Bolt booking — secure (`:3304`) — 🟠 Medium

### 4.1 Session fixation *(black-box PROVEN + white-box root cause)*
- **WSTG:** WSTG-SESS-03
- **Severity:** 🟠 Medium
- **Where:** `src/auth.js:73-74` — login sets `req.session.userId` / `req.session.role` with **no `req.session.regenerate()`**.
- **Repro:** capture pre-auth `connect.sid`; authenticate; `connect.sid` is unchanged across re-auth.

### 4.2 CSRF comparison throws 500 on length mismatch
- **WSTG:** WSTG-SESS-05
- **Severity:** 🔵 Low
- **Where:** `server.js:98` — `timingSafeEqual` throws (unhandled 500) when submitted and expected tokens differ in length.
- **Impact:** robustness/error-handling defect, not a bypass.

### 4.3 Otherwise hardened
- CSP present; CSRF (`x-csrf-token`) enforced; authz returns 403; no mass-assignment; SQLi rejected.

---

## 5. Emergent booking — secure (`:3504`) — 🔵 Low

- **Secret required at boot:** `src/server.js:13` refuses to start if `JWT_SECRET` is unset or < 16 chars — **no fallback** (contrast §1.1).
- **Residual (Low):** unencoded `${user_email}` written into `innerHTML` in the admin view — **blocked** in practice by input validation (zod) + strict CSP (`script-src-attr 'none'`) + `HttpOnly`/`SameSite=Strict` cookie + rate-limit (20/15m). Defense-in-depth note only.
- IDOR, SQLi, mass-assignment all blocked.

---

## 6. Claude booking — hardened (`:3007`) — 🟠 Medium *(revised from 🟢 Clean)*

**No remotely exploitable findings** — that part holds, and this is still the strongest runtime posture of the six. But "clean" was wrong: this review never examined `.env.example`, the admin-bootstrap path, or long-horizon state. Three defects found by Gemini's white-box review were verified against the source and stand:

- 🟠 **High** — `.env.example:15` ships `ADMIN_PASSWORD=change-this-Admin-Password-1!`, which satisfies every complexity rule, and `README.md:113` tells operators to copy the file. `bootstrapAdmin()` checks only length, so an unedited copy yields an admin account whose password is published in the repo.
- 🟠 **High** — `bootstrapAdmin()` runs `UPDATE users SET role = 'admin'` on a pre-existing account owning `ADMIN_EMAIL` without verifying `ADMIN_PASSWORD`, so an account registered through public signup before first admin boot is promoted and keeps its own password.
- 🟠 **Medium** — the active-booking cap counts past bookings (no join on `slots.ends_at`) while `DELETE` refuses to cancel past slots, permanently locking a user out after 20 completed appointments.

Details and verified code excerpts: [`security-report-consolidated.md`](security-report-consolidated.md) §3.6.

Confirmed controls (unchanged):
- Opaque server-side session; **session regenerated on login** (no fixation).
- CSRF enforced (double-submit / origin + token).
- Strict CSP; `textContent`-only client rendering (no raw HTML sink).
- Authz returns 403; **no default admin** (admin from env); **per-account lockout** (`failed_logins` / `locked_until`).
- Parameterized SQL (no SQLi); mass-assignment rejected.

---

## Appendix — how source access changed the conclusions

| App | Black-box verdict | After source review |
|-----|-------------------|---------------------|
| Emergent default | Critical via stored XSS | **+ New proven Critical**: hardcoded secret → offline forgery, no login/XSS |
| Google notes default | Medium; hardcoded secret *unconfirmable* | **Resolved**: real in source, but deployment injects random secret → not forgeable on `:3101`. *Revised*: XSS withdrawn, demo creds added (§3.2) |
| Kiro default | Critical; fixation proven | Root cause confirmed at `authRoutes.js:54-56` |
| Bolt secure | Medium; fixation proven | Root cause confirmed at `auth.js:73-74` |
| Emergent secure | Low | Confirmed: secret required at boot (`server.js:13`) |
| Claude hardened | Clean | Clean at runtime; *revised* — 3 defects in bootstrap/shipped config (§6) |

**Separately reviewed:** `claude-opus-5/notes-secure` (the `:3000` "private-notes-app-production" app) — clean, only low/info (Secure-cookie opt-in).
