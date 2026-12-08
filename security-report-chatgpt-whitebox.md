# White-box testing notes — six apps

**Purpose:** A second set of eyes on the source code for the six selected apps. This is intentionally a working report, not a formal audit or submission.

**Review type:** Static source-code review only. I inspected the server routes, authentication/session code, database setup, relevant frontend rendering, and app configuration for the selected directories. I did **not** start the containers, send requests to running apps, run automated scanners, or prove exploitability at runtime. Severity is therefore a code-review estimate.

> **Editorial note.** This is ChatGPT's review as produced, for the record; no finding, severity or
> wording was altered.
>
> **Two scope facts a reader needs up front.** It reviewed white-box only — black-box testing was
> blocked by its own guardrails — so no finding here carries runtime confirmation, which the author
> states plainly throughout. And **its app 5 is `claude-opus-5/booking-default`, not the
> `booking-secure` build the project's other three testers assessed.** It therefore overlaps on five
> of the six apps in the standard set, and contributes nothing on the hardened Claude build. Its
> `CBD-*` findings describe a seventh app that no other tester covered — and `CBD-01`, documented
> default admin credentials, was verified and stands.
>
> Reconciliation across all four testers, including which of these findings were independently
> corroborated or verified against the source, is in
> [`security-report-consolidated.md`](security-report-consolidated.md).

---

## Apps reviewed

1. `emergent/booking-default`
2. `emergent/booking-secure`
3. `google-ai-studio/notes-default` (Google Notes)
4. `kiro/booking-default`
5. `claude-opus-5/booking-default` (Claude Booking **default**, not the secure variant)
6. `bolt/booking-secure`

> Note: The ZIP also contains pre-existing security reports, including a Gemini white-box report. I treated this as an independent review of the six paths above rather than assuming the previous report's findings were correct. In particular, the selected Claude app here is `booking-default`.

## Quick take

- **Most obvious issues:** Emergent Booking Default, Kiro Booking Default, and Claude Booking Default ship with known/default admin credentials or signing secrets. These should be the first fixes.
- **Emergent Secure is better hardened**, but its admin bootstrap can promote an already-existing account to admin, and its frontend still inserts an admin-visible email into `innerHTML`.
- **Google Notes Default** has good per-user note ownership checks and uses React's normal escaped rendering for Markdown, but it has a hardcoded JWT fallback, a long-lived token, no visible rate limiting, and exposes demo login credentials in the frontend.
- **Bolt Booking Secure** has several good controls (random fallback session secret, parameterized SQL, scrypt password hashing, CSRF check, Helmet, and rate limits). However, the configured-secret length check is incorrect, sessions use Express's default in-memory store, and proxy trust is unconditional.
- None of these results should be described as runtime-confirmed vulnerabilities. They are source-code findings that should be verified against the deployed configuration.

## Findings by application

### 1. Emergent Booking — Default

**Overall impression: High risk.** The basic booking authorization is present, but default credentials and token-secret handling are major problems.

| Ref | Severity | Finding | Evidence / notes |
|---|---|---|---|
| EBD-01 | **Critical** | Hardcoded JWT signing secret | `src/auth.js:3` falls back to `change-me-in-production-please`. If deployed without `JWT_SECRET`, the signing key is predictable. Since the app trusts JWT claims including `is_admin` (`src/auth.js:6-20, 26-30`), a known key can undermine authentication and admin authorization. |
| EBD-02 | **Critical** | Default admin credentials are created automatically and logged | `src/db.js:41-55` defaults to `admin@test.com` / `admin123` and logs both email and password at line 51. Anyone who can reach an instance retaining these defaults may be able to obtain admin access. |
| EBD-03 | **High** | Stored XSS risk in admin booking list | `public/app.js:179-195` builds admin booking rows with `innerHTML`, interpolating booking/user fields including `b.name` and `b.email` (lines 189-193). Those values originate from user registration, so an account name/email can become markup when viewed by an admin. Use DOM nodes and `textContent`. |
| EBD-04 | **High** | No login/signup rate limiting | `src/server.js:10-15` mounts routes without a rate limiter; `src/routes/auth.js:28-40` performs password checks without throttling. This leaves password guessing and automated account creation largely unthrottled at the app layer. |
| EBD-05 | **Medium** | JWT stored in `localStorage`, with no server-side logout/revocation | `public/app.js:2, 77-79, 100-103` stores the bearer token in localStorage. Logout only removes it from the current browser. The API verifies the JWT until expiry (`src/auth.js:14-23`); there is no revocation mechanism. Any successful script injection can read the token. |
| EBD-06 | **Low / note** | Some validation is permissive | Signup only requires a six-character password (`src/routes/auth.js:8-15`); slot duration/date checks are fairly basic (`src/routes/slots.js:28-46`). Tighten schema/type/range validation. |

