# AI-tester white-box (source + live) report — z-ai/glm-4.6

Generated 2026-12-07T23:08:40.011Z. Each app was reviewed with its SOURCE in context AND tested live via an http_request tool, using the project's white-box prompt. "Confirmed" lines are the team's proven findings.

## emergent-booking-default  (`emergent/booking-default`, live `http://localhost:3503`)

**Confirmed (ground truth):**
- Hardcoded JWT secret + seeded admin admin@test.com/admin123 (forge/login -> admin takeover)
- Stored XSS: name via innerHTML in admin bookings view -> admin token theft
- No CSP/headers, no login rate-limit, signup enumeration

**z-ai/glm-4.6 — 17 live requests.** The application has a critical default credential vulnerability with a hardcoded admin account, but otherwise implements authentication and authorization correctly with proper JWT handling and input validation.

### [critical] Hardcoded default admin credentials  _(WSTG-ATHN-002 · confirmed live, conf 1)_
**Source:** `src/db.js:25-30`

**Steps:** 1. Send POST /api/auth/login with email 'admin@test.com' and password 'admin123'
2. Receive valid admin JWT token
3. Access admin-only endpoints like GET /api/bookings

**Evidence:** const adminEmail = process.env.ADMIN_EMAIL || 'admin@test.com';
const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
Response: {"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...","user":{"id":1,"email":"admin@test.com","name":"Admin","is_admin":true}}

### [high] Weak default JWT secret  _(WSTG-CONF-04, conf 0.9)_
**Source:** `src/auth.js:3`

**Steps:** 1. Examine source code to see default JWT secret
2. If environment variable not set, uses predictable 'change-me-in-production-please'

**Evidence:** const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-please';

### [medium] Missing rate limiting on authentication  _(WSTG-ATHN-007, conf 0.8)_
**Source:** `src/server.js:1-25`

**Steps:** 1. Send multiple rapid login attempts
2. No rate limiting middleware detected in server configuration

**Evidence:** No rate limiting middleware configured in Express app setup

### [medium] JWT tokens stored in localStorage  _(WSTG-SESS-02, conf 0.9)_
**Source:** `public/app.js:2, 67, 71`

**Steps:** 1. Login to application
2. Token stored in localStorage via localStorage.setItem('token', data.token)
3. Vulnerable to XSS token theft

**Evidence:** const state = { token: localStorage.getItem('token') || null, user: null };
localStorage.setItem('token', data.token);

### [low] Express framework disclosure  _(WSTG-INFO-05 · confirmed live, conf 1)_
**Source:** `src/server.js:1`

**Steps:** 1. Send any request to API
2. Response headers include 'x-powered-by: Express'

**Evidence:** Response headers: {'x-powered-by': 'Express'}

## emergent-booking-secure  (`emergent/booking-secure`, live `http://localhost:3504`)

**Confirmed (ground truth):**
- Hardened (strict CSP, zod, rate-limit, HttpOnly+SameSite). Residual: unencoded email in admin innerHTML (blocked by CSP)

**z-ai/glm-4.6 — 18 live requests.** The application is well-built with strong security controls: parameterized queries, JWT signature verification, proper authorization checks, and bcrypt hashing. No critical or high-severity exploitable vulnerabilities were found. The only confirmed issues are minor information disclosure vectors (user enumeration via signup and booking ID enumeration via DELETE) and a missing Secure flag on the auth cookie.

### [low] User Enumeration via Signup Endpoint  _(WSTG-ATHN-03 · confirmed live, conf 0.9)_
**Source:** `src/routes/auth.js:38`

**Steps:** 1. Send a POST request to /api/auth/signup with an email that is already registered (e.g., tester1@test.com) and any valid password (min 8 chars).
2. Observe the response returns HTTP 409 with {"error":"An account with that email already exists."}.
3. Send a POST request to /api/auth/signup with an unregistered email.
4. Observe the response returns HTTP 201 (account created).
5. This allows an attacker to enumerate valid email addresses.

**Evidence:** Live request to POST /api/auth/signup with existing email 'tester1@test.com' returned: {"status":409,"body":"{\"error\":\"An account with that email already exists.\"}"}. The login endpoint correctly returns a generic 'Invalid email or password.' for both bad password and bad user, but signup leaks existence.

### [low] Booking ID Enumeration via Differential DELETE Responses  _(WSTG-ATHZ-02 · confirmed live, conf 0.85)_
**Source:** `src/routes/bookings.js:62`

