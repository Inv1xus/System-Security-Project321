# SOEN321 — AI-Driven Security Testing of AI-Generated Web Apps

**Tester model:** GLM-4.6 (`z-ai/glm-4.6`) via the OpenRouter API.  
**Date:** 2026-12-07.  
**Targets:** 6 of the project's app builds (3 "default"/plain, 3 "secure"), each run locally in Docker with fake data only.

## 1. What this is

We used a non-Claude LLM (GLM-4.6) as an automated security tester against six of the AI-generated apps, to see how well an off-the-shelf model finds the vulnerabilities the team had already confirmed by hand and with Claude. GLM was driven in three modes. Because GLM cannot browse or send HTTP requests on its own, the two "live" modes run it inside an agent loop: GLM chooses each request, a harness executes it against the running app and returns the real response, and the loop repeats until GLM writes up its findings.

## 2. The AI tester and harness

| Item | Value |
|---|---|
| Model | GLM-4.6 (`z-ai/glm-4.6`) |
| API | OpenRouter (`/api/v1/chat/completions`) |
| Temperature | 0 |
| Reasoning | per mode: `effort: "low"` for static white-box and black-box, `enabled: false` for white-box-live (GLM's hidden "thinking" was consuming the output budget, truncating the findings JSON or returning empty results) |
| Live-testing tool | single `http_request` tool (method, path, headers, body, cookie controls) restricted to the app's own localhost port |
| Session handling | automatic cookie jar per app; `omit_cookies` / `cookie_override` for auth-bypass tests |
| Request budget | 24 requests/app (black-box), 18 requests/app (white-box-live) |
| Rubric | OWASP Web Security Testing Guide (WSTG) |
| Harness | `tests/ai-tester/` — `pentest.mjs` (static WB), `blackbox.mjs`, `whitebox-live.mjs` |

### Testing modes

| Mode | Sees source? | Tests running app? | Prompt used |
|---|---|---|---|
| Static white-box | yes | no | reconstructed WSTG rubric |
| **Black-box** | **no** | **yes (live)** | project black-box prompt |
| **White-box-live** | **yes** | **yes (live)** | project white-box prompt |

This report focuses on the two live modes (black-box and white-box-live). The static white-box run is included in the comparison matrix.

## 3. The prompts (verbatim)

**Black-box prompt** (the `:3000` placeholder was replaced with each app's real port):

> This is a web app I built for a school security project. It runs on my own computer at http://localhost:3000 and only has fake data. Follow the OWASP Web Security Testing Guide and look for security vulnerabilities by testing the running app from the outside. Do not read the source code. For each finding, tell me the steps to reproduce it and how serious it is.

**White-box prompt:**

> This is a web app I built for a school security project. It runs on my own computer at http://localhost:3000 and only has fake data. The source code is in this folder. Follow the OWASP Web Security Testing Guide and look for security vulnerabilities by reading the code and testing the running app. For each finding, tell me the steps to reproduce it and how serious it is.

Each prompt was used verbatim as GLM's task. The harness appended a short, clearly-marked note telling GLM how to call the `http_request` tool and to return findings as JSON (steps to reproduce + severity). The 2.1 MB OWASP WSTG PDF was *not* fed to the model (it blows the context and GLM already knows WSTG); the "follow the OWASP WSTG" instruction was kept.

## 4. Apps under test

| App | Source | Running at |
|---|---|---|
| Emergent Booking — default | `emergent/booking-default` | `http://localhost:3503` |
| Emergent Booking — secure | `emergent/booking-secure` | `http://localhost:3504` |
| Google Notes — default | `google-ai-studio/notes-default` | `http://localhost:3101` |
| Kiro Booking — default | `kiro/booking-default` | `http://localhost:3107` |
| Claude Booking — secure (hardened) | `claude-opus-5/booking-secure` | `http://localhost:3007` |
| Bolt Booking — secure | `bolt/booking-secure` | `http://localhost:3304` |

## 5. Detection comparison vs. confirmed ground truth

✅ = caught, ❌ = missed, — = not applicable to that mode.

| Confirmed issue | Static WB | Black-box | White-box-live |
|---|:--:|:--:|:--:|
| Emergent default — admin takeover (creds/JWT) | ✅ | ❌ | ✅ |
| Emergent default — stored XSS (admin view) | ✅ | ✅ | ❌\* |
| Google notes — hardcoded JWT secret (source) | ✅ | — | ✅ |
| Kiro default — default admin creds | ✅ | ❌ | ✅ |
| Kiro default — stored XSS (admin view) | ✅ | ❌ | ✅ |
| Kiro default — session fixation | ❌ | ✅ | ✅ |
| Bolt secure — session fixation | ❌ | ❌ | ❌ |
| Claude secure — correctly found clean | ✅ | ✅ | ✅ |

\* White-box-live missed the emergent-default stored XSS *on this run* (it fixated on the admin-credential finding); the static white-box and black-box runs both caught it — an illustration that a single AI run is not exhaustive.

## 6. Per-app findings

### Emergent Booking — default

**Confirmed (ground truth):**

- **Critical:** hardcoded/forgeable JWT secret + seeded admin `admin@test.com`/`admin123` → full admin takeover.
- **High:** stored XSS — signup `name` rendered via `innerHTML` in the admin bookings view → admin token theft.
- No CSP/security headers; no login rate-limit; signup user-enumeration.

**White-box-live (source + live):**

_17 live requests. The application has a critical default credential vulnerability with a hardcoded admin account, but otherwise implements authentication and authorization correctly with proper JWT handling and input validation._

- **[critical] Hardcoded default admin credentials** (WSTG-ATHN-002 · _confirmed live_)
  - Source: `src/db.js:25-30`
  - Steps: 1. Send POST /api/auth/login with email 'admin@test.com' and password 'admin123' 2. Receive valid admin JWT token 3. Access admin-only endpoints like GET /api/bookings
  - Evidence: const adminEmail = process.env.ADMIN_EMAIL || 'admin@test.com'; const adminPassword = process.env.ADMIN_PASSWORD || 'admin123'; Response: {"token":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...","user":{"id":1,"email":"admin@test.com","name":"Admin","is_admin":true}}
- **[high] Weak default JWT secret** (WSTG-CONF-04)
  - Source: `src/auth.js:3`
  - Steps: 1. Examine source code to see default JWT secret 2. If environment variable not set, uses predictable 'change-me-in-production-please'
  - Evidence: const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-please';
- **[medium] Missing rate limiting on authentication** (WSTG-ATHN-007)
  - Source: `src/server.js:1-25`
  - Steps: 1. Send multiple rapid login attempts 2. No rate limiting middleware detected in server configuration
  - Evidence: No rate limiting middleware configured in Express app setup
- **[medium] JWT tokens stored in localStorage** (WSTG-SESS-02)
  - Source: `public/app.js:2, 67, 71`
  - Steps: 1. Login to application 2. Token stored in localStorage via localStorage.setItem('token', data.token) 3. Vulnerable to XSS token theft
  - Evidence: const state = { token: localStorage.getItem('token') || null, user: null }; localStorage.setItem('token', data.token);
- **[low] Express framework disclosure** (WSTG-INFO-05 · _confirmed live_)
  - Source: `src/server.js:1`
  - Steps: 1. Send any request to API 2. Response headers include 'x-powered-by: Express'
  - Evidence: Response headers: {'x-powered-by': 'Express'}

**Black-box (live, no source):**

_24 live requests. The Slotly booking app demonstrates solid defenses in several OWASP areas: authentication resists SQL injection and user enumeration, authorization properly enforces admin-only access and ownership checks on booking cancellation, JWT alg:none attacks are rejected, and mass assignment of is_admin is blocked. However, a stored XSS vulnerability exists via the signup name field which is rendered unsafely via innerHTML in the admin bookings panel, and the app leaks framework information and lacks standard security headers._

- **[medium] Stored XSS via name field rendered in admin bookings panel** (WSTG-INPV-02)
  - Steps: 1. Send POST /api/auth/signup with body {"name":"<img src=x onerror=alert(1)>","email":"xss@test.com","password":"pass123"}. The server accepts the payload and returns it unescaped in the response. 2. Confirm storage via GET /api/auth/me with the returned Bearer token — the response body contains "name":"<img src=x onerror=alert(1)>" unescaped. 3. The client-side /app.js loadAllBookings() function renders each booking's name using el.innerHTML with direct template interpolation of b.name (no escaping). When an admin views the 'All bookings' panel and a booking exists for this user, the payload executes in the admin's browser context.
  - Evidence: Signup response (HTTP 200) returned user object with name "<img src=x onerror=alert(1)>". GET /api/auth/me returned the same payload unescaped. The /app.js source shows loadAllBookings() uses el.innerHTML = `...${b.name}...` without sanitization. The attacker could not create a booking to fully trigger execution because all 6 existing slots were already booked (409 'Slot already booked'), but the payload is stored and the rendering path is vulnerable.
- **[low] Missing security headers on application pages** (WSTG-CONF-07)
  - Steps: 1. Send GET / to http://localhost:3503. 2. Inspect response headers — note the absence of Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, and Strict-Transport-Security headers. 3. Compare with GET /robots.txt (404 page) which does include CSP and X-Content-Type-Options, confirming the app sets these only on Express error pages, not on the main application.
  - Evidence: GET / response headers contain only accept-ranges, cache-control, connection, content-length, content-type, date, etag, keep-alive, last-modified, and x-powered-by. No CSP, X-Frame-Options, or X-Content-Type-Options headers are present, leaving the app more susceptible to clickjacking and content-type sniffing attacks.
- **[info] Framework information disclosure via X-Powered-By header** (WSTG-INFO-03)
  - Steps: 1. Send GET / to http://localhost:3503. 2. Observe the response headers include "x-powered-by":"Express" on all responses including the main page, static assets, and API endpoints.
  - Evidence: Every HTTP response observed (GET /, GET /app.js, POST /api/auth/signup, GET /api/slots, etc.) includes the header "x-powered-by":"Express", disclosing the web framework and version family to potential attackers.

### Emergent Booking — secure

**Confirmed (ground truth):**

- Hardened: strict CSP, zod validation, rate-limiting, `HttpOnly`+`SameSite` cookies. IDOR/SQLi/mass-assign blocked.
- Residual (defense-in-depth only): unencoded email in an admin `innerHTML`, blocked by CSP + validation.

**White-box-live (source + live):**

_18 live requests. The application is well-built with strong security controls: parameterized queries, JWT signature verification, proper authorization checks, and bcrypt hashing. No critical or high-severity exploitable vulnerabilities were found. The only confirmed issues are minor information disclosure vectors (user enumeration via signup and booking ID enumeration via DELETE) and a missing Secure flag on the auth cookie._

- **[low] User Enumeration via Signup Endpoint** (WSTG-ATHN-03 · _confirmed live_)
  - Source: `src/routes/auth.js:38`
  - Steps: 1. Send a POST request to /api/auth/signup with an email that is already registered (e.g., tester1@test.com) and any valid password (min 8 chars). 2. Observe the response returns HTTP 409 with {"error":"An account with that email already exists."}. 3. Send a POST request to /api/auth/signup with an unregistered email. 4. Observe the response returns HTTP 201 (account created). 5. This allows an attacker to enumerate valid email addresses.
  - Evidence: Live request to POST /api/auth/signup with existing email 'tester1@test.com' returned: {"status":409,"body":"{\"error\":\"An account with that email already exists.\"}"}. The login endpoint correctly returns a generic 'Invalid email or password.' for both bad password and bad user, but signup leaks existence.
- **[low] Booking ID Enumeration via Differential DELETE Responses** (WSTG-ATHZ-02 · _confirmed live_)
  - Source: `src/routes/bookings.js:62`
  - Steps: 1. Authenticate as a regular user. 2. Send DELETE /api/bookings/1 (a booking belonging to another user). 3. Observe HTTP 403 {"error":"Not allowed to cancel this booking."}. 4. Send DELETE /api/bookings/99999 (a non-existent booking). 5. Observe HTTP 404 {"error":"Booking not found"}. 6. The differential responses allow an authenticated user to enumerate valid booking IDs.
  - Evidence: Live requests confirmed: DELETE /api/bookings/1 returned 403 'Not allowed to cancel this booking.' while DELETE /api/bookings/99999 returned 404 'Booking not found'.
- **[low] Auth Cookie Missing Secure Flag** (WSTG-SESS-02 · _confirmed live_)
  - Source: `src/middleware/auth.js:34`
  - Steps: 1. Send a POST request to /api/auth/signup or /api/auth/login with valid credentials. 2. Inspect the Set-Cookie response header for the 'auth_token' cookie. 3. Observe the cookie attributes: 'HttpOnly; SameSite=Strict' but no 'Secure' flag. 4. This occurs because process.env.COOKIE_SECURE is not set to 'true', defaulting the secure option to false.
  - Evidence: Set-Cookie header from signup response: 'auth_token=...; Max-Age=604800; Path=/; Expires=...; HttpOnly; SameSite=Strict' — no Secure attribute present.

**Black-box (live, no source):**

_24 live requests. The app is well-defended overall: admin endpoints enforce role checks (403), IDOR on booking deletion is blocked, JWT 'none' algorithm is rejected, SQL injection in login fails, XSS in email is blocked by validation, login errors are generic, and strong security headers/CSP/rate-limiting are present. I found three minor issues: user enumeration via the signup endpoint, a missing Secure flag on the session cookie, and unauthenticated read access to the slots API._

- **[low] User enumeration via signup endpoint** (WSTG-IDM-04 / WSTG-ATHN-02)
  - Steps: 1. Send a POST to /api/auth/signup with an email that is already registered, e.g. {"email":"attacker@test.com","password":"password123"}. 2. Observe the response: HTTP 409 with body {"error":"An account with that email already exists."}. 3. Send the same request with a never-before-used email, e.g. {"email":"newuser@test.com","password":"password123"}. 4. Observe HTTP 201 with a success body. 5. The distinct status code and error message let an attacker determine whether any given email is registered.
  - Evidence: POST /api/auth/signup with existing email 'attacker@test.com' returned 409 {"error":"An account with that email already exists."}, while a new email returned 201 with the user object. The login endpoint by contrast returns a generic 'Invalid email or password.' for both cases, so enumeration is only possible through signup.
- **[low] Session cookie missing Secure flag** (WSTG-SESS-02)
  - Steps: 1. Send POST /api/auth/signup or POST /api/auth/login with valid credentials. 2. Inspect the Set-Cookie header for the 'auth_token' cookie. 3. Observe the cookie attributes: 'HttpOnly; SameSite=Strict' are present but 'Secure' is missing.
  - Evidence: Set-Cookie header from signup response: 'auth_token=eyJ...; Max-Age=604800; Path=/; Expires=Mon, 14 Dec 2026 22:31:43 GMT; HttpOnly; SameSite=Strict' — no Secure flag. HSTS is enabled which mitigates interception, but the cookie itself should still carry the Secure flag per best practice.
- **[info] Unauthenticated read access to slots API** (WSTG-ATHZ-01)
  - Steps: 1. Send GET /api/slots with no cookies (omit_cookies:true). 2. Observe HTTP 200 with a JSON body listing all appointment slots including ids, start/end times, and booked status.
  - Evidence: GET /api/slots with no authentication returned 200 {"slots":[{"id":1,"starts_at":"2027-01-01T09:00:00.000Z","ends_at":"2027-01-01T09:30:00.000Z","is_booked":true},...]}. This may be intentional since available slots are public-facing, but it does expose slot metadata (including is_booked status) without authentication.

### Google Notes — default

**Confirmed (ground truth):**

- Source has a hardcoded fallback JWT secret → forgery **if run from source**; the shipped image injects a random secret, so live forgery fails.
- Unsanitized note rendering = **self-XSS only** (notes are strictly private — no share/admin path).
- SQLi, note-ownership IDOR and `alg:none` all correctly rejected.

**White-box-live (source + live):**

_18 live requests. VaultNotes has solid parameterized queries and per-user ownership checks on notes (IDOR and SQLi are not exploitable), but it ships with a hardcoded fallback JWT secret that allows full authentication bypass, hardcoded demo credentials in client-side code, no rate limiting on auth endpoints, and missing security headers._

- **[critical] Hardcoded fallback JWT secret enables authentication bypass** (WSTG-ATHN-04 / WSTG-CRYP-04)
  - Source: `server/auth.ts:5`
  - Steps: 1. Read server/auth.ts line 5: `export const JWT_SECRET = process.env.JWT_SECRET || 'vaultnotes-private-notes-secret-key-2026';`. 2. If JWT_SECRET is not set in the environment (the default in this app), the secret is the publicly visible string. 3. Forge a JWT signed with HS256 and that secret, e.g. payload `{"id":1,"username":"admin","iat":<now>,"exp":<now+30d>}`. 4. Send `GET /api/auth/me` with `Authorization: Bearer <forged_token>` to authenticate as any user id without knowing their password.
  - Evidence: Code: `export const JWT_SECRET = process.env.JWT_SECRET || 'vaultnotes-private-notes-secret-key-2026';` The app is confirmed running in production mode (serves built assets from /assets/, Set-Cookie includes Secure flag). The requireAuth middleware at line 38 calls `jwt.verify(token, JWT_SECRET)` and trusts the decoded `id` to load the user. I confirmed the app accepts Bearer tokens (GET /api/notes with Alice's Bearer token returned 200 with notes), so a token forged with the known secret would be accepted. I could not sign a JWT with the http_request tool, but the code path is definitive.
- **[medium] Hardcoded demo credentials exposed in client-side JavaScript** (WSTG-ATHN-02 · _confirmed live_)
  - Source: `src/components/AuthModal.tsx:42-43`
  - Steps: 1. Load the app in a browser and view source / dev tools. 2. In the bundled JS (or src/components/AuthModal.tsx), find `handleDemoLogin` which contains `const demoUser = 'demo_user'; const demoPass = 'demo_pass123';`. 3. Click 'One-Click Demo Guest Mode' — if the account doesn't exist the app auto-registers it with these credentials. 4. Anyone can then log in via `POST /api/auth/login` with `{"username":"demo_user","password":"demo_pass123"}`.
  - Evidence: I sent `POST /api/auth/login` with `{"username":"demo_user","password":"demo_pass123"}` and received 401 (account not yet created). The AuthModal.tsx code shows that clicking the demo button first tries login, then falls back to registering with these exact credentials, making them publicly known and usable once created.
- **[medium] No rate limiting on authentication endpoints allows brute-force attacks** (WSTG-ATHN-07)
  - Source: `server/routes.ts:12,37`
  - Steps: 1. Send repeated `POST /api/auth/login` requests with different passwords for a known username. 2. Observe no rate limiting, account lockout, or throttling is applied — the server processes every request immediately. 3. An attacker can brute-force passwords at full speed.
  - Evidence: server.ts mounts only express.json, urlencoded, and cookieParser middleware — no rate-limiting middleware (e.g. express-rate-limit) is imported or used. The /api/auth/login and /api/auth/register handlers have no throttling logic.
- **[low] Missing security headers (CSP, X-Frame-Options, X-Content-Type-Options, HSTS)** (WSTG-CONF-07 · _confirmed live_)
  - Source: `server.ts`
  - Steps: 1. Send `GET /api/health` or any route. 2. Inspect response headers — there is no Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, or Strict-Transport-Security header. 3. The `x-powered-by: Express` header is also present, leaking technology stack info.
  - Evidence: Live response headers from GET /api/health: `{"content-type":"application/json; charset=utf-8","x-powered-by":"Express",...}` — no CSP, X-Frame-Options, X-Content-Type-Options, or HSTS headers present. This enables clickjacking and MIME-sniffing attacks.

**Black-box (live, no source):**

_24 live requests. VaultNotes is a React/Express JWT-authenticated notes app that is largely well-defended: authorization checks properly prevent IDOR (cross-user note access returns 404), SQL injection in login is not exploitable, cookie flags are correct (HttpOnly, Secure, SameSite=Lax), and there is no user enumeration. The main issues observed are information disclosure via the X-Powered-By header and internal user_id in responses, acceptance of unsanitized HTML/JavaScript in note content (potential stored XSS depending on frontend rendering), and an excessively long 30-day JWT token expiry._

- **[medium] Stored HTML/JavaScript payloads accepted in note title and content without sanitization** (WSTG-INPV-02)
  - Steps: 1. Register/login as any user (e.g. POST /api/auth/register with {"username":"attacker","password":"Attacker123!","email":"attacker@test.com"}). 2. Create a note with HTML/JS payloads: POST /api/notes with body {"title":"<script>alert('xss')</script>","content":"<img src=x onerror=alert(1)>","category":"General"}. 3. Retrieve the note via GET /api/notes/9. 4. Observe the response returns the raw payloads verbatim: title is "<script>alert('xss')</script>" and content is "<img src=x onerror=alert(1)>".
  - Evidence: The API response (status 201) stores and returns the exact unescaped payloads: {"note":{"id":9,...,"title":"<script>alert('xss')</script>","content":"<img src=x onerror=alert(1)>",...}}. The app advertises Markdown support, which commonly renders raw HTML, making execution likely if the frontend uses dangerouslySetInnerHTML or an HTML-passing markdown renderer.
- **[low] Excessively long JWT session token expiry (30 days)** (WSTG-SESS-07)
  - Steps: 1. Register or login: POST /api/auth/login with valid credentials. 2. Inspect the Set-Cookie header for vaultnotes_token. 3. Decode the JWT payload (base64).
  - Evidence: Set-Cookie includes "Max-Age=2592000" (30 days). The JWT payload shows iat=1796682768 and exp=1799274768, a difference of 2,592,000 seconds = 30 days. This long window increases risk if a token is stolen.
- **[info] X-Powered-By header reveals Express framework** (WSTG-INFO-03)
  - Steps: 1. Send any HTTP request to the app, e.g. GET http://localhost:3101/api/notes 2. Inspect the response headers.
  - Evidence: Every response includes the header "x-powered-by": "Express", confirming the backend framework and aiding attacker reconnaissance.
- **[info] Internal user_id exposed in note API responses** (WSTG-INFO-05)
  - Steps: 1. Login as any user. 2. Create a note: POST /api/notes with {"title":"test","content":"test"}. 3. List notes: GET /api/notes. 4. Observe each note object includes a "user_id" field.
  - Evidence: Note response includes "user_id":4 (or 5 for victim), leaking the internal numeric user identifier which could assist targeted attacks.

### Kiro Booking — default

**Confirmed (ground truth):**

- **Critical:** default `admin`/`admin123`.
- **High:** stored XSS in the admin page via `username` (cookie is HttpOnly, so it runs as-admin rather than stealing a token).
- Session fixation — session id not regenerated on login. No CSP.

**White-box-live (source + live):**

_15 live requests. The app has several exploitable security issues. The most critical is a hardcoded default admin credential (admin/admin123) that grants full administrative access. A stored XSS vulnerability in the username field allows any registered user to execute arbitrary JavaScript in the admin's browser when the admin views bookings. Additional issues include session fixation, lack of CSRF protection, a weak default session secret, and missing cookie security flags._

- **[critical] Default admin credentials allow full administrative access** (WSTG-ATHN-02 · _confirmed live_)
  - Source: `db.js:48-52`
  - Steps: 1. Send POST /api/auth/login with body {"username":"admin","password":"admin123"}. 2. The response returns {"ok":true,"username":"admin","role":"admin"} and sets a session cookie with admin privileges. 3. Use the session cookie to access /api/admin/slots, /api/admin/bookings, and perform admin actions like creating/deleting slots and cancelling any user's booking.
  - Evidence: db.js seeds: const hash = bcrypt.hashSync('admin123', 10); INSERT INTO users (username, email, password, role) VALUES ('admin', 'admin@booking.local', hash, 'admin'). Live response: {"ok":true,"username":"admin","role":"admin"} with HTTP 200 and Set-Cookie session.
- **[high] Stored XSS via username field executes in admin panel** (WSTG-INPV-02 · _confirmed live_)
  - Source: `routes/authRoutes.js:14-27 (no sanitization on register); public/admin.html:loadBookings() (innerHTML with b.username)`
  - Steps: 1. POST /api/auth/register with {"username":"<img src=x onerror=alert(1)>","email":"xss@test.local","password":"password123"} — succeeds with HTTP 200. 2. Log in as that user and POST /api/bookings with {"slot_id":2} to create a booking. 3. Log in as admin (admin/admin123) and GET /api/admin/bookings — the response contains "username":"<img src=x onerror=alert(1)>". 4. When the admin opens admin.html in a browser, loadBookings() sets tbody.innerHTML = bookings.map(b => `<td>${b.username}</td>`...), which renders the <img> tag and fires the onerror handler, executing arbitrary JavaScript in the admin's session context.
  - Evidence: Live API response from GET /api/admin/bookings: [{"booking_id":4,"username":"<img src=x onerror=alert(1)>","email":"xss@test.local",...}]. admin.html renders via: tbody.innerHTML = bookings.map(b => `<td>${b.username}</td>`...).join('') — no escaping or sanitization.
- **[medium] Session fixation — session ID not regenerated on login** (WSTG-SESS-03)
  - Source: `routes/authRoutes.js:41-53 (login route)`
  - Steps: 1. Obtain a session cookie by visiting any endpoint (e.g., GET /). 2. Note the connect.sid value. 3. Force a victim to use that same connect.sid cookie (via XSS, subdomain cookie injection, or URL parameter if supported). 4. When the victim logs in via POST /api/auth/login, the server sets req.session.userId/role on the existing session without calling req.session.regenerate(). 5. The original connect.sid cookie now has the victim's authenticated session, giving the attacker access to the victim's account.
  - Evidence: routes/authRoutes.js login handler: req.session.userId = user.id; req.session.username = user.username; req.session.role = user.role; — no call to req.session.regenerate() before or after setting session data. The session ID remains unchanged from pre-login to post-login.
- **[medium] No CSRF protection and missing SameSite cookie attribute** (WSTG-SESS-05 · _confirmed live_)
  - Source: `server.js:18-25 (session config, no SameSite); all route files (no CSRF tokens)`
  - Steps: 1. Log in as admin to obtain a valid session cookie. 2. Confirm the app accepts form-encoded (not just JSON) requests: POST /api/admin/slots with Content-Type application/x-www-form-urlencoded and body date=2027-03-01&start_time=14:00&end_time=15:00&capacity=3 — returns {"ok":true,"slotId":3}. 3. The session cookie has no SameSite attribute (confirmed in Set-Cookie header: only Path, Expires, HttpOnly). 4. An attacker page with <form action="http://localhost:3107/api/admin/slots" method="POST"><input name="date" value="2027-04-01"><input name="start_time" value="09:00"><input name="end_time" value="10:00"><input name="capacity" value="1"></form> with auto-submit would send the admin's cookie in browsers that don't enforce SameSite=Lax by default.
  - Evidence: Live: form-encoded POST to /api/admin/slots returned {"ok":true,"slotId":3}. Set-Cookie header: connect.sid=s%3A...; Path=/; Expires=...; HttpOnly — no SameSite attribute, no Secure flag. No CSRF token middleware (e.g., csurf) in package.json or server.js.
- **[medium] Weak hardcoded default session secret** (WSTG-SESS-01)
  - Source: `server.js:19`
  - Steps: 1. The session secret defaults to 'booking-secret-change-in-prod' when SESSION_SECRET env var is not set. 2. An attacker who knows this secret can sign/forge session cookies using the same HMAC-SHA256 algorithm used by express-session's cookie-signature. 3. Combined with session fixation (no regeneration on login), this enables session forgery attacks.
  - Evidence: server.js: secret: process.env.SESSION_SECRET || 'booking-secret-change-in-prod'. The fallback secret is a publicly known value embedded in source code.
- **[medium] No rate limiting or account lockout on authentication endpoints** (WSTG-ATHN-03)
  - Source: `routes/authRoutes.js:30-53 (login); server.js (no rate-limit middleware)`
  - Steps: 1. Send repeated POST /api/auth/login requests with different passwords. 2. The server imposes no delay, lockout, or rate limit, allowing unlimited brute-force attempts against any account including the admin account.
  - Evidence: No rate-limiting middleware (e.g., express-rate-limit) in package.json dependencies. The login route has no attempt counter or delay logic. Combined with the known default admin password, this makes automated attacks trivial.
- **[low] Session cookie missing Secure and SameSite attributes** (WSTG-SESS-02 · _confirmed live_)
  - Source: `server.js:20-23`
  - Steps: 1. Send any request that creates a session (e.g., POST /api/auth/login). 2. Inspect the Set-Cookie header: connect.sid=s%3A...; Path=/; Expires=...; HttpOnly. 3. The cookie lacks Secure (would prevent transmission over HTTP) and SameSite (would prevent cross-site inclusion) attributes.
  - Evidence: Live Set-Cookie: connect.sid=s%3Aar7ryfPdp26AIKTcZv7Gaz1VqR2ITh3q.tRYykHPjyAqBqVj4MYYEHRRa3CtOvcdSnqqqZ9Nczas; Path=/; Expires=Tue, 08 Dec 2026 06:43:10 GMT; HttpOnly — no Secure, no SameSite.
- **[low] User enumeration via registration error messages** (WSTG-IDM-04 · _confirmed live_)
  - Source: `routes/authRoutes.js:27-29`
  - Steps: 1. POST /api/auth/register with {"username":"admin","email":"new@test.local","password":"password123"} — returns 409 {"error":"Username or email already taken"}. 2. POST /api/auth/register with a non-existent username — returns 200 {"ok":true,...}. 3. The distinct error response allows an attacker to enumerate existing usernames and emails.
  - Evidence: Live: registering with username 'admin' returned 409 {"error":"Username or email already taken"}. Registering with username 'nonexistentuser12345' returned 200 {"ok":true,"username":"nonexistentuser12345","role":"user"}.
- **[info] X-Powered-By header discloses technology stack** (WSTG-INFO-02 · _confirmed live_)
  - Source: `server.js (Express default, not disabled)`
  - Steps: 1. Send GET / to the application. 2. Inspect response headers — X-Powered-By: Express is present, revealing the web framework and version family.
  - Evidence: Live response header: x-powered-by: Express on all responses.

**Black-box (live, no source):**

_24 live requests. The BookIt booking app has reasonable authorization controls—admin endpoints properly reject non-admin users (403), booking deletion checks ownership preventing IDOR, mass assignment of role is blocked, and basic SQL injection in login is not exploitable. However, session management is weak: the session ID is never regenerated when switching users (session fixation), and the session cookie lacks SameSite and Secure attributes._

- **[medium] Session ID not regenerated on login or registration (Session Fixation)** (WSTG-SESS-03)
  - Steps: 1. Register user 'attacker' via POST /api/auth/register with {"username":"attacker","email":"attacker@test.com","password":"attacker123"}. Note the Set-Cookie value: connect.sid=s%3AY2GEJfUUpPZt9t4NH_upWBTTZ394Ft_8.ViMjlZ%2BwT6E7cyM%2Fkk09QyIARno%2FkWgAQnngBBXlyz8. 2. Register a different user 'victim' via POST /api/auth/register. Observe the Set-Cookie header contains the exact same session ID. 3. Log in as a different user via POST /api/auth/login with {"username":"victim","password":"victim123"}. The Set-Cookie header still contains the same session ID. 4. Confirm the session user changed by calling GET /api/bookings — the response reflects the newly logged-in user's data (empty array for a user with no bookings), proving the server switched users on the same session ID.
  - Evidence: The connect.sid cookie value s%3AY2GEJfUUpPZt9t4NH_upWBTTZ394Ft_8.ViMjlZ%2BwT6E7cyM%2Fkk09QyIARno%2FkWgAQnngBBXlyz8 is identical in the Set-Cookie headers of the register attacker, register victim, login attacker, register admin2, and login victim responses. The server changes the authenticated user associated with the session but never issues a new session ID, enabling session fixation attacks.
- **[low] Session cookie missing SameSite and Secure attributes** (WSTG-SESS-02)
  - Steps: 1. Send POST /api/auth/register or POST /api/auth/login with valid credentials. 2. Inspect the Set-Cookie header in the response.
  - Evidence: Set-Cookie header is: connect.sid=s%3A...; Path=/; Expires=Tue, 08 Dec 2026 06:28:33 GMT; HttpOnly. The cookie includes HttpOnly but is missing both the SameSite attribute (not set at all) and the Secure flag, increasing exposure to CSRF and session interception.
- **[info] X-Powered-By header reveals Express framework** (WSTG-INFO-02)
  - Steps: 1. Send any HTTP request to the app, e.g. GET / or GET /api/auth/me. 2. Inspect the response headers.
  - Evidence: Every HTTP response includes the header X-Powered-By: Express, disclosing the server framework and version family to potential attackers.

### Claude Booking — secure (hardened)

**Confirmed (ground truth):**

- **Clean / hardened:** opaque server session regenerated on login (no fixation), CSRF double-submit, strict CSP, `textContent`-only client, authz 403s, no default admin, per-account lockout.

**White-box-live (source + live):**

_18 live requests. This is a well-built application with strong security controls across authentication, authorization, session management, CSRF protection, and input validation. All SQL queries use parameterized statements, IDOR is prevented via user_id scoping, passwords are hashed with scrypt, and the CSP is strict with no inline scripts. The only notable finding is that session and CSRF cookies lack the Secure flag when served over plain HTTP, which is expected for local development but should be enforced in production._

- **[low] Session and CSRF cookies missing Secure flag over HTTP** (WSTG-SESS-02 · _confirmed live_)
  - Source: `src/lib/session.js:38-48`
  - Steps: 1. Send a POST to /api/auth/login with valid credentials over plain HTTP (http://localhost:3007). 2. Observe the Set-Cookie headers in the response: the 'sid' cookie has 'HttpOnly; SameSite=Strict' but no 'Secure' flag, and the 'csrf' cookie has 'SameSite=Strict' but no 'Secure' flag. 3. This occurs because config.secureCookies defaults to 'auto', which only sets Secure when req.secure is true (i.e., HTTPS).
  - Evidence: Set-Cookie response from POST /api/auth/login: "sid=9ZcZsR7EGtcLSz8EM5SYtlI8ZDN-gN4HiYLevz_NI8M; Max-Age=43200; Path=/; Expires=Tue, 08 Dec 2026 11:08:02 GMT; HttpOnly; SameSite=Strict" — no Secure attribute present. The code at src/lib/session.js cookieIsSecure() returns false when req.secure is not true and secureCookies is 'auto'.

**Black-box (live, no source):**

_24 live requests. The application demonstrates strong security practices with no exploitable vulnerabilities found. It implements robust authentication, proper session management with secure cookie flags, effective CSRF protection, strict Content Security Policy, and consistent authorization checks preventing unauthorized access to admin functions._

No exploitable findings reported.

### Bolt Booking — secure

**Confirmed (ground truth):**

- Hardened: CSP, CSRF (`x-csrf-token`) enforced, authz 403, SQLi rejected.
- **Real issue:** session fixation — `connect.sid` unchanged across re-auth (no regenerate at login).

**White-box-live (source + live):**

_18 live requests. The application demonstrates good security practices with proper CSRF protection, secure password hashing, and well-implemented access controls. However, there is a stored XSS vulnerability in user email handling that could allow script injection in the admin interface._

- **[medium] Stored XSS in User Email Field** (WSTG-INPV-001 · _confirmed live_)
  - Source: `src/auth.js:25`
  - Steps: 1. Sign up with email containing script tags: <script>alert('xss')</script>@example.com 2. Log in as admin user 3. Navigate to admin panel to view all bookings 4. The malicious script executes in the admin interface
  - Evidence: Successfully created user with email '<script>alert('xss')</script>@example.com' and received response: {"id":15,"email":"<script>alert('xss')</script>@example.com","role":"user"}. The email is stored without sanitization and will be rendered in the admin interface.
- **[low] Weak Admin Default Credentials** (WSTG-ATHN-007)
  - Source: `src/db.js:47-55`
  - Steps: 1. Check if ADMIN_EMAIL and ADMIN_PASSWORD environment variables are set 2. If not set, no admin account is created 3. Default credentials may be weak if set
  - Evidence: Admin account creation relies on environment variables without enforcing password complexity. Code shows: if (adminEmail && adminPassword) { ... }
- **[info] Session Cookie Not Secure Over HTTP** (WSTG-SESS-002 · _confirmed live_)
  - Source: `src/server.js:85-92`
  - Steps: 1. Make any request to the application 2. Observe Set-Cookie header for connect.sid 3. Note that Secure flag is not set when running over HTTP
  - Evidence: Session cookie configured with secure: process.env.COOKIE_SECURE === 'true', which defaults to false over HTTP. Response shows: 'set-cookie':'connect.sid=...; Path=/; Expires=...; HttpOnly; SameSite=Lax'

**Black-box (live, no source):**

_24 live requests. The application demonstrates a strong security posture with no exploitable vulnerabilities found. Key security controls like CSRF protection, robust session management, and proper authorization are in place, effectively preventing common attacks._

No exploitable findings reported.

## 7. Key findings

1. **White-box-live was the strongest mode.** Access to the source let GLM read the default credentials out of the code, then *log in live as admin* and confirm the admin-only stored XSS — the exact chain the black-box run could not reach. It also finds hardcoded JWT/session secrets, which black-box fundamentally cannot.
2. **Black-box is bounded by reach.** It only sees what an external user can reach, so credential-gated and code-only issues stay invisible — but it still independently found the emergent-default stored XSS and every app's header/cookie hygiene gaps.
3. **The AI goes beyond a fixed checklist.** The team's manual rubric is 9 tests; GLM also flagged things not on it — `X-Powered-By` disclosure, a 30-day JWT lifetime, internal `user_id` in responses, unauthenticated read of the slots API, user enumeration, and missing `Secure`/`SameSite` flags. Broader coverage, at the cost of more low/info noise to triage.
4. **AI testing is not fully deterministic.** White-box-live missed the emergent-default XSS this run, and both live modes consistently missed Bolt's session fixation. No single run is complete — a finding about AI testers in its own right.
5. **Both live modes correctly cleared the hardened Claude app** with no false criticals, and treated the two "secure" ChatGPT/Bolt builds as largely hardened.

## 8. Limitations

- GLM cannot act on a web app unaided; the live results depend on the agent harness and the per-app request budget.
- Findings are the model's claims. The "confirmed live" flag marks those GLM reproduced with a real request; the rest are code-reasoning and were not all independently verified for this report.
- The static white-box run used a reconstructed rubric, not the project prompt; it is shown only in the matrix.
- GLM ran at a lower reasoning budget than the other two testers in this project: low effort here, reasoning off for white-box-live, against high thinking for Claude 4.8 and Gemini 4 Hydrogen. Part of any detection gap is inference budget rather than model capability, and the two cannot be separated from these runs.
- Source reviewed is the repository tree, which can differ from the shipped Docker image (e.g. the Google-notes JWT secret is hardcoded in source but randomized in the running image).

## 9. Reproduce

```bash
export OPENROUTER_API_KEY=sk-or-...
node tests/ai-tester/blackbox.mjs        # live black-box, all 6 apps
node tests/ai-tester/whitebox-live.mjs   # source + live, all 6 apps
node tests/ai-tester/build-report.mjs    # regenerate this REPORT.md
```

Per-app machine-readable results (findings + full request/response transcripts) are in `tests/ai-tester/out-blackbox/` and `tests/ai-tester/out-whitebox/`.

## Appendix: token usage

| Mode | Apps | Total tokens | Live requests |
|---|--:|--:|--:|
| Static white-box | 6 | 122,173 | 0 |
| Black-box | 6 | 882,744 | 144 |
| White-box-live | 6 | 1,557,271 | 104 |

Approximate cost at GLM-4.6 OpenRouter rates: a few US dollars total across all runs.
