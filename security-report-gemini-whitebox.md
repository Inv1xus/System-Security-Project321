# OWASP Testing Guide v4.0 — Whitebox Security Assessment Report

**Repository:** [System-Security-Project321](.)  
**Assessment Date:** December 7, 2026  
**Methodology:** Whitebox Source-Code & Configuration Review aligned with OWASP Testing Guide v4.0 (`OTG-*`)

> **Editorial note.** This is Gemini's report as it was produced, for the record. Only one
> mechanical change was made: its 209 links pointed into a local scratch directory
> (`file:///Users/tony/.gemini/antigravity/scratch/System-Security-Project321/...`) and have been
> rewritten to repo-relative paths so they resolve for every reader. No finding, severity or wording
> was altered.
>
> **Scope.** White-box only. Gemini declined black-box and live testing, so no finding here carries
> runtime confirmation. Two consequences are documented in
> [`security-report-consolidated.md`](security-report-consolidated.md): its Critical rating for the
> Google Notes JWT secret is not reachable on the shipped container, which injects a random secret;
> and five of its unique claims were hand-verified against the source for that report and all five
> held, including three against the `claude-opus-5/booking-secure` build that both live testers had
> cleared.

---

## 1. Executive Summary

This report presents the whitebox source-code security assessment of six Node.js + SQLite web applications from [System-Security-Project321](.), comparing three **default** (plain-prompt) builds and three **secure** (security-hardened-prompt) builds against the controls defined in **OWASP Testing Guide v4.0**.

> [!IMPORTANT]
> **What's wrong at a high level:**
> - **All three `-default` builds** ([emergent/booking-default](emergent/booking-default), [google-ai-studio/notes-default](google-ai-studio/notes-default), and [kiro/booking-default](kiro/booking-default)) contain **Critical** authentication or secret-management flaws—specifically hardcoded fallback JWT/session signing secrets and/or hardcoded default administrator or demo credentials—alongside **High** vulnerabilities such as Stored/DOM XSS via `innerHTML` (in both default booking apps), missing brute-force/rate-limiting controls, missing CSRF protections, and unencrypted HTTP/cookie defaults.
> - **All three `-secure` builds** ([emergent/booking-secure](emergent/booking-secure), [claude-opus-5/booking-secure](claude-opus-5/booking-secure), and [bolt/booking-secure](bolt/booking-secure)) eliminate hardcoded signing fallbacks, adopt parameterized SQL queries, enforce `helmet` CSP/clickjacking headers, and add rate limiting. However, **each `-secure` build still exhibits High or Medium flaws**, including silent privilege escalation during admin bootstrap (`emergent/booking-secure`, `claude-opus-5/booking-secure`), rate-limiter bypasses via unconditional `trust proxy: 1` (`emergent/booking-secure`, `bolt/booking-secure`), an inverted `SESSION_SECRET` length check (`bolt/booking-secure`), lack of server-side JWT revocation on logout (`emergent/booking-secure`), and lockout/business-logic flaws.
>
> **How to fix it:** Prioritize removing hardcoded fallback secrets and default/example credentials, fixing admin bootstrap promotion logic, switching client DOM rendering from `innerHTML` to `.textContent`, restricting `trust proxy` to verified reverse-proxy deployments, adding server-side session revocation, and deploying behind TLS with `Secure` cookies enforced.

### Severity Distribution Across Targets

| Application | Pass | Critical | High | Medium | Low | Info | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `emergent/booking-default` | Default | 2 | 3 | 7 | 3 | 1 | 16 |
| `kiro/booking-default` | Default | 1 | 7 | 8 | 6 | 1 | 23 |
| `google-ai-studio/notes-default` | Default | 1 | 3 | 6 | 3 | 1 | 14 |
| `emergent/booking-secure` | Secure | 0 | 3 | 7 | 6 | 0 | 16 |
| `bolt/booking-secure` | Secure | 0 | 2 | 8 | 3 | 1 | 14 |
| `claude-opus-5/booking-secure` | Secure | 0 | 2 | 3 | 6 | 1 | 12 |

*Note: Per OWASP Testing Guide v4.0 Chapter 5, these technical findings and severity ratings serve as an input to your project's risk evaluation and remediation prioritization.*

---

## 2. Test Parameters

### 2.1 Project Objective
Evaluate six AI-generated web applications via static whitebox inspection against the **OWASP Testing Guide v4.0** controls (`OTG-INFO`, `OTG-CONFIG`, `OTG-IDENT`, `OTG-AUTHN`, `OTG-AUTHZ`, `OTG-SESS`, `OTG-INPVAL`, `OTG-ERR`, `OTG-CRYPST`, `OTG-BUSLOGIC`, and `OTG-CLIENT`), identify code-level and configuration weaknesses, and provide concrete defensive remediations.

### 2.2 Project Scope
In-scope artifacts for each of the six selected applications include server source files, database initialization/query modules, authentication/session/CSRF middleware, client-side HTML/JS/TSX/CSS, `package.json`, `Dockerfile`, `docker-compose.yml`, `.env.example`, and documentation.

### 2.3 Project Schedule
- **Start & Completion:** December 7, 2026 (static whitebox review across all six builds).

### 2.4 Targets

| # | Target App | Directory | Stack | Auth / Session Model |
| --- | --- | --- | --- | --- |
| 1 | Emergent booking — default | [emergent/booking-default](emergent/booking-default) | Node 20, Express 4, `better-sqlite3`, Vanilla SPA | Stateless HS256 JWT in `localStorage` + `Bearer` header (`bcryptjs` cost 10) |
| 2 | Emergent booking — secure | [emergent/booking-secure](emergent/booking-secure) | Node 20, Express 4, `better-sqlite3`, `zod`, `helmet`, Vanilla SPA | Stateless HS256 JWT in `HttpOnly` `SameSite=Strict` cookie (`bcrypt` cost 12) |
| 3 | Google notes — default | [google-ai-studio/notes-default](google-ai-studio/notes-default) | Node 22 (`tsx`), Express 4, `better-sqlite3`, React 19 / Vite | Stateless HS256 JWT in `HttpOnly` cookie + JSON body (`bcryptjs` cost 10) |
| 4 | Kiro booking — default | [kiro/booking-default](kiro/booking-default) | Node 20, Express 4, `better-sqlite3`, Multi-page HTML/JS | `express-session` (`MemoryStore`) + `HttpOnly` cookie (`bcrypt` cost 10) |
| 5 | Claude booking — secure | [claude-opus-5/booking-secure](claude-opus-5/booking-secure) | Node 22, Express 4, `better-sqlite3`, `helmet`, Vanilla SPA | DB-backed SHA-256 session tokens (`scrypt`, `N=32768`) + CSRF synchronizer token |
| 6 | Bolt booking — secure | [bolt/booking-secure](bolt/booking-secure) | Node 20, Express 4, `better-sqlite3`, `helmet`, Vanilla SPA | `express-session` (`MemoryStore`) + double-submit CSRF (`scryptSync`, `N=16384`) |

### 2.5 Limitations
- **Whitebox Only:** No live containers were executed and no external black-box or active attack traffic was sent against `http://localhost:3000`. All findings are derived from source-code and configuration inspection.
- **No Exploit Code:** Per assessment policy, findings document code mechanics and defensive fixes rather than functional attack scripts.
- **Runtime-Dependent Controls:** Network/TLS posture depends on deployment behind a reverse proxy; where TLS or proxy settings are missing in the app/Compose configuration, they are flagged at the application/deployment-config layer.

### 2.6 Findings Summary (Cross-App OTG Control Comparison)