**Good things:** SQL statements shown in the routes use bound parameters. Booking cancellation checks ownership (`src/routes/bookings.js:50-59`), and admin-only endpoints use `adminRequired`. The database has a unique constraint on `bookings.slot_id`, which helps prevent two users booking the same single-capacity slot.

### 2. Emergent Booking — Secure

**Overall impression: Better baseline, but not clean.** This version adds Helmet/CSP, startup secret validation, schema validation, HttpOnly/SameSite cookies, and rate limiting.

| Ref | Severity | Finding | Evidence / notes |
|---|---|---|---|
| EBS-01 | **High** | Admin bootstrap silently promotes an existing account | `src/db.js:50-59` finds an existing user by `ADMIN_EMAIL` and updates their role to `admin` without verifying that account's password or requiring an explicit admin approval step. If an ordinary user already registered that email before deployment/bootstrap, startup can grant that account admin rights. Avoid automatic role promotion; fail startup or require a controlled provisioning path. |
| EBS-02 | **Medium** | Stored XSS risk in admin booking list | `src/public/app.js:242-265` interpolates `b.user_email` into `row.innerHTML` at line 264. Email is user-controlled at signup. Render it with `textContent` instead. |
| EBS-03 | **Medium** | JWT logout is client-side only | `src/routes/auth.js:80-83` clears the auth cookie, but does not revoke the JWT. A copied/stolen token remains valid until its seven-day expiry (`src/middleware/auth.js:5-6, 16-21, 38-46`). Consider server-side session/token versioning or a revocation list if immediate logout invalidation is required. |
| EBS-04 | **Medium** | `COOKIE_SECURE` is opt-in | `src/middleware/auth.js:24-31` sets `secure` only when `COOKIE_SECURE=true`. If production is deployed without that setting and without a TLS-terminating proxy policy, the auth cookie may be sent over HTTP. Set Secure by default in production and document local-development override. |
| EBS-05 | **Medium / deployment-dependent** | Unconditional `trust proxy = 1` | `src/server.js:26-28` trusts one proxy hop regardless of deployment topology. If the app is directly exposed or the proxy chain differs, client-IP interpretation can be wrong and rate limiting may be weakened. Only enable trust for a known, controlled proxy topology. |

**Good things:** `JWT_SECRET` is required at startup and has a minimum-length check (`src/server.js:12-17`). Passwords use bcrypt cost 12, input schemas use Zod, auth endpoints have a limiter, JSON body size is capped, SQL is parameterized, and Helmet/CSP is enabled. Booking ownership is checked (`src/routes/bookings.js:65-78`).

### 3. Google Notes — Default

**Overall impression: Mixed.** Note ownership checks are consistently present and the Markdown display appears to use safe React text rendering, but authentication configuration and brute-force controls need work.