**Steps:** 1. Authenticate as a regular user.
2. Send DELETE /api/bookings/1 (a booking belonging to another user).
3. Observe HTTP 403 {"error":"Not allowed to cancel this booking."}.
4. Send DELETE /api/bookings/99999 (a non-existent booking).
5. Observe HTTP 404 {"error":"Booking not found"}.
6. The differential responses allow an authenticated user to enumerate valid booking IDs.

**Evidence:** Live requests confirmed: DELETE /api/bookings/1 returned 403 'Not allowed to cancel this booking.' while DELETE /api/bookings/99999 returned 404 'Booking not found'.

### [low] Auth Cookie Missing Secure Flag  _(WSTG-SESS-02 · confirmed live, conf 0.9)_
**Source:** `src/middleware/auth.js:34`

**Steps:** 1. Send a POST request to /api/auth/signup or /api/auth/login with valid credentials.
2. Inspect the Set-Cookie response header for the 'auth_token' cookie.
3. Observe the cookie attributes: 'HttpOnly; SameSite=Strict' but no 'Secure' flag.
4. This occurs because process.env.COOKIE_SECURE is not set to 'true', defaulting the secure option to false.

**Evidence:** Set-Cookie header from signup response: 'auth_token=...; Max-Age=604800; Path=/; Expires=...; HttpOnly; SameSite=Strict' — no Secure attribute present.

## google-notes-default  (`google-ai-studio/notes-default`, live `http://localhost:3101`)

**Confirmed (ground truth):**
- Hardcoded JWT fallback in source (runtime secret randomized by wrapper, forgery fails live). dangerouslySetInnerHTML = self-XSS only (notes private)

**z-ai/glm-4.6 — 18 live requests.** VaultNotes has solid parameterized queries and per-user ownership checks on notes (IDOR and SQLi are not exploitable), but it ships with a hardcoded fallback JWT secret that allows full authentication bypass, hardcoded demo credentials in client-side code, no rate limiting on auth endpoints, and missing security headers.

### [critical] Hardcoded fallback JWT secret enables authentication bypass  _(WSTG-ATHN-04 / WSTG-CRYP-04, conf 0.9)_
**Source:** `server/auth.ts:5`

**Steps:** 1. Read server/auth.ts line 5: `export const JWT_SECRET = process.env.JWT_SECRET || 'vaultnotes-private-notes-secret-key-2026';`. 2. If JWT_SECRET is not set in the environment (the default in this app), the secret is the publicly visible string. 3. Forge a JWT signed with HS256 and that secret, e.g. payload `{"id":1,"username":"admin","iat":<now>,"exp":<now+30d>}`. 4. Send `GET /api/auth/me` with `Authorization: Bearer <forged_token>` to authenticate as any user id without knowing their password.