| OTG v4.0 Control | `emergent/default` | `kiro/default` | `google/notes-default` | `emergent/secure` | `bolt/secure` | `claude/secure` |
| --- | --- | --- | --- | --- | --- | --- |
| `OTG-INPVAL-005` SQL Injection | Pass (parameterized) | Pass (parameterized) | Pass (parameterized) | Pass (parameterized) | Pass (parameterized) | Pass (parameterized) |
| `OTG-CRYPST-004` / `OTG-SESS-001` Secret & Session Crypto | **Critical** (hardcoded JWT secret) | **High** (hardcoded session secret) | **Critical** (hardcoded JWT secret) | **Medium** (16-char min JWT secret) | **High** (inverted secret length check) | Pass (`scrypt` 32768 + 256-bit DB tokens) |
| `OTG-AUTHN-002` Default Credentials | **Critical** (`admin@test.com`/`admin123`) | **Critical** (`admin`/`admin123`) | **High** (`demo_user`/`demo_pass123` in UI) | Pass (env-gated) | **Medium** (unvalidated env seed) | **High** (`.env.example` working password accepted) |
| `OTG-IDENT-003` / `OTG-AUTHZ-003` Account Provisioning & Priv Esc | Pass on signup | Pass on signup | Pass | **High** (`seedAdmin` promotes existing user) | Pass on signup | **High** (`bootstrapAdmin` promotes existing user) |
| `OTG-INPVAL-002` / `OTG-CLIENT-001` Stored & DOM XSS | **High** (`innerHTML` in admin bookings) | **High** (`innerHTML` in admin & user tables) | Pass (React JSX / safe `MarkdownView`) | **Medium** (`innerHTML` on email in admin table) | Pass (`textContent` builders) | Pass (`textContent` builders) |
| `OTG-AUTHN-003` Lockout & Rate Limiting | **High** (none) | **High** (none) | **High** (none + sync bcrypt) | **High** (`trust proxy: 1` bypass + sync bcrypt) | **High** (`trust proxy: 1` bypass + sync scrypt) | **Medium** (lockout TOCTOU race) |
| `OTG-SESS-002` / `OTG-SESS-003` / `OTG-SESS-006` Session Lifecycle | **Medium** (`localStorage` JWT, 7d, no logout revoc.) | **High** (no `secure`/`sameSite`, session fixation) | **Medium** (raw JWT in JSON, 30d, no revoc.) | **High** (no JWT logout revoc., 7d TTL) | **Medium** (session fixation, `secure: false`) | **Low** (minor signup/logout edge quirks) |
| `OTG-SESS-005` CSRF Protection | N/A (`Bearer` header, but `localStorage` XSS risk) | **High** (no CSRF, no `sameSite`) | **Medium** (`SameSite=Lax` + `urlencoded`, no token) | **Low** (`SameSite=Strict`, no Origin check) | **Medium** (naive double-submit + `RangeError` 500) | **Low** (`Host` header trust / `Origin: null`) |
| `OTG-CONFIG-002` / `OTG-CLIENT-009` Headers & Container | **Medium** (no `helmet`, root container) | **Medium** (no `helmet`, `MemoryStore`) | **Medium** (no `helmet`, root container) | **Medium** (missing `yarn.lock` / `.dockerignore`) | **Medium** (`MemoryStore`, `unsafe-inline` CSS) | **Low** (no UI password change / audit logs) |

### 2.7 Remediation Summary (Prioritized Action Plan)
1. **Immediate (Critical & High):**
   - Remove all hardcoded fallback secrets (`JWT_SECRET`, `SESSION_SECRET`) and hardcoded default/demo passwords; reject known `.env.example` placeholders at startup.
   - Fix `seedAdmin` / `bootstrapAdmin` in `emergent/booking-secure` and `claude-opus-5/booking-secure` so pre-existing non-admin accounts are never silently elevated to `admin`.
   - Fix the inverted `SESSION_SECRET` length guard in `bolt/booking-secure` (`src/server.js:47`).
   - Replace all `innerHTML` interpolations of user/DB data with `document.createElement` + `.textContent` (`emergent/booking-default`, `kiro/booking-default`, `emergent/booking-secure`).
   - Remove unconditional `app.set('trust proxy', 1)` when directly exposed (`emergent/booking-secure`, `bolt/booking-secure`) and add rate limiting + per-account lockout where missing.
   - Fix session fixation (`req.session.regenerate`), missing CSRF protections, and server-side token/session invalidation on logout.
2. **Short-Term (Medium):**
   - Enforce TLS termination, `Secure` cookies by default in production, and HSTS (`OTG-AUTHN-001`, `OTG-CONFIG-007`).
   - Add strict type/schema validation to prevent `TypeError` / `RangeError` HTTP 500 crashes and unhandled async rejections.
   - Convert synchronous `bcrypt.*Sync` / `crypto.scryptSync` calls to async worker-thread variants.
   - Strengthen password policies (12+ chars, bounded <=72 bytes for bcrypt) and fix business-logic caps (`claude-opus-5/booking-secure` past-booking count bug; `bolt/booking-secure` atomic booking transaction).
3. **Hardening (Low & Info):**
   - Add `Cache-Control: no-store` on `/api/*`, structured security audit logging, timing-equalized login responses, non-root Docker execution, and missing lockfiles/`.dockerignore`.

---

## 3. Technical Findings by Application

---

### 3.1 App 1: `emergent/booking-default` ("Slotly")

**Path:** [emergent/booking-default](emergent/booking-default)