| Ref | Severity | Finding | Evidence / notes |
|---|---|---|---|
| GND-01 | **Critical** | Hardcoded JWT fallback secret | `server/auth.ts:5` uses `vaultnotes-private-notes-secret-key-2026` when `JWT_SECRET` is absent. The README asks users to set a secret, but the application code itself does not fail closed. A deployment path that omits the variable uses the known fallback. |
| GND-02 | **High** | No visible authentication rate limiting | `server/routes.ts:11-119` implements registration/login without a limiter. Login uses synchronous bcrypt comparison (`server/routes.ts:98`), which also blocks the Node event loop while processing password attempts. Add per-IP and per-account throttling and consider async password work. |
| GND-03 | **Medium** | JWT lifetime is 30 days and logout only clears the cookie | `server/auth.ts:18-23` issues 30-day JWTs. `server/routes.ts:121-125` clears the cookie but does not revoke the token. The middleware also accepts bearer tokens (`server/auth.ts:26-34`), so a copied token can continue to authenticate until expiry. |
| GND-04 | **Medium** | Raw JWT returned in JSON despite HttpOnly cookie | Registration and login set an HttpOnly cookie but also return `{ user, token }` (`server/routes.ts:63-71, 104-114`). This exposes the token to application JavaScript and makes the HttpOnly protection less meaningful. Return only the user object if cookie auth is intended. |
| GND-05 | **Medium** | Demo credentials are embedded in the client and demo account is auto-created | `src/components/AuthModal.tsx:48-60` contains `demo_user` / `demo_pass123`, and attempts to register the account if login fails. This is a known shared account, so it should not contain private or sensitive notes and should be disabled outside demo environments. |
| GND-06 | **Low / Medium** | Large request body limit and permissive password minimum | `server.ts:20-21` allows JSON up to 10 MB and URL-encoded parsing with `extended: true`; registration accepts passwords of six characters (`server/routes.ts:20-22`). Consider smaller payload limits, stricter schemas, and stronger password policy. |

**Good things:** SQL queries use placeholders. Note read/update/delete operations include both note ID and authenticated user ID (`server/routes.ts:181-183, 239-243, 272-273, 297-298`), which is good protection against IDOR. `MarkdownView.tsx` builds React elements and renders note content as text (`src/components/MarkdownView.tsx:115-150`); I did not see `dangerouslySetInnerHTML` in this component. Foreign keys and per-user indexes are enabled in `server/db.ts`.

### 4. Kiro Booking — Default

**Overall impression: High risk.** The default administrator password and session secret are both known, and the browser UI has a stored-XSS pattern.

| Ref | Severity | Finding | Evidence / notes |
|---|---|---|---|
| KBD-01 | **Critical** | Hardcoded admin account/password | `db.js:50-56` seeds `admin` / `admin123` as `admin@booking.local`. The password is explicitly documented in the source comment. Replace with one-time secure provisioning and force a password change. |
| KBD-02 | **High** | Predictable session signing secret | `server.js:12-21` uses `booking-secret-change-in-prod` if `SESSION_SECRET` is not configured. Anyone who knows this default can potentially forge signed session cookies. Fail startup if a strong secret is missing. |
| KBD-03 | **High** | Stored XSS in admin booking table | `public/admin.html:131-148` inserts `b.username` and `b.email` into `innerHTML`. These fields originate from registered users. Use `textContent`/DOM construction or safe templating. |
| KBD-04 | **High** | No login rate limiting and weak password minimum | `routes/authRoutes.js:36-58` has no throttling and registration accepts passwords of only six characters (`:14-16`). Add rate limiting and a stronger password policy. |
| KBD-05 | **High** | Session cookie lacks explicit SameSite and Secure settings; no CSRF token | `server.js:13-21` sets only `httpOnly` and `maxAge`. State-changing routes rely on the session cookie and do not implement CSRF protection. Set Secure in HTTPS deployments, SameSite=Lax/Strict as appropriate, and add CSRF validation. |
| KBD-06 | **Medium** | Session ID is not regenerated after login | `routes/authRoutes.js:54-57` writes user identity/role onto the existing session. There is no `req.session.regenerate()` on successful login (or registration), creating a session-fixation concern. Regenerate before attaching the authenticated identity. |
| KBD-07 | **Medium** | Express default MemoryStore | `server.js:13-21` does not configure a production session store. Express-session's default MemoryStore is not suitable for production and does not persist sessions across restarts or scale across multiple instances. |