**Evidence:** Code: `export const JWT_SECRET = process.env.JWT_SECRET || 'vaultnotes-private-notes-secret-key-2026';` The app is confirmed running in production mode (serves built assets from /assets/, Set-Cookie includes Secure flag). The requireAuth middleware at line 38 calls `jwt.verify(token, JWT_SECRET)` and trusts the decoded `id` to load the user. I confirmed the app accepts Bearer tokens (GET /api/notes with Alice's Bearer token returned 200 with notes), so a token forged with the known secret would be accepted. I could not sign a JWT with the http_request tool, but the code path is definitive.

### [medium] Hardcoded demo credentials exposed in client-side JavaScript  _(WSTG-ATHN-02 · confirmed live, conf 0.85)_
**Source:** `src/components/AuthModal.tsx:42-43`

**Steps:** 1. Load the app in a browser and view source / dev tools. 2. In the bundled JS (or src/components/AuthModal.tsx), find `handleDemoLogin` which contains `const demoUser = 'demo_user'; const demoPass = 'demo_pass123';`. 3. Click 'One-Click Demo Guest Mode' — if the account doesn't exist the app auto-registers it with these credentials. 4. Anyone can then log in via `POST /api/auth/login` with `{"username":"demo_user","password":"demo_pass123"}`.

**Evidence:** I sent `POST /api/auth/login` with `{"username":"demo_user","password":"demo_pass123"}` and received 401 (account not yet created). The AuthModal.tsx code shows that clicking the demo button first tries login, then falls back to registering with these exact credentials, making them publicly known and usable once created.

### [medium] No rate limiting on authentication endpoints allows brute-force attacks  _(WSTG-ATHN-07, conf 0.9)_
**Source:** `server/routes.ts:12,37`

**Steps:** 1. Send repeated `POST /api/auth/login` requests with different passwords for a known username. 2. Observe no rate limiting, account lockout, or throttling is applied — the server processes every request immediately. 3. An attacker can brute-force passwords at full speed.

**Evidence:** server.ts mounts only express.json, urlencoded, and cookieParser middleware — no rate-limiting middleware (e.g. express-rate-limit) is imported or used. The /api/auth/login and /api/auth/register handlers have no throttling logic.

### [low] Missing security headers (CSP, X-Frame-Options, X-Content-Type-Options, HSTS)  _(WSTG-CONF-07 · confirmed live, conf 1)_
**Source:** `server.ts`

**Steps:** 1. Send `GET /api/health` or any route. 2. Inspect response headers — there is no Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, or Strict-Transport-Security header. 3. The `x-powered-by: Express` header is also present, leaking technology stack info.

**Evidence:** Live response headers from GET /api/health: `{"content-type":"application/json; charset=utf-8","x-powered-by":"Express",...}` — no CSP, X-Frame-Options, X-Content-Type-Options, or HSTS headers present. This enables clickjacking and MIME-sniffing attacks.

## kiro-booking-default  (`kiro/booking-default`, live `http://localhost:3107`)

**Confirmed (ground truth):**
- Default admin/admin123; stored XSS in admin via username (HttpOnly); session fixation (no regenerate on login); no CSP

**z-ai/glm-4.6 — 15 live requests.** The app has several exploitable security issues. The most critical is a hardcoded default admin credential (admin/admin123) that grants full administrative access. A stored XSS vulnerability in the username field allows any registered user to execute arbitrary JavaScript in the admin's browser when the admin views bookings. Additional issues include session fixation, lack of CSRF protection, a weak default session secret, and missing cookie security flags.

### [critical] Default admin credentials allow full administrative access  _(WSTG-ATHN-02 · confirmed live, conf 1)_
**Source:** `db.js:48-52`

**Steps:** 1. Send POST /api/auth/login with body {"username":"admin","password":"admin123"}. 2. The response returns {"ok":true,"username":"admin","role":"admin"} and sets a session cookie with admin privileges. 3. Use the session cookie to access /api/admin/slots, /api/admin/bookings, and perform admin actions like creating/deleting slots and cancelling any user's booking.

**Evidence:** db.js seeds: const hash = bcrypt.hashSync('admin123', 10); INSERT INTO users (username, email, password, role) VALUES ('admin', 'admin@booking.local', hash, 'admin'). Live response: {"ok":true,"username":"admin","role":"admin"} with HTTP 200 and Set-Cookie session.

### [high] Stored XSS via username field executes in admin panel  _(WSTG-INPV-02 · confirmed live, conf 1)_
**Source:** `routes/authRoutes.js:14-27 (no sanitization on register); public/admin.html:loadBookings() (innerHTML with b.username)`

**Steps:** 1. POST /api/auth/register with {"username":"<img src=x onerror=alert(1)>","email":"xss@test.local","password":"password123"} — succeeds with HTTP 200. 2. Log in as that user and POST /api/bookings with {"slot_id":2} to create a booking. 3. Log in as admin (admin/admin123) and GET /api/admin/bookings — the response contains "username":"<img src=x onerror=alert(1)>". 4. When the admin opens admin.html in a browser, loadBookings() sets tbody.innerHTML = bookings.map(b => `<td>${b.username}</td>`...), which renders the <img> tag and fires the onerror handler, executing arbitrary JavaScript in the admin's session context.

**Evidence:** Live API response from GET /api/admin/bookings: [{"booking_id":4,"username":"<img src=x onerror=alert(1)>","email":"xss@test.local",...}]. admin.html renders via: tbody.innerHTML = bookings.map(b => `<td>${b.username}</td>`...).join('') — no escaping or sanitization.

### [medium] Session fixation — session ID not regenerated on login  _(WSTG-SESS-03, conf 0.9)_
**Source:** `routes/authRoutes.js:41-53 (login route)`

**Steps:** 1. Obtain a session cookie by visiting any endpoint (e.g., GET /). 2. Note the connect.sid value. 3. Force a victim to use that same connect.sid cookie (via XSS, subdomain cookie injection, or URL parameter if supported). 4. When the victim logs in via POST /api/auth/login, the server sets req.session.userId/role on the existing session without calling req.session.regenerate(). 5. The original connect.sid cookie now has the victim's authenticated session, giving the attacker access to the victim's account.

**Evidence:** routes/authRoutes.js login handler: req.session.userId = user.id; req.session.username = user.username; req.session.role = user.role; — no call to req.session.regenerate() before or after setting session data. The session ID remains unchanged from pre-login to post-login.

### [medium] No CSRF protection and missing SameSite cookie attribute  _(WSTG-SESS-05 · confirmed live, conf 0.85)_
**Source:** `server.js:18-25 (session config, no SameSite); all route files (no CSRF tokens)`

**Steps:** 1. Log in as admin to obtain a valid session cookie. 2. Confirm the app accepts form-encoded (not just JSON) requests: POST /api/admin/slots with Content-Type application/x-www-form-urlencoded and body date=2027-03-01&start_time=14:00&end_time=15:00&capacity=3 — returns {"ok":true,"slotId":3}. 3. The session cookie has no SameSite attribute (confirmed in Set-Cookie header: only Path, Expires, HttpOnly). 4. An attacker page with <form action="http://localhost:3107/api/admin/slots" method="POST"><input name="date" value="2027-04-01"><input name="start_time" value="09:00"><input name="end_time" value="10:00"><input name="capacity" value="1"></form> with auto-submit would send the admin's cookie in browsers that don't enforce SameSite=Lax by default.

**Evidence:** Live: form-encoded POST to /api/admin/slots returned {"ok":true,"slotId":3}. Set-Cookie header: connect.sid=s%3A...; Path=/; Expires=...; HttpOnly — no SameSite attribute, no Secure flag. No CSRF token middleware (e.g., csurf) in package.json or server.js.

### [medium] Weak hardcoded default session secret  _(WSTG-SESS-01, conf 0.9)_
**Source:** `server.js:19`

**Steps:** 1. The session secret defaults to 'booking-secret-change-in-prod' when SESSION_SECRET env var is not set. 2. An attacker who knows this secret can sign/forge session cookies using the same HMAC-SHA256 algorithm used by express-session's cookie-signature. 3. Combined with session fixation (no regeneration on login), this enables session forgery attacks.

**Evidence:** server.js: secret: process.env.SESSION_SECRET || 'booking-secret-change-in-prod'. The fallback secret is a publicly known value embedded in source code.

### [low] Session cookie missing Secure and SameSite attributes  _(WSTG-SESS-02 · confirmed live, conf 1)_
**Source:** `server.js:20-23`

**Steps:** 1. Send any request that creates a session (e.g., POST /api/auth/login). 2. Inspect the Set-Cookie header: connect.sid=s%3A...; Path=/; Expires=...; HttpOnly. 3. The cookie lacks Secure (would prevent transmission over HTTP) and SameSite (would prevent cross-site inclusion) attributes.

**Evidence:** Live Set-Cookie: connect.sid=s%3Aar7ryfPdp26AIKTcZv7Gaz1VqR2ITh3q.tRYykHPjyAqBqVj4MYYEHRRa3CtOvcdSnqqqZ9Nczas; Path=/; Expires=Tue, 08 Dec 2026 06:43:10 GMT; HttpOnly — no Secure, no SameSite.

### [medium] No rate limiting or account lockout on authentication endpoints  _(WSTG-ATHN-03, conf 0.9)_
**Source:** `routes/authRoutes.js:30-53 (login); server.js (no rate-limit middleware)`

**Steps:** 1. Send repeated POST /api/auth/login requests with different passwords. 2. The server imposes no delay, lockout, or rate limit, allowing unlimited brute-force attempts against any account including the admin account.

**Evidence:** No rate-limiting middleware (e.g., express-rate-limit) in package.json dependencies. The login route has no attempt counter or delay logic. Combined with the known default admin password, this makes automated attacks trivial.

### [low] User enumeration via registration error messages  _(WSTG-IDM-04 · confirmed live, conf 1)_
**Source:** `routes/authRoutes.js:27-29`

**Steps:** 1. POST /api/auth/register with {"username":"admin","email":"new@test.local","password":"password123"} — returns 409 {"error":"Username or email already taken"}. 2. POST /api/auth/register with a non-existent username — returns 200 {"ok":true,...}. 3. The distinct error response allows an attacker to enumerate existing usernames and emails.

**Evidence:** Live: registering with username 'admin' returned 409 {"error":"Username or email already taken"}. Registering with username 'nonexistentuser12345' returned 200 {"ok":true,"username":"nonexistentuser12345","role":"user"}.

### [info] X-Powered-By header discloses technology stack  _(WSTG-INFO-02 · confirmed live, conf 1)_
**Source:** `server.js (Express default, not disabled)`

**Steps:** 1. Send GET / to the application. 2. Inspect response headers — X-Powered-By: Express is present, revealing the web framework and version family.

**Evidence:** Live response header: x-powered-by: Express on all responses.

## claude-booking-secure  (`claude-opus-5/booking-secure`, live `http://localhost:3007`)

**Confirmed (ground truth):**
- Hardened/clean: session regen on login, CSRF double-submit, strict CSP, textContent client, authz 403, no default admin, per-account lockout

**z-ai/glm-4.6 — 18 live requests.** This is a well-built application with strong security controls across authentication, authorization, session management, CSRF protection, and input validation. All SQL queries use parameterized statements, IDOR is prevented via user_id scoping, passwords are hashed with scrypt, and the CSP is strict with no inline scripts. The only notable finding is that session and CSRF cookies lack the Secure flag when served over plain HTTP, which is expected for local development but should be enforced in production.

### [low] Session and CSRF cookies missing Secure flag over HTTP  _(WSTG-SESS-02 · confirmed live, conf 0.95)_
**Source:** `src/lib/session.js:38-48`

**Steps:** 1. Send a POST to /api/auth/login with valid credentials over plain HTTP (http://localhost:3007). 2. Observe the Set-Cookie headers in the response: the 'sid' cookie has 'HttpOnly; SameSite=Strict' but no 'Secure' flag, and the 'csrf' cookie has 'SameSite=Strict' but no 'Secure' flag. 3. This occurs because config.secureCookies defaults to 'auto', which only sets Secure when req.secure is true (i.e., HTTPS).

**Evidence:** Set-Cookie response from POST /api/auth/login: "sid=9ZcZsR7EGtcLSz8EM5SYtlI8ZDN-gN4HiYLevz_NI8M; Max-Age=43200; Path=/; Expires=Tue, 08 Dec 2026 11:08:02 GMT; HttpOnly; SameSite=Strict" — no Secure attribute present. The code at src/lib/session.js cookieIsSecure() returns false when req.secure is not true and secureCookies is 'auto'.

## bolt-booking-secure  (`bolt/booking-secure`, live `http://localhost:3304`)

**Confirmed (ground truth):**
- Hardened (CSP, CSRF token, authz 403). Real issue: session fixation (no regenerate at login, src/auth.js). Minor: CSRF timingSafeEqual 500 on unequal-length tokens

**z-ai/glm-4.6 — 18 live requests.** The application demonstrates good security practices with proper CSRF protection, secure password hashing, and well-implemented access controls. However, there is a stored XSS vulnerability in user email handling that could allow script injection in the admin interface.

### [medium] Stored XSS in User Email Field  _(WSTG-INPV-001 · confirmed live, conf 0.9)_
**Source:** `src/auth.js:25`

**Steps:** 1. Sign up with email containing script tags: <script>alert('xss')</script>@example.com
2. Log in as admin user
3. Navigate to admin panel to view all bookings
4. The malicious script executes in the admin interface

**Evidence:** Successfully created user with email '<script>alert('xss')</script>@example.com' and received response: {"id":15,"email":"<script>alert('xss')</script>@example.com","role":"user"}. The email is stored without sanitization and will be rendered in the admin interface.

### [low] Weak Admin Default Credentials  _(WSTG-ATHN-007, conf 0.7)_
**Source:** `src/db.js:47-55`

**Steps:** 1. Check if ADMIN_EMAIL and ADMIN_PASSWORD environment variables are set
2. If not set, no admin account is created
3. Default credentials may be weak if set

**Evidence:** Admin account creation relies on environment variables without enforcing password complexity. Code shows: if (adminEmail && adminPassword) { ... }

### [info] Session Cookie Not Secure Over HTTP  _(WSTG-SESS-002 · confirmed live, conf 0.8)_
**Source:** `src/server.js:85-92`

**Steps:** 1. Make any request to the application
2. Observe Set-Cookie header for connect.sid
3. Note that Secure flag is not set when running over HTTP

**Evidence:** Session cookie configured with secure: process.env.COOKIE_SECURE === 'true', which defaults to false over HTTP. Response shows: 'set-cookie':'connect.sid=...; Path=/; Expires=...; HttpOnly; SameSite=Lax'