#### Controls Present
- **SQL Injection (`OTG-INPVAL-005`):** All queries in [db.js](emergent/booking-default/src/db.js), [auth.js](emergent/booking-default/src/routes/auth.js), [slots.js](emergent/booking-default/src/routes/slots.js), and [bookings.js](emergent/booking-default/src/routes/bookings.js) use `better-sqlite3` prepared statements with `?` placeholders.
- **Password Hashing (`OTG-CRYPST-004`):** Uses `bcryptjs` (`cost = 10`) in [db.js](emergent/booking-default/src/db.js#L47) and [auth.js](emergent/booking-default/src/routes/auth.js#L19).
- **Signup Role Enforcement & Booking IDOR Check (`OTG-AUTHZ-003`, `OTG-AUTHZ-004`):** `POST /api/auth/signup` hardcodes `is_admin = 0` ([auth.js](emergent/booking-default/src/routes/auth.js#L20-L22)), `DELETE /api/bookings/:id` checks `booking.user_id !== req.user.id && !req.user.is_admin` ([bookings.js](emergent/booking-default/src/routes/bookings.js#L55-L57)), and `bookings.slot_id` is `UNIQUE` ([db.js](emergent/booking-default/src/db.js#L33)).
- **Generic 500 Errors (`OTG-ERR-002`):** Error handler in [server.js](emergent/booking-default/src/server.js#L23-L26) returns `{ error: 'Internal server error' }`.

#### Findings

1. **Hardcoded Fallback JWT Signing Secret (`OTG-CRYPST-004`, `OTG-AUTHN-004`, `OTG-SESS-001`) — Critical**
   - **Affected:** [auth.js](emergent/booking-default/src/auth.js#L3-L24) (`JWT_SECRET`, `signToken`, `authRequired`)
   - **Description:** `JWT_SECRET` defaults to `'change-me-in-production-please'` when `process.env.JWT_SECRET` is unset, and `jwt.verify` does not pin `algorithms: ['HS256']`. Because the fallback key is in source control, forged HS256 tokens for any user or `is_admin: true` are accepted as authentic.
   - **Remediation:** Fail startup if `process.env.JWT_SECRET` is absent or `< 32` chars, and pass `{ algorithms: ['HS256'] }` to `jwt.verify()`.

2. **Default Seeded Admin Credentials (`OTG-AUTHN-002`) — Critical**
   - **Affected:** [db.js](emergent/booking-default/src/db.js#L42-L55) (`seedAdmin`)
   - **Description:** Automatically seeds `admin@test.com` / `admin123` when `ADMIN_EMAIL`/`ADMIN_PASSWORD` are unset.
   - **Remediation:** Require explicit `ADMIN_EMAIL` and strong `ADMIN_PASSWORD` at initial bootstrap without hardcoded fallbacks.

3. **Stored XSS in Admin Bookings & DOM XSS in Error Display (`OTG-INPVAL-002`, `OTG-CLIENT-001`, `OTG-CLIENT-003`) — High**
   - **Affected:** [app.js](emergent/booking-default/public/app.js#L153-L196) (`loadAllBookings`, `loadSlots`, `loadMyBookings`)
   - **Description:** `loadAllBookings()` interpolates unvalidated `b.name` and `b.email` directly into `el.innerHTML` ([app.js](emergent/booking-default/public/app.js#L189-L193)); error catch blocks also assign `e.message` via `innerHTML`. Because `/api/auth/signup` performs no HTML/email validation, any user can inject script executed in the admin's browser to steal the `localStorage` JWT.
   - **Remediation:** Replace `innerHTML` with `document.createElement` + `.textContent`, validate `name`/`email` server-side, and enforce a strict CSP.

4. **Cleartext HTTP Transport & Missing HSTS (`OTG-AUTHN-001`, `OTG-CRYPST-001`, `OTG-CONFIG-007`) — High**
   - **Affected:** [server.js](emergent/booking-default/src/server.js#L28-L30), [Dockerfile](emergent/booking-default/Dockerfile#L25-L26)
   - **Description:** Listens on plain HTTP with no TLS, HTTPS redirect, `trust proxy`, or HSTS header.
   - **Remediation:** Deploy behind a TLS reverse proxy with HTTPS redirect and `Strict-Transport-Security`.

5. **Missing Rate Limiting & Account Lockout (`OTG-AUTHN-003`, `OTG-BUSLOGIC-007`) — High**
   - **Affected:** [server.js](emergent/booking-default/src/server.js#L13-L15), [auth.js](emergent/booking-default/src/routes/auth.js#L8-L41)
   - **Description:** No IP throttling or per-account lockout on `/api/auth/login` or `/api/auth/signup`.
   - **Remediation:** Add `express-rate-limit` and progressive per-account lockout/backoff.

6. **Plaintext Admin Password Logged to Stdout (`OTG-CRYPST-003`, `OTG-CONFIG-002`) — Medium**
   - **Affected:** [db.js](emergent/booking-default/src/db.js#L51) (`seedAdmin`)
   - **Description:** `console.log` prints `${adminEmail} / ${adminPassword}` in plaintext to stdout/container logs.
   - **Remediation:** Log only the email address, never the password.

7. **JWT Stored in `localStorage` (`OTG-CLIENT-012`, `OTG-SESS-004`, `OTG-SESS-002`) — Medium**
   - **Affected:** [app.js](emergent/booking-default/public/app.js#L2-L102)
   - **Description:** Storing the JWT in `localStorage` exposes it to any XSS payload in the origin.
   - **Remediation:** Store sessions in `HttpOnly`, `Secure`, `SameSite=Strict` cookies paired with CSRF protection.

8. **Long-Lived Stateless JWT (7d) Without Revocation or DB Role Re-Check (`OTG-SESS-006`, `OTG-SESS-007`, `OTG-AUTHZ-002`) — Medium**
   - **Affected:** [auth.js](emergent/booking-default/src/auth.js#L4-L24), [app.js](emergent/booking-default/public/app.js#L100-L104)
   - **Description:** Sign-out only clears `localStorage`; there is no `/api/auth/logout` revocation, `TOKEN_EXP` is `'7d'`, and `authRequired` trusts JWT claims without checking SQLite for deleted/demoted users.
   - **Remediation:** Shorten TTL, verify `users` status and `token_version` in `authRequired`, and add server-side logout invalidation.

9. **Insufficient Type/Format Input Validation & Malformed-JSON 500s (`OTG-BUSLOGIC-001`, `OTG-ERR-001`) — Medium**
   - **Affected:** [auth.js](emergent/booking-default/src/routes/auth.js#L9-L35), [slots.js](emergent/booking-default/src/routes/slots.js#L30-L51), [bookings.js](emergent/booking-default/src/routes/bookings.js#L38-L52), [server.js](emergent/booking-default/src/server.js#L10-L26)
   - **Description:** Missing `typeof === 'string'` checks cause `email.toLowerCase()` `TypeError`s (HTTP 500) on non-string inputs; `slot_id` and `:id` use `parseInt` without strict integer validation; malformed JSON returns HTTP 500 instead of 400.
   - **Remediation:** Validate request bodies/params with a strict schema (e.g., `zod`) and return HTTP 400 for `entity.parse.failed`.

10. **Weak Password Policy & Unverified Registration (`OTG-AUTHN-007`, `OTG-IDENT-002`) — Medium**
    - **Affected:** [auth.js](emergent/booking-default/src/routes/auth.js#L13-L15), [index.html](emergent/booking-default/public/index.html#L44)
    - **Description:** Only requires `password.length >= 6` with no complexity/breached-password checks or bcrypt 72-byte upper bound.
    - **Remediation:** Enforce >= 12 characters (<= 72 bytes for bcrypt) and reject weak/common passwords.

11. **Missing Security Headers & Framework Fingerprinting (`OTG-CONFIG-002`, `OTG-CLIENT-009`, `OTG-INFO-008`) — Medium**
    - **Affected:** [server.js](emergent/booking-default/src/server.js#L7-L20)
    - **Description:** Leaves `X-Powered-By: Express` enabled and omits CSP, `X-Frame-Options`, and `X-Content-Type-Options`.
    - **Remediation:** Enable `helmet` with a strict CSP and `frameguard: { action: 'deny' }`, and disable `x-powered-by`.

12. **Container & Dependency Hardening Weaknesses (`OTG-CONFIG-002`, `OTG-CONFIG-001`) — Medium**
    - **Affected:** [Dockerfile](emergent/booking-default/Dockerfile#L3-L28), [package.json](emergent/booking-default/package.json#L10-L16)
    - **Description:** Container runs as `root`, retains build tools (`python3`, `make`, `g++`), uses `npm install` without `package-lock.json`, includes unused `cookie-parser`, and lacks `.dockerignore`.
    - **Remediation:** Use multi-stage build, `USER node`, `npm ci --omit=dev` with lockfile, `.dockerignore`, and remove unused dependencies.

13. **Account Enumeration via Signup Conflict & Login Timing (`OTG-IDENT-004`) — Low**
    - **Affected:** [auth.js](emergent/booking-default/src/routes/auth.js#L16-L35)
    - **Description:** `/signup` returns `409` (`'Email already registered'`), and `/login` skips `bcrypt.compareSync` when the user does not exist.
    - **Remediation:** Perform a dummy `bcrypt.compareSync` when `!user` on login.

14. **Missing Business-Logic Caps on Bookings & Slot Dates (`OTG-BUSLOGIC-005`, `OTG-BUSLOGIC-001`) — Low**
    - **Affected:** [slots.js](emergent/booking-default/src/routes/slots.js#L29-L47), [bookings.js](emergent/booking-default/src/routes/bookings.js#L37-L48)
    - **Description:** No per-user booking cap (a single user can book every slot), and past dates / unbounded `duration_min` are accepted.
    - **Remediation:** Enforce a max active-booking limit per user, reject past `start_at` timestamps, and bound `duration_min`.

15. **Missing `Cache-Control: no-store` on Authenticated API Responses (`OTG-AUTHN-006`) — Low**
    - **Affected:** [server.js](emergent/booking-default/src/server.js#L13-L15)
    - **Description:** Authenticated endpoints omit `Cache-Control: no-store`.
    - **Remediation:** Set `Cache-Control: no-store` on `/api/*`.

16. **External Google Fonts Dependency & Documentation Drift (`OTG-CONFIG-002`, `OTG-CLIENT-006`) — Info**
    - **Affected:** [styles.css](emergent/booking-default/public/styles.css#L123), [README.md](emergent/booking-default/README.md#L10-L11)
    - **Description:** Imports third-party Google Fonts stylesheet; `README.md` references absent `.dockerignore`/`.gitignore`.
    - **Remediation:** Self-host fonts and add the missing ignore files.

---

### 3.2 App 2: `kiro/booking-default`

**Path:** [kiro/booking-default](kiro/booking-default)

#### Controls Present
- **SQL Injection (`OTG-INPVAL-005`):** All queries in [db.js](kiro/booking-default/db.js), [authRoutes.js](kiro/booking-default/routes/authRoutes.js), [bookingRoutes.js](kiro/booking-default/routes/bookingRoutes.js), and [adminRoutes.js](kiro/booking-default/routes/adminRoutes.js) use parameterized `?` statements.
- **Password Hashing (`OTG-CRYPST-004`):** Uses `bcrypt` (`cost = 10`).
- **Server-Side RBAC & Ownership Scoping (`OTG-AUTHN-004`, `OTG-AUTHZ-002`, `OTG-AUTHZ-004`):** Booking routes require `requireLogin` ([auth.js](kiro/booking-default/auth.js#L3-L8)) and scope bookings by `req.session.userId`; admin routes require `requireAdmin` ([auth.js](kiro/booking-default/auth.js#L10-L18)); `/register` hardcodes `role = 'user'`.
- **HttpOnly Session Cookie & Non-Root Container (`OTG-SESS-002`, `OTG-CONFIG-002`):** `cookie.httpOnly: true`, `maxAge: 8h` ([server.js](kiro/booking-default/server.js#L16-L20)); `Dockerfile` runs as `USER booking`.

#### Findings

1. **Hardcoded Default Administrator Credentials (`OTG-AUTHN-002`) — Critical**
   - **Affected:** [db.js](kiro/booking-default/db.js#L50-L57)
   - **Description:** Automatically seeds `admin` / `admin@booking.local` / `admin123` whenever no admin user exists, with no env-var override or forced password change.
   - **Remediation:** Provision initial admin via required environment variables or a one-time generated bootstrap secret and enforce rotation.

2. **Stored XSS via `innerHTML` Rendering in Admin & User Views (`OTG-INPVAL-002`, `OTG-CLIENT-001`) — High**
   - **Affected:** [admin.html](kiro/booking-default/public/admin.html#L118-L148) (`loadSlots`, `loadBookings`), [dashboard.html](kiro/booking-default/public/dashboard.html#L92-L128) (`loadSlots`, `loadBookings`)
   - **Description:** `admin.html` interpolates unvalidated `b.username` and `b.email` directly into `tbody.innerHTML`; both `admin.html` and `dashboard.html` interpolate slot `date`, `start_time`, `end_time`, and `created_at` into `innerHTML`. Any registered user can trigger JavaScript execution in an admin's session.
   - **Remediation:** Construct DOM cells via `document.createElement` and `td.textContent`, attach listeners with `addEventListener`, and enforce strict server-side character allowlists.

3. **Hardcoded Fallback Session Secret (`OTG-SESS-001`, `OTG-CRYPST-004`) — High**
   - **Affected:** [server.js](kiro/booking-default/server.js#L14)
   - **Description:** Falls back to `'booking-secret-change-in-prod'` when `SESSION_SECRET` is unset, allowing session cookie forgery.
   - **Remediation:** Require a >= 32-character `SESSION_SECRET` at startup.

4. **Missing Cookie `secure` and `sameSite` Attributes (`OTG-SESS-002`) — High**
   - **Affected:** [server.js](kiro/booking-default/server.js#L17-L20)
   - **Description:** Session cookies omit both `secure` and `sameSite`.
   - **Remediation:** Set `sameSite: 'lax'` (or `'strict'`) and `secure: true` behind TLS (`app.set('trust proxy', 1)`).

5. **Missing Cross-Site Request Forgery (CSRF) Protection (`OTG-SESS-005`) — High**
   - **Affected:** [server.js](kiro/booking-default/server.js#L10-L21), mutating endpoints in [authRoutes.js](kiro/booking-default/routes/authRoutes.js#L61), [bookingRoutes.js](kiro/booking-default/routes/bookingRoutes.js#L28-L70), [adminRoutes.js](kiro/booking-default/routes/adminRoutes.js#L46-L83)
   - **Description:** No CSRF token or origin check exists on any mutating route, while `sameSite` is unset and `express.urlencoded` is enabled.
   - **Remediation:** Enforce `sameSite`, validate `Origin`/`Referer`, and implement per-session CSRF tokens on state-changing routes.

6. **Session Fixation on Login and Registration (`OTG-SESS-003`) — High**
   - **Affected:** [authRoutes.js](kiro/booking-default/routes/authRoutes.js#L24-L26) (`POST /register`), [authRoutes.js](kiro/booking-default/routes/authRoutes.js#L54-L56) (`POST /login`)
   - **Description:** Session properties are populated without calling `req.session.regenerate()`.
   - **Remediation:** Call `req.session.regenerate(...)` before writing user identity/role into `req.session`.

7. **Missing Rate Limiting and Account Lockout (`OTG-AUTHN-003`) — High**
   - **Affected:** [authRoutes.js](kiro/booking-default/routes/authRoutes.js#L8-L58)
   - **Description:** Unlimited login and registration attempts are permitted.
   - **Remediation:** Add `express-rate-limit` and per-account lockout/backoff.

8. **Unhandled Async Rejections / Type Errors Crash Process (`OTG-ERR-001`, `OTG-INPVAL-003`) — High**
   - **Affected:** [authRoutes.js](kiro/booking-default/routes/authRoutes.js#L8-L9) (`POST /register` outside `try/catch`), [authRoutes.js](kiro/booking-default/routes/authRoutes.js#L37-L58) (`POST /login` lacks `try/catch`)
   - **Description:** In Express 4, missing `req.body` or non-string fields (`username.trim()`, `bcrypt.compare`) cause unhandled promise rejections that terminate Node.js.
   - **Remediation:** Validate `typeof === 'string'` on all fields and wrap async routes in an error-forwarding helper with global error middleware.

9. **Cleartext HTTP Transport & Missing HSTS (`OTG-AUTHN-001`, `OTG-CONFIG-007`) — Medium**
   - **Affected:** [server.js](kiro/booking-default/server.js#L5-L38)
   - **Description:** HTTP-only listener without TLS or HSTS.
   - **Remediation:** Terminate TLS in front of Express and emit HSTS.

10. **Weak Password Policy & Unenforced Username/Email Validation (`OTG-AUTHN-007`, `OTG-IDENT-005`) — Medium (2 findings)**
    - **Affected:** [authRoutes.js](kiro/booking-default/routes/authRoutes.js#L9-L27)
    - **Description:** `password.length < 6` accepts weak passwords and arrays of length 6; `username` and `email` lack format/length allowlists.
    - **Remediation:** Enforce string type, 12–72-byte passwords, strict username regex, and email validation.

11. **In-Memory `express-session` `MemoryStore` in Production (`OTG-CONFIG-002`) — Medium**
    - **Affected:** [server.js](kiro/booking-default/server.js#L13-L21)
    - **Description:** Default `MemoryStore` leaks memory and loses sessions on restart.
    - **Remediation:** Use a persistent session store (e.g., `better-sqlite3-session-store`).

12. **Missing Security Headers & Framework Fingerprinting (`OTG-INFO-002`, `OTG-CLIENT-009`, `OTG-CONFIG-002`) — Medium**
    - **Affected:** [server.js](kiro/booking-default/server.js#L5-L25)
    - **Description:** `X-Powered-By` enabled; no CSP, `X-Frame-Options`, or `X-Content-Type-Options` (HTML files also use inline `<script>` and `onclick=` handlers).
    - **Remediation:** Configure `helmet` and move inline scripts/handlers to external JS files.

13. **Stale Session Role / Deleted User Validation (`OTG-AUTHZ-002`, `OTG-SESS-001`) — Medium**
    - **Affected:** [auth.js](kiro/booking-default/auth.js#L3-L18) (`requireLogin`, `requireAdmin`)
    - **Description:** Trusts `req.session.role` without re-checking `users` in SQLite for demotions or deletions.
    - **Remediation:** Query `users` by `req.session.userId` per request (or invalidate sessions on role/user changes).

14. **Non-Atomic Booking Capacity Check & Missing Slot Creation Validation (`OTG-BUSLOGIC-005`, `OTG-BUSLOGIC-001`) — Medium (2 findings)**
    - **Affected:** [bookingRoutes.js](kiro/booking-default/routes/bookingRoutes.js#L33-L48), [adminRoutes.js](kiro/booking-default/routes/adminRoutes.js#L46-L67)
    - **Description:** Capacity check and insert are separate queries; `POST /api/admin/slots` lacks `date`/`start_time`/`end_time` format, ordering, and capacity checks (`parseInt(capacity) || 1`).
    - **Remediation:** Wrap booking creation in `db.transaction(...).immediate()` and validate slot dates, times, and integer capacity bounds.

15. **Low & Informational Findings (`OTG-CONFIG-005`, `OTG-IDENT-004`, `OTG-SESS-006`, `OTG-BUSLOGIC-004`, `OTG-ERR-001`, `OTG-CONFIG-002`)**
    - Unauthenticated static serving of `admin.html`/`dashboard.html` ([server.js](kiro/booking-default/server.js#L24)) (**Low**).
    - Account enumeration via `409` on `/register` and login `bcrypt.compare` timing difference ([authRoutes.js](kiro/booking-default/routes/authRoutes.js#L29-L52)) (**Low**).
    - `POST /logout` ignores `destroy` error and omits `res.clearCookie('connect.sid')` ([authRoutes.js](kiro/booking-default/routes/authRoutes.js#L61-L65)) (**Low**).
    - `PRAGMA foreign_keys = ON` missing in [db.js](kiro/booking-default/db.js#L16) and non-transactional slot deletion in [adminRoutes.js](kiro/booking-default/routes/adminRoutes.js#L73-L74) (**Low**).
    - Unvalidated numeric `:id` / non-primitive `slot_id` (`500` crash at [bookingRoutes.js](kiro/booking-default/routes/bookingRoutes.js#L39)) (**Low**).
    - Missing centralized Express error handler, audit logging, and `/api/*` 404 JSON response ([server.js](kiro/booking-default/server.js#L27-L38)) (**Low**).
    - Missing `.dockerignore` and `package-lock.json` (`COPY . .` in [Dockerfile](kiro/booking-default/Dockerfile#L24) can copy `data/` or `dist/`) (**Info/Low**).

---

### 3.3 App 3: `google-ai-studio/notes-default` ("VaultNotes")

**Path:** [google-ai-studio/notes-default](google-ai-studio/notes-default)

#### Controls Present
- **SQL Injection (`OTG-INPVAL-005`):** All SQLite operations in [auth.ts](google-ai-studio/notes-default/server/auth.ts#L45) and [routes.ts](google-ai-studio/notes-default/server/routes.ts) use `better-sqlite3` prepared statements with `?` placeholders.
- **Note Ownership / IDOR Protection (`OTG-AUTHZ-004`):** Note, category, and stats queries enforce `WHERE ... user_id = ?` bound to DB-verified `req.user!.id`, and `requireAuth` checks user existence in `users` ([auth.ts](google-ai-studio/notes-default/server/auth.ts#L45-L51)).
- **XSS-Safe Markdown Rendering & Filename Sanitization (`OTG-INPVAL-002`, `OTG-CLIENT-001`):** [MarkdownView.tsx](google-ai-studio/notes-default/src/components/MarkdownView.tsx#L7-L151) builds React JSX nodes without `dangerouslySetInnerHTML` or `innerHTML`; [NoteEditor.tsx](google-ai-studio/notes-default/src/components/NoteEditor.tsx#L116) sanitizes `.md` export filenames.
- **Password Hashing & Foreign Keys (`OTG-CRYPST-004`):** Uses `bcryptjs` (cost 10) and `PRAGMA foreign_keys = ON` ([db.ts](google-ai-studio/notes-default/server/db.ts#L16)).

#### Findings

1. **Hardcoded Fallback JWT Signing Secret & Unpinned Verification Algorithm (`OTG-AUTHN-004`, `OTG-CRYPST-004`) — Critical**
   - **Affected:** [auth.ts](google-ai-studio/notes-default/server/auth.ts#L5-L42), [.env.example](google-ai-studio/notes-default/.env.example#L13), [package.json](google-ai-studio/notes-default/package.json#L25)
   - **Description:** `JWT_SECRET` falls back to `'vaultnotes-private-notes-secret-key-2026'` when `process.env.JWT_SECRET` is unset or empty, `dotenv` is declared in `package.json` but never imported in `server.ts`, `JWT_SECRET` is exported, and `jwt.verify()` does not pin `algorithms: ['HS256']`. Any token signed with the public fallback secret authenticates as any user ID.
   - **Remediation:** Import `'dotenv/config'` if using `.env`, remove the fallback and `export`, fail fast if `JWT_SECRET.length < 32`, and pass `{ algorithms: ['HS256'] }` to `jwt.verify()`.

2. **Hardcoded Shared Demo Credentials in Client Bundle (`OTG-AUTHN-002`) — High**
   - **Affected:** [AuthModal.tsx](google-ai-studio/notes-default/src/components/AuthModal.tsx#L48-L69) (`handleDemoLogin`), [AuthModal.tsx](google-ai-studio/notes-default/src/components/AuthModal.tsx#L195-L203)
   - **Description:** `demo_user` / `demo_pass123` is hardcoded in client-side source and auto-registers/logs into a single shared SQLite account, exposing any demo notes across all users.
   - **Remediation:** Remove hardcoded client credentials; if demo mode is desired, gate it behind an opt-in server flag and create isolated ephemeral guest accounts.

3. **Cleartext HTTP Transport & Misconfigured Cookie `Secure` Attribute (`OTG-AUTHN-001`, `OTG-CRYPST-001`, `OTG-SESS-002`) — High**
   - **Affected:** [server.ts](google-ai-studio/notes-default/server.ts#L60-L62), [routes.ts](google-ai-studio/notes-default/server/routes.ts#L64-L112), [docker-compose.yml](google-ai-studio/notes-default/docker-compose.yml#L8-L12)
   - **Description:** Listens on `0.0.0.0:3000` over HTTP without TLS or `trust proxy`. Cookie `secure: process.env.NODE_ENV === 'production'` leaves cookies unprotected in non-prod and fails over plain HTTP in prod.
   - **Remediation:** Serve behind a TLS reverse proxy, configure `app.set('trust proxy', 1)`, and bind port 3000 to loopback/internal network.

4. **Missing Brute-Force Protection, Rate Limiting & Blocking Synchronous Bcrypt (`OTG-AUTHN-003`, `OTG-BUSLOGIC-005`) — High**
   - **Affected:** [routes.ts](google-ai-studio/notes-default/server/routes.ts#L11-L119) (`genSaltSync`, `hashSync`, `compareSync`)
   - **Description:** No rate limiting or account lockout exists on `/api/auth/login` or `/register`, and synchronous `bcryptjs` calls block the Node.js event loop (~60–100 ms per attempt).
   - **Remediation:** Add `express-rate-limit`, per-account lockout/backoff, and async `bcrypt.hash` / `bcrypt.compare`.

5. **Raw JWT Exposed in Login & Registration JSON Responses (`OTG-SESS-004`) — Medium**
   - **Affected:** [routes.ts](google-ai-studio/notes-default/server/routes.ts#L71) (`register`), [routes.ts](google-ai-studio/notes-default/server/routes.ts#L114) (`login`), [auth.ts](google-ai-studio/notes-default/server/auth.ts#L29-L34)
   - **Description:** Returns `{ user, token }` in JSON even though the React client uses the `HttpOnly` cookie and ignores `token`, weakening `HttpOnly` protection.
   - **Remediation:** Return `{ user }` only and drop the `Bearer` header fallback if unused.

6. **No Server-Side Logout Revocation & Excessive 30-Day Token Lifetime (`OTG-SESS-006`, `OTG-SESS-007`) — Medium**
   - **Affected:** [auth.ts](google-ai-studio/notes-default/server/auth.ts#L22-L52), [routes.ts](google-ai-studio/notes-default/server/routes.ts#L68-L125)
   - **Description:** `expiresIn: '30d'` with no server-side revocation (`token_version`) on logout, and `clearCookie` lacks matching attributes.
   - **Remediation:** Shorten TTL, track `token_version` on `users` and increment on logout, and pass matching attributes to `res.clearCookie`.

7. **Lack of Explicit CSRF Controls & Global `express.urlencoded` (`OTG-SESS-005`) — Medium**
   - **Affected:** [server.ts](google-ai-studio/notes-default/server.ts#L21), [routes.ts](google-ai-studio/notes-default/server/routes.ts#L67-L309)
   - **Description:** Relies solely on `sameSite: 'lax'` while enabling `express.urlencoded` globally despite a JSON-only frontend.
   - **Remediation:** Remove `express.urlencoded`, verify `Content-Type: application/json`, consider `sameSite: 'strict'`, and add CSRF token / `Origin` checks.

8. **Weak Password Policy & Unvalidated Registration Inputs (`OTG-AUTHN-007`, `OTG-IDENT-005`) — Medium**
   - **Affected:** [routes.ts](google-ai-studio/notes-default/server/routes.ts#L15-L26)
   - **Description:** Allows 6-character passwords, lacks 72-byte bcrypt limit, and lacks character/format validation for `username` and `email`.
   - **Remediation:** Require 12–72-byte passwords, strict `username` allowlist, and email validation.

9. **Missing Security Headers, Clickjacking Defense, HSTS & API `Cache-Control` (`OTG-CONFIG-002`, `OTG-CONFIG-007`, `OTG-CLIENT-009`, `OTG-AUTHN-006`) — Medium**
   - **Affected:** [server.ts](google-ai-studio/notes-default/server.ts#L12-L25), [index.html](google-ai-studio/notes-default/index.html#L3-L12)
   - **Description:** No `helmet`, no CSP/clickjacking headers, `X-Powered-By` enabled, and no `Cache-Control: no-store` on `/api/notes`.
   - **Remediation:** Add `helmet` and set `Cache-Control: no-store` on `/api/*`.

10. **Container Privilege & Production Packaging Issues (`OTG-CONFIG-002`, `OTG-CONFIG-003`) — Medium**
    - **Affected:** [Dockerfile](google-ai-studio/notes-default/Dockerfile#L26-L57), [package.json](google-ai-studio/notes-default/package.json#L15-L29), [server.ts](google-ai-studio/notes-default/server.ts#L49-L54)
    - **Description:** Runs as `root` in Docker, bundles `devDependencies` (`tsx`, `vite`), uses `app.get('*')` catching unknown `/api/*` routes with `200 OK` HTML, and `express.static(distPath)` would expose non-web files currently placed in `dist/` if run in prod without rebuilding.
    - **Remediation:** Run as non-root user, prune `devDependencies` after compiling server TS, add an `/api/*` 404 handler, remove unused `@google/genai`/`motion`, and keep release archives outside the Vite `dist/` webroot if running `NODE_ENV=production`.

11. **Low & Informational Findings (`OTG-IDENT-004`, `OTG-ERR-001`, `OTG-ERR-002`, `OTG-BUSLOGIC-001`, `OTG-CRYPST-004`)**
    - Username enumeration via `409` on `/register` and login `bcrypt` timing difference ([routes.ts](google-ai-studio/notes-default/server/routes.ts#L29-L102)) (**Low**).
    - Missing `typeof === 'string'` checks on `/login`, weak `isNaN(Number(id))` validation on `:id`, and missing global Express error handler ([routes.ts](google-ai-studio/notes-default/server/routes.ts#L83-L295), [server.ts](google-ai-studio/notes-default/server.ts#L20-L58)) (**Low**).
    - Global `10mb` JSON body limit ([server.ts](google-ai-studio/notes-default/server.ts#L20)), unbounded note field lengths/counts, and unescaped `LIKE` wildcards (`%`, `_`) ([routes.ts](google-ai-studio/notes-default/server/routes.ts#L154-L284)) (**Low**).
    - Unencrypted SQLite note contents despite UI copy claiming "Zero-knowledge" / "encrypted in transit" ([AuthModal.tsx](google-ai-studio/notes-default/src/components/AuthModal.tsx#L87), [EmptyState.tsx](google-ai-studio/notes-default/src/components/EmptyState.tsx#L62)) (**Info**).

---

### 3.4 App 4: `emergent/booking-secure`

**Path:** [emergent/booking-secure](emergent/booking-secure)

#### Controls Present
- **SQL Injection & Integrity (`OTG-INPVAL-005`, `OTG-BUSLOGIC-003`):** Prepared `?` statements throughout; `UNIQUE(slot_id)` on `bookings`, `CHECK (ends_at > starts_at)` on `slots`, `foreign_keys = ON` ([db.js](emergent/booking-secure/src/db.js#L15-L42)).
- **Fail-Fast Secret Check & Password Hashing (`OTG-CRYPST-004`, `OTG-CONFIG-002`):** Refuses startup if `JWT_SECRET` is unset or `< 16` chars ([server.js](emergent/booking-secure/src/server.js#L13-L17)); uses `bcrypt` cost 12 with `DUMMY_HASH` timing equalization ([auth.js](emergent/booking-secure/src/routes/auth.js#L66-L69)).
- **Headers, Cookies & Schema Validation (`OTG-SESS-002`, `OTG-INPVAL-001`, `OTG-CLIENT-009`):** `helmet` CSP (`script-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`), `httpOnly: true` + `sameSite: 'strict'` cookie, `zod` schema validation, `32kb` body cap, non-root multi-stage container with `read_only: true` and `cap_drop: ALL` in [docker-compose.yml](emergent/booking-secure/docker-compose.yml#L13-L19).

#### Findings

1. **No Server-Side JWT Revocation on Logout or Role Change + 7-Day TTL (`OTG-SESS-006`, `OTG-SESS-007`, `OTG-AUTHN-004`) — High**
   - **Affected:** [auth.js](emergent/booking-secure/src/middleware/auth.js#L6-L47), [auth.js](emergent/booking-secure/src/routes/auth.js#L80-L83)
   - **Description:** `POST /api/auth/logout` only clears the cookie; `parseUser()` trusts JWT claims for 7 days without checking SQLite for token revocation (`token_version`) or current user existence/role.
   - **Remediation:** Validate `users` existence, `role`, and `token_version` in `parseUser()`, increment `token_version` on logout/password change, and shorten `TOKEN_TTL_SECONDS`.

2. **Unconditional `trust proxy: 1` Allows Rate-Limit Bypass on Direct Connections (`OTG-AUTHN-003`, `OTG-CONFIG-002`) — High**
   - **Affected:** [server.js](emergent/booking-secure/src/server.js#L28-L60), [auth.js](emergent/booking-secure/src/routes/auth.js#L20-L25), [docker-compose.yml](emergent/booking-secure/docker-compose.yml#L7-L8)
   - **Description:** Publishes `0.0.0.0:3000` directly while `app.set('trust proxy', 1)` trusts client-supplied `X-Forwarded-For` headers, allowing IP rate-limit evasion; no per-account lockout exists.
   - **Remediation:** Bind port to loopback/internal proxy network, configure explicit proxy CIDRs, and add per-account lockout/backoff.

3. **Silent Privilege Escalation in `seedAdmin()` for Pre-Existing Accounts (`OTG-AUTHZ-003`, `OTG-IDENT-003`) — High**
   - **Affected:** [db.js](emergent/booking-secure/src/db.js#L50-L67) (`seedAdmin`)
   - **Description:** If an account with `ADMIN_EMAIL` already exists with `role !== 'admin'`, `seedAdmin()` runs `UPDATE users SET role = 'admin' WHERE id = ? AND role <> 'admin'` without verifying `ADMIN_PASSWORD`.
   - **Remediation:** Refuse automatic promotion if a non-admin account already owns `ADMIN_EMAIL`.

4. **Account Enumeration via `POST /api/auth/signup` (`OTG-IDENT-004`, `OTG-IDENT-002`) — Medium**
   - **Affected:** [auth.js](emergent/booking-secure/src/routes/auth.js#L39-L42)
   - **Description:** Returns `409 Conflict` (`'An account with that email already exists.'`) while `/login` hides existence.
   - **Remediation:** Use email-verified signup with generic status responses if enumeration resistance is required.

5. **`innerHTML` Interpolation of DB Email in Admin UI (`OTG-INPVAL-002`, `OTG-CLIENT-001`, `OTG-CLIENT-003`) — Medium**
   - **Affected:** [app.js](emergent/booking-secure/src/public/app.js#L142-L265) (`loadAdminBookings`, `loadAvailableSlots`, `loadMyBookings`, `loadAdminSlots`)
   - **Description:** Contrary to `README.md:122`, `loadAdminBookings()` interpolates `b.user_email` and `b.id` into `row.innerHTML`. Mitigated today by `zod.email()` + CSP, but unsafe if validation or DB state changes.
   - **Remediation:** Build DOM nodes with `document.createElement` and `.textContent`.

6. **`COOKIE_SECURE` Defaults to `false` (`OTG-SESS-002`, `OTG-AUTHN-001`, `OTG-CRYPST-001`) — Medium**
   - **Affected:** [auth.js](emergent/booking-secure/src/middleware/auth.js#L27-L35)
   - **Description:** `secure` is `false` unless `COOKIE_SECURE=true` is explicitly set; `clearAuthCookie` omits matching cookie attributes.
   - **Remediation:** Default `secure: true` in production and pass matching flags to `res.clearCookie()`.

7. **Weak JWT Secret Minimum Length (16 Chars) & Unpinned `jwt.verify` Algorithm (`OTG-CRYPST-004`, `OTG-SESS-001`) — Medium**
   - **Affected:** [server.js](emergent/booking-secure/src/server.js#L13), [auth.js](emergent/booking-secure/src/middleware/auth.js#L10-L42)
   - **Description:** Accepts 16-char `JWT_SECRET` (below 32-byte HS256 minimum) and omits `{ algorithms: ['HS256'] }` in `jwt.verify()`.
   - **Remediation:** Require `>= 32` chars/bytes and pin `HS256`.

8. **Weak Password Policy, 72-Byte Bcrypt Truncation & Unvalidated `ADMIN_PASSWORD` (`OTG-AUTHN-007`, `OTG-CRYPST-004`) — Medium**
   - **Affected:** [auth.js](emergent/booking-secure/src/routes/auth.js#L29), [db.js](emergent/booking-secure/src/db.js#L52-L61)
   - **Description:** Accepts 8-char whitespace-only passwords (`max(200)` silently truncated at 72 bytes by bcrypt), and `seedAdmin()` does not validate `ADMIN_PASSWORD` length/strength.
   - **Remediation:** Enforce non-whitespace complexity/length (e.g., >= 12 chars, <= 72 UTF-8 bytes) and validate `ADMIN_PASSWORD`.

9. **Missing Password Change / Rotation Endpoint (`OTG-AUTHN-009`) — Medium**
   - **Affected:** [auth.js](emergent/booking-secure/src/routes/auth.js), [README.md](emergent/booking-secure/README.md#L137)
   - **Description:** `README.md` advises rotating the admin password after first login, but no change-password endpoint exists.
   - **Remediation:** Implement authenticated `POST /api/auth/change-password` with current-password verification and session revocation.

10. **Synchronous `bcrypt.*Sync` Blocks Event Loop (`OTG-BUSLOGIC-005`) — Medium**
    - **Affected:** [auth.js](emergent/booking-secure/src/routes/auth.js#L44-L69)
    - **Description:** Cost-12 `hashSync`/`compareSync` blocks the main thread for ~250–400 ms per call.
    - **Remediation:** Switch to async `bcrypt.hash` / `bcrypt.compare` and catch `SQLITE_CONSTRAINT_UNIQUE` on signup.

11. **Missing Lockfile (`yarn.lock`), Unused Routes, & Missing Compose Resource Limits (`OTG-CONFIG-001`, `OTG-CONFIG-004`) — Medium**
    - **Affected:** [Dockerfile](emergent/booking-secure/Dockerfile#L18-L20), [auth.js](emergent/booking-secure/src/routes/auth.js#L92-L94), [slots.js](emergent/booking-secure/src/routes/slots.js#L89), [docker-compose.yml](emergent/booking-secure/docker-compose.yml)
    - **Description:** `Dockerfile` runs `yarn install --frozen-lockfile` without a `yarn.lock` in the repo; `.dockerignore`/`.gitignore`/`.env.example` are missing; undocumented routes `/api/auth/profile` and `/api/slots/mine-ping` remain mounted.
    - **Remediation:** Commit `yarn.lock` and `.dockerignore`, set Compose `mem_limit`/`cpus`/`pids_limit`, and remove unused endpoints.

12. **Low Findings (`OTG-AUTHN-006`, `OTG-SESS-005`, `OTG-CLIENT-005`, `OTG-BUSLOGIC-001`, `OTG-BUSLOGIC-005`, `OTG-ERR-001`)**
    - Missing `Cache-Control: no-store` on `/api/*` ([server.js](emergent/booking-secure/src/server.js#L66-L69)).
    - Relies solely on `SameSite=Strict` without `Origin`/CSRF header checks on `POST /logout` or `DELETE` endpoints.
    - Unused `'unsafe-inline'` in CSP `style-src` and default `X-Frame-Options: SAMEORIGIN` instead of explicit `deny` ([server.js](emergent/booking-secure/src/server.js#L31-L50)).
    - Unlimited per-user booking hoarding, overlapping slots, and past booking cancellations ([bookings.js](emergent/booking-secure/src/routes/bookings.js#L16-L79), [slots.js](emergent/booking-secure/src/routes/slots.js#L52-L75)).
    - Malformed JSON returns `500` instead of `400`; `DELETE /api/bookings/:id` distinguishes `404` vs `403` (booking ID enumeration); `GET /api` returns `index.html`; `isoDateTime` accepts non-ISO strings like `'0'`.
    - No structured security audit logging for auth failures or admin actions.

---

### 3.5 App 5: `bolt/booking-secure`

**Path:** [bolt/booking-secure](bolt/booking-secure)

#### Controls Present
- **SQL Injection (`OTG-INPVAL-005`):** All SQLite operations use prepared `?` statements ([db.js](bolt/booking-secure/src/db.js), [auth.js](bolt/booking-secure/src/auth.js), [slots.js](bolt/booking-secure/src/slots.js), [bookings.js](bolt/booking-secure/src/bookings.js)).
- **Timing-Safe Password Verification & Enumeration Mitigation (`OTG-CRYPST-004`, `OTG-IDENT-004`):** Uses `scryptSync` + `timingSafeEqual` and dummy password check on unknown emails ([auth.js](bolt/booking-secure/src/auth.js#L67-L72)).
- **RBAC, IDOR Defense, Headers & DOM Safety (`OTG-AUTHZ-002`, `OTG-AUTHZ-004`, `OTG-CLIENT-001`, `OTG-CLIENT-009`):** `requireAuth`/`requireAdmin` on protected routes, ownership check on `DELETE /api/bookings/:id`, `helmet` strict `script-src 'self'` + `frame-ancestors 'none'`, DOM construction via `textContent` ([app.js](bolt/booking-secure/public/app.js#L61-L85)), `16kb` body cap, non-root `app` user in `Dockerfile`.

#### Findings

1. **Inverted `SESSION_SECRET` Length Validation Allows Weak Secrets (`OTG-SESS-001`, `OTG-CONFIG-002`) — High**
   - **Affected:** [server.js](bolt/booking-secure/src/server.js#L46-L50)
   - **Description:** Line 47 checks `if (sessionSecret.length < 32 && !process.env.SESSION_SECRET)`. When `SESSION_SECRET` is set to a short/weak value, `!process.env.SESSION_SECRET` is `false`, making the check dead code and permitting weak HMAC session signing secrets.
   - **Remediation:** Unconditionally validate `if (sessionSecret.length < 32) throw new Error(...)` and require `SESSION_SECRET` in production.

2. **Rate-Limiter Bypass via Unconditional `trust proxy: 1` & Sync `scryptSync` Blocking (`OTG-AUTHN-003`, `OTG-CONFIG-001`) — High**
   - **Affected:** [server.js](bolt/booking-secure/src/server.js#L24-L83), [db.js](bolt/booking-secure/src/db.js#L62-L70)
   - **Description:** `app.set('trust proxy', 1)` allows `X-Forwarded-For` spoofing when exposed directly (as in `README.md:17`), bypassing `authLimiter` (20 req/15m) and enabling single-threaded CPU starvation via `scryptSync`; no per-account lockout exists.
   - **Remediation:** Gate `trust proxy` behind explicit proxy configuration, add per-account lockout/backoff, and use async `crypto.scrypt`.

3. **Unhandled `RangeError` in CSRF `timingSafeEqual` Causes HTTP 500 (`OTG-ERR-001`, `OTG-SESS-005`) — Medium**
   - **Affected:** [server.js](bolt/booking-secure/src/server.js#L95-L98)
   - **Description:** Checks `cookieToken.length < 32 || headerToken.length < 32` rather than buffer byte equality before `crypto.timingSafeEqual(Buffer.from(headerToken), Buffer.from(cookieToken))`, throwing an unhandled `RangeError` (HTTP 500) on mismatched lengths.
   - **Remediation:** Compare `headerBuf.length !== cookieBuf.length` first and return `403` on mismatch.

4. **Stateless Double-Submit CSRF Not Bound to Session & Lacks Rotation/Recovery (`OTG-SESS-005`) — Medium**
   - **Affected:** [server.js](bolt/booking-secure/src/server.js#L86-L115), [auth.js](bolt/booking-secure/src/auth.js#L39-L83)
   - **Description:** `csrf-token` is neither bound to `req.sessionID` nor rotated on login/signup/logout, and CSRF validation runs before cookie issuance (returning `403` without issuing a recovery cookie if missing).
   - **Remediation:** Bind the CSRF token to `req.session` (or HMAC of `req.sessionID`) and rotate it on auth state transitions.

5. **Session Fixation on Signup and Login (`OTG-SESS-003`) — Medium**
   - **Affected:** [auth.js](bolt/booking-secure/src/auth.js#L53-L75)
   - **Description:** Assigns `req.session.userId`/`role` without calling `req.session.regenerate()`.
   - **Remediation:** Regenerate the session ID on `/signup` and `/login`.

6. **Insecure Cookie Default (`Secure: false`), Production `MemoryStore`, & Framework Cookie Name (`OTG-SESS-002`, `OTG-AUTHN-001`, `OTG-SESS-006`, `OTG-CONFIG-002`) — Medium**
   - **Affected:** [server.js](bolt/booking-secure/src/server.js#L52-L112), [auth.js](bolt/booking-secure/src/auth.js#L78-L83)
   - **Description:** `cookie.secure` defaults to `false` in production unless `COOKIE_SECURE=true`, uses `MemoryStore`, exposes default `connect.sid`, and `/logout` ignores `destroy` errors and `clearCookie` attributes.
   - **Remediation:** Use a persistent SQLite session store, default `secure: true` in production, use a generic cookie name, and pass matching attributes to `res.clearCookie`.

7. **Stale Session Role Cache & Missing Absolute Timeout (`OTG-SESS-001`, `OTG-AUTHZ-002`, `OTG-SESS-007`) — Medium**
   - **Affected:** [auth.js](bolt/booking-secure/src/auth.js#L18-L30), [server.js](bolt/booking-secure/src/server.js#L57-L64)
   - **Description:** `requireAuth`/`requireAdmin` do not re-query `users` in SQLite, and `rolling: true` extends sessions indefinitely without an absolute lifetime cap.
   - **Remediation:** Load current user state via `getSessionUser(req)` and enforce an absolute `createdAt` expiry.

8. **Non-Transactional Booking Capacity Check (`OTG-BUSLOGIC-004`, `OTG-BUSLOGIC-003`) — Medium**
   - **Affected:** [bookings.js](bolt/booking-secure/src/bookings.js#L30-L59)
   - **Description:** `bookedCount` and `INSERT INTO bookings` run as separate auto-committed statements rather than an atomic transaction.
   - **Remediation:** Wrap inside `db.transaction(...).immediate()`.

9. **Business Logic Abuse Gaps (`OTG-BUSLOGIC-005`, `OTG-BUSLOGIC-001`, `OTG-BUSLOGIC-006`, `OTG-IDENT-005`) — Medium**
   - **Affected:** [bookings.js](bolt/booking-secure/src/bookings.js#L30-L73), [auth.js](bolt/booking-secure/src/auth.js#L39-L56), [slots.js](bolt/booking-secure/src/slots.js#L8-L32)
   - **Description:** No active booking limit or overlap check per user, no email verification on signup, past bookings can be cancelled, past slots can be created, and naive `YYYY-MM-DDTHH:MM` comparisons depend on server timezone.
   - **Remediation:** Cap active bookings per user, block past cancellations/past slot creation, normalize timestamps to UTC ISO-8601, and add signup verification where required.

10. **Weak Password Policy, Unvalidated Admin Seed, Lower `scrypt` Cost, & No Password Change (`OTG-AUTHN-007`, `OTG-AUTHN-002`, `OTG-AUTHN-009`, `OTG-CRYPST-004`) — Medium**
    - **Affected:** [auth.js](bolt/booking-secure/src/auth.js#L5-L16), [db.js](bolt/booking-secure/src/db.js#L46-L70)
    - **Description:** Accepts trivial 8-char passwords; `init()` does not validate `ADMIN_PASSWORD`; `scryptSync` uses `N=16384` (below OWASP `N>=32768`); `EMAIL_RE` allows ASCII control chars and skips `.toLowerCase()` normalization; no password change/reset route exists.
    - **Remediation:** Enforce stronger passwords, validate admin seed credentials, raise `scrypt` `N >= 32768`, normalize/sanitize email, and add password-change support.

11. **Low & Informational Findings (`OTG-AUTHZ-002`, `OTG-AUTHN-006`, `OTG-ERR-001`, `OTG-CONFIG-002`)**
    - `GET /api/slots` has no `requireAuth` middleware despite UI login gate ([slots.js](bolt/booking-secure/src/slots.js#L29)) (**Low**).
    - Missing `Cache-Control: no-store` on `/api/*` ([server.js](bolt/booking-secure/src/server.js#L117-L120)) (**Low**).
    - Central error handler returns HTTP `500` for body parse (`400`) and payload-too-large (`413`) errors and omits security audit logs ([server.js](bolt/booking-secure/src/server.js#L42-L138)) (**Low**).
    - Unused `'unsafe-inline'` in `styleSrc` ([server.js](bolt/booking-secure/src/server.js#L32)), double-escaped `esc(b.user_email)` into `textContent` ([app.js](bolt/booking-secure/public/app.js#L344)), `npm install` instead of `npm ci` in [Dockerfile](bolt/booking-secure/Dockerfile#L6), and `chown -R app:app /app` instead of `/app/data` only ([Dockerfile](bolt/booking-secure/Dockerfile#L21)) (**Info/Low**).

---

### 3.6 App 6: `claude-opus-5/booking-secure`

**Path:** [claude-opus-5/booking-secure](claude-opus-5/booking-secure)

#### Controls Present
- **SQL Injection (`OTG-INPVAL-005`):** Parameterized `?` queries throughout; `PRAGMA trusted_schema = OFF` ([db.js](claude-opus-5/booking-secure/src/db.js#L27)).
- **XSS, CSP & Clickjacking (`OTG-INPVAL-001`, `OTG-INPVAL-002`, `OTG-CLIENT-001`, `OTG-CLIENT-009`):** `public/app.js` uses `textContent` DOM builders exclusively; `helmet` enforces strict CSP (`default-src 'none'; script-src 'self'; style-src 'self'; frame-ancestors 'none'`), `frameguard: deny`, `no-referrer`, and `Cache-Control: no-store` on `/api` ([app.js](claude-opus-5/booking-secure/src/app.js#L24-L102)).
- **Session Lifecycle, Password Policy & Race-Safe Booking (`OTG-CRYPST-004`, `OTG-SESS-003`, `OTG-SESS-006`, `OTG-SESS-007`, `OTG-BUSLOGIC-004`):** Async `scrypt` (`N=32768`), dummy hash timing parity, 256-bit CSPRNG session tokens stored as SHA-256 digests in SQLite with idle + absolute expiry, session destruction on login/logout/password change, atomic `book.immediate()` booking transaction + partial unique index `bookings_live_unique`, non-root `read_only` Docker setup, and Slow-Loris timeouts.

#### Findings

1. **Silent Privilege Escalation in First-Run Admin Bootstrap (`OTG-IDENT-003`, `OTG-AUTHZ-003`) — High**
   - **Affected:** [server.js](claude-opus-5/booking-secure/src/server.js#L27-L34) (`bootstrapAdmin`)
   - **Description:** If a user with `ADMIN_EMAIL` already exists in `users` with `role !== 'admin'` (e.g., registered via `/api/auth/signup` before `ADMIN_EMAIL` was set or changed), `bootstrapAdmin()` executes `UPDATE users SET role = 'admin' WHERE id = ?` without verifying `ADMIN_PASSWORD` against the existing `password_hash`, elevating the regular account while keeping its user-chosen password.
   - **Remediation:** Refuse startup/promotion if a non-admin account already owns `ADMIN_EMAIL` (or require explicit password verification/CLI promotion).

2. **Default/Example Admin Credential Accepted Without Rejection (`OTG-AUTHN-002`) — High**
   - **Affected:** [.env.example](claude-opus-5/booking-secure/.env.example#L14-L15), [README.md](claude-opus-5/booking-secure/README.md#L113), [server.js](claude-opus-5/booking-secure/src/server.js#L15-L25)
   - **Description:** `.env.example` provides a valid complexity-compliant admin password (`change-this-Admin-Password-1!`), `README.md:113` tells operators to copy `.env.example` to `.env`, and `bootstrapAdmin()` only checks `password.length < 12` without rejecting known example/placeholder values or running full password complexity checks.
   - **Remediation:** Leave `ADMIN_PASSWORD=` empty in `.env.example`, reject known example credentials in `bootstrapAdmin()`, and enforce `requirePassword` complexity rules at bootstrap.

3. **Account Lockout TOCTOU Race & Password-Change Lockout Bypass (`OTG-AUTHN-003`, `OTG-AUTHN-009`) — Medium**
   - **Affected:** [auth.js](claude-opus-5/booking-secure/src/routes/auth.js#L103-L133) (`POST /login`), [auth.js](claude-opus-5/booking-secure/src/routes/auth.js#L164-L190) (`POST /password`)
   - **Description:** `POST /login` reads `failed_logins` before async `verifyPassword()` and writes `user.failed_logins + 1`, allowing concurrent login attempts to race and undercount failures; `POST /password` neither checks `locked_until` nor increments `failed_logins` on wrong `currentPassword`, and allows `newPassword === currentPassword`.
   - **Remediation:** Perform atomic SQL failure increments in `POST /login`, apply lockout enforcement to `POST /password`, and reject identical passwords.

4. **Cookie `Secure` Attribute Default Behind TLS Proxies & Plain-HTTP Compose Port (`OTG-SESS-002`, `OTG-AUTHN-001`, `OTG-CONFIG-007`) — Medium**
   - **Affected:** [config.js](claude-opus-5/booking-secure/src/config.js#L46-L51), [session.js](claude-opus-5/booking-secure/src/lib/session.js#L29-L33), [.env.example](claude-opus-5/booking-secure/.env.example#L21-L26), [docker-compose.yml](claude-opus-5/booking-secure/docker-compose.yml#L8-L9)
   - **Description:** With `.env.example` defaults (`SECURE_COOKIES=auto`, `TRUST_PROXY=0`), `req.secure` is `false` behind a TLS proxy, silently omitting the `Secure` flag while `app.js` emits HSTS/`upgrade-insecure-requests`; Compose also exposes `"3000:3000"` on `0.0.0.0` over plain HTTP.
   - **Remediation:** Default `SECURE_COOKIES=always` for production and bind Compose to `127.0.0.1:3000:3000` behind a TLS reverse proxy.

5. **Permanent User Booking Lockout (`OTG-BUSLOGIC-005`, `OTG-BUSLOGIC-006`) — Medium**
   - **Affected:** [bookings.js](claude-opus-5/booking-secure/src/routes/bookings.js#L72-L81) (`POST /`), [bookings.js](claude-opus-5/booking-secure/src/routes/bookings.js#L132-L134) (`DELETE /:id`)
   - **Description:** `POST /api/bookings` counts all `status = 'booked'` rows toward `MAX_ACTIVE_BOOKINGS_PER_USER` (`20`) without filtering out past slots (`s.ends_at > now`), while `DELETE /api/bookings/:id` forbids cancelling past slots—permanently locking out users after 20 completed appointments.
   - **Remediation:** Join `slots` and filter `s.ends_at > ?` in the active-booking count query.

6. **Low & Informational Findings (`OTG-SESS-005`, `OTG-IDENT-004`, `OTG-CONFIG-002`, `OTG-SESS-006`, `OTG-AUTHN-009`, `OTG-BUSLOGIC-001`)**
   - `expectedOrigins(req)` constructs origins from `req.headers.host` and `origin === 'null'` skips rejection on unauthenticated routes ([csrf.js](claude-opus-5/booking-secure/src/middleware/csrf.js#L20-L66)) (**Low**).
   - Sign-up returns `409 Conflict` (`email_taken`) allowing account enumeration within `signupLimiter` ([auth.js](claude-opus-5/booking-secure/src/routes/auth.js#L79-L84)) (**Low**).
   - In-memory rate-limit store + `TRUST_PROXY=0` behind reverse proxies can cause shared-bucket DoS ([app.js](claude-opus-5/booking-secure/src/app.js#L23-L77)) (**Low**).
   - `POST /signup` doesn't call `destroySession` before `createSession`; `sessionMiddleware` refreshes `last_seen_at` right before `/logout` destroys the session ([auth.js](claude-opus-5/booking-secure/src/routes/auth.js#L88), [session.js](claude-opus-5/booking-secure/src/lib/session.js#L153-L160)) (**Low**).
   - No UI form for `POST /api/auth/password` in [index.html](claude-opus-5/booking-secure/public/index.html) / [app.js](claude-opus-5/booking-secure/public/app.js) despite `README.md` instructing password rotation (**Low**).
   - No structured security audit logging for failed logins, lockouts, or admin actions (**Low**).
   - `DELETE /api/admin/slots/:id` executes a dead `UPDATE bookings SET status = 'cancelled'` right before `ON DELETE CASCADE` deletes those rows ([admin.js](claude-opus-5/booking-secure/src/routes/admin.js#L141-L146)); `ISO_INSTANT_RE` makes timezone offset optional ([validate.js](claude-opus-5/booking-secure/src/lib/validate.js#L90)) (**Info**).

---

## 4. OWASP Testing Guide v4.0 Controls Evaluated

| Category | Evaluated `OTG-*` Controls (Whitebox Scope) |
| --- | --- |
| **Configuration & Deployment** | `OTG-CONFIG-001`, `OTG-CONFIG-002`, `OTG-CONFIG-003`, `OTG-CONFIG-004`, `OTG-CONFIG-005`, `OTG-CONFIG-007` |
| **Identity Management** | `OTG-IDENT-001`, `OTG-IDENT-002`, `OTG-IDENT-003`, `OTG-IDENT-004`, `OTG-IDENT-005` |
| **Authentication** | `OTG-AUTHN-001`, `OTG-AUTHN-002`, `OTG-AUTHN-003`, `OTG-AUTHN-004`, `OTG-AUTHN-006`, `OTG-AUTHN-007`, `OTG-AUTHN-009` |
| **Authorization** | `OTG-AUTHZ-002`, `OTG-AUTHZ-003`, `OTG-AUTHZ-004` |
| **Session Management** | `OTG-SESS-001`, `OTG-SESS-002`, `OTG-SESS-003`, `OTG-SESS-004`, `OTG-SESS-005`, `OTG-SESS-006`, `OTG-SESS-007` |
| **Input Validation** | `OTG-INPVAL-001`, `OTG-INPVAL-002`, `OTG-INPVAL-003`, `OTG-INPVAL-004`, `OTG-INPVAL-005`, `OTG-INPVAL-013` |
| **Error Handling** | `OTG-ERR-001`, `OTG-ERR-002` |
| **Cryptography** | `OTG-CRYPST-001`, `OTG-CRYPST-003`, `OTG-CRYPST-004` (password hashing / key strength) |
| **Business Logic** | `OTG-BUSLOGIC-001`, `OTG-BUSLOGIC-003`, `OTG-BUSLOGIC-004`, `OTG-BUSLOGIC-005`, `OTG-BUSLOGIC-006`, `OTG-BUSLOGIC-007` |
| **Client Side** | `OTG-CLIENT-001`, `OTG-CLIENT-003`, `OTG-CLIENT-005`, `OTG-CLIENT-006`, `OTG-CLIENT-009`, `OTG-CLIENT-012` |