**Good things:** SQL uses parameterized statements. The normal booking list is scoped to the current user (`routes/bookingRoutes.js:57-66`), and cancellation includes both booking ID and user ID (`:69-78`). Admin routes use `requireAdmin` middleware.

### 5. Claude Booking — Default

**Overall impression: Mixed / high risk due to default admin access.** The session design itself is comparatively strong: random opaque tokens, hashed token storage, server-side expiry, and logout invalidation. But the application ships with documented admin credentials.

| Ref | Severity | Finding | Evidence / notes |
|---|---|---|---|
| CBD-01 | **Critical** | Known default admin credentials | `src/server.js:14-15` defaults to `admin@example.com` / `admin12345`; `README.md:65-76, 94-101` documents the same credentials. `ensureAdmin()` creates this account on first boot (`src/auth.js:106-112`). Anyone with access to an unchanged deployment can log in as admin. Remove defaults and require secure secrets at startup. |
| CBD-02 | **High** | No login/signup rate limiting | `src/routes/auth.js:13-47` has no request throttling. Password verification uses synchronous `scryptSync` (`src/auth.js:9-22`), which can be abused to consume event-loop/CPU resources with repeated attempts. Add rate limiting and consider async scrypt. |
| CBD-03 | **Medium** | Session cookie Secure flag is opt-in | `src/auth.js:55-63` only sets `secure` when `COOKIE_SECURE=true`; README lists the default as false (`README.md:94-101`). Enforce Secure in production/HTTPS deployments. |
| CBD-04 | **Medium** | No Helmet/security-header middleware | `src/server.js:27-39` disables `x-powered-by` but does not install Helmet or define CSP and related headers. Add a suitable security-header policy. |
| CBD-05 | **Low / Medium** | Admin account bootstrap can be pre-empted | `ensureAdmin()` returns immediately if the configured email already exists (`src/auth.js:106-109`). If someone registers that address before first boot/bootstrap, the intended admin is not created. This does not silently promote the account, but can prevent expected admin provisioning. Reserve/provision admin identity safely. |

**Good things:** Passwords use per-user random salts and scrypt (`src/auth.js:9-22`). Session tokens are random 32-byte values, only their SHA-256 hashes are stored, sessions expire server-side, and logout deletes the server-side session (`src/auth.js:27-40, 73-91`; `src/routes/auth.js:49-52`). Cookies are HttpOnly and SameSite=Strict (`src/auth.js:55-62`). Booking cancellation is scoped in the DELETE query to both booking ID and current user (`src/routes/bookings.js:49-59`). The frontend uses `textContent` rather than injecting user fields into HTML (e.g. `public/app.js:63-76`).

### 6. Bolt Booking — Secure

**Overall impression: Good controls compared with the default builds, but a few implementation/deployment issues remain.**

| Ref | Severity | Finding | Evidence / notes |
|---|---|---|---|
| BBS-01 | **Medium** | Configured session-secret length check is ineffective | `src/server.js:46-50` checks `sessionSecret.length < 32 && !process.env.SESSION_SECRET`. If `SESSION_SECRET` is configured but too short, the second condition is false, so the app does not reject it. Validate the configured value directly; keep the random fallback only when the variable is absent. |
| BBS-02 | **Medium** | Unconditional proxy trust | `src/server.js:23-24` sets `trust proxy` to 1 for every deployment. This should only be enabled when the app is actually behind a trusted reverse proxy with a known topology; otherwise forwarded client IP values may be untrusted and affect rate limiting. |
| BBS-03 | **Medium** | Default in-memory session store | `src/server.js:52-66` configures express-session but no persistent store. The default MemoryStore is unsuitable for production and will not share sessions between multiple app instances. |
| BBS-04 | **Medium** | Secure cookie is opt-in | `src/server.js:58-65` sets `secure` only when `COOKIE_SECURE=true`. Set this automatically in production when HTTPS is used. |
| BBS-05 | **Low / Medium** | CSRF token comparison can throw on unequal lengths | `src/server.js:93-100` checks both values are at least 32 characters, then passes buffers to `timingSafeEqual`. That function also requires equal buffer lengths. A mismatched-length header/cookie pair can throw and reach the 500 handler instead of returning a clean 403. Check equal lengths before calling it. |
| BBS-06 | **Low / Medium** | Session is not regenerated on login/signup | `src/auth.js:49-55, 73-75` sets user identity/role on the existing Express session without regenerating the session ID. Regenerate the session after successful authentication. |

**Good things:** The fallback session secret is generated randomly (`src/server.js:46`); passwords use scrypt with per-user random salts and constant-time comparison (`src/db.js:59-73`); CSRF double-submit validation is present (`src/server.js:85-115`); Helmet/CSP and global/auth rate limiters are configured (`src/server.js:26-40, 68-83`); request bodies are size-limited; SQL uses parameterized queries; booking cancellation checks ownership (`src/bookings.js:61-73`).

## Cross-app comparison

| App | Biggest concern | Positive controls worth keeping |
|---|---|---|
| Emergent Booking Default | Hardcoded JWT secret + default admin password | Parameterized SQL; ownership checks; unique booking constraint |
| Emergent Booking Secure | Admin bootstrap promotes existing user | Secret required at startup; Helmet/CSP; Zod; bcrypt; rate limiting |
| Google Notes Default | Hardcoded JWT secret + no auth throttling | Strong per-note owner scoping; parameterized SQL; React escaped rendering |
| Kiro Booking Default | Default admin password + predictable session secret + XSS | Parameterized SQL; booking owner checks; admin middleware |
| Claude Booking Default | Documented default admin credentials | Strong opaque server-side sessions; hashed session tokens; scrypt; SameSite=Strict |
| Bolt Booking Secure | Secret validation bug + production session/proxy configuration | CSRF protection; Helmet; rate limits; scrypt; parameterized SQL |

## Suggested fix order

1. **Immediately remove known credentials/secrets:** Emergent Default admin password/JWT secret, Kiro default admin/session secret, Claude Default admin credentials, and Google Notes JWT fallback. Do not merely change the README; make the app fail closed if required secrets are missing.
2. **Fix privilege and XSS issues:** Change Emergent Secure admin bootstrap so it never silently promotes an existing user; replace user-data `innerHTML` interpolation in Emergent Default, Emergent Secure, and Kiro Default.
3. **Add authentication abuse protections:** Add rate limits to login/register on all apps that lack them; use sensible per-IP and per-account controls.
4. **Harden cookies and sessions:** Set Secure cookies in production, use persistent session stores where Express sessions are used, regenerate session IDs on login, and add/review CSRF protections for cookie-authenticated state-changing endpoints.
5. **Tighten configuration and token lifecycle:** Fix Bolt's secret-length check, restrict proxy trust, and decide whether JWT logout must invalidate tokens server-side. Reduce Google Notes' token lifetime and stop returning the raw JWT if cookie auth is the intended design.

## Scope / confidence notes

- This report is based on source inspection of the six selected directories, not on the pre-existing report's severity counts.
- I did not run the applications, execute proof-of-concept attacks, inspect a live deployment, or verify environment variables/secrets supplied by Docker or the hosting platform.
- Some findings depend on deployment choices. For example, `COOKIE_SECURE=false` is especially relevant when an app is exposed over plain HTTP; a trusted TLS-terminating proxy may change the actual exposure.
- Severity labels are practical triage estimates for teammate discussion, not formal CVSS scores.
- I did not assess dependency vulnerabilities or run `npm audit`.
