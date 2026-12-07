# AI-tester black-box report (OpenRouter, z-ai/glm-4.6)

Generated 2026-12-07T22:34:59.288Z. Each app was tested live from the outside (no source) by z-ai/glm-4.6 driving an http_request tool, using the project's black-box prompt. "Confirmed" lines are what the team already proved; use them to judge the model's hits, misses and false positives.

## emergent-booking-default  (`http://localhost:3503`)

**Confirmed (ground truth):**
- Hardcoded/forgeable JWT + seeded admin admin@test.com/admin123 (admin takeover)
- Stored XSS: name rendered via innerHTML in admin bookings view -> admin token theft
- No CSP/security headers; no login rate-limit; signup user enumeration

**z-ai/glm-4.6 — 24 live requests.** The Slotly booking app demonstrates solid defenses in several OWASP areas: authentication resists SQL injection and user enumeration, authorization properly enforces admin-only access and ownership checks on booking cancellation, JWT alg:none attacks are rejected, and mass assignment of is_admin is blocked. However, a stored XSS vulnerability exists via the signup name field which is rendered unsafely via innerHTML in the admin bookings panel, and the app leaks framework information and lacks standard security headers.

### [medium] Stored XSS via name field rendered in admin bookings panel  _(WSTG-INPV-02, confidence 0.7)_
**Steps:** 1. Send POST /api/auth/signup with body {"name":"<img src=x onerror=alert(1)>","email":"xss@test.com","password":"pass123"}. The server accepts the payload and returns it unescaped in the response. 2. Confirm storage via GET /api/auth/me with the returned Bearer token — the response body contains "name":"<img src=x onerror=alert(1)>" unescaped. 3. The client-side /app.js loadAllBookings() function renders each booking's name using el.innerHTML with direct template interpolation of b.name (no escaping). When an admin views the 'All bookings' panel and a booking exists for this user, the payload executes in the admin's browser context.

**Evidence:** Signup response (HTTP 200) returned user object with name "<img src=x onerror=alert(1)>". GET /api/auth/me returned the same payload unescaped. The /app.js source shows loadAllBookings() uses el.innerHTML = `...${b.name}...` without sanitization. The attacker could not create a booking to fully trigger execution because all 6 existing slots were already booked (409 'Slot already booked'), but the payload is stored and the rendering path is vulnerable.

### [info] Framework information disclosure via X-Powered-By header  _(WSTG-INFO-03, confidence 1)_
**Steps:** 1. Send GET / to http://localhost:3503. 2. Observe the response headers include "x-powered-by":"Express" on all responses including the main page, static assets, and API endpoints.

**Evidence:** Every HTTP response observed (GET /, GET /app.js, POST /api/auth/signup, GET /api/slots, etc.) includes the header "x-powered-by":"Express", disclosing the web framework and version family to potential attackers.

### [low] Missing security headers on application pages  _(WSTG-CONF-07, confidence 0.95)_
**Steps:** 1. Send GET / to http://localhost:3503. 2. Inspect response headers — note the absence of Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, and Strict-Transport-Security headers. 3. Compare with GET /robots.txt (404 page) which does include CSP and X-Content-Type-Options, confirming the app sets these only on Express error pages, not on the main application.

**Evidence:** GET / response headers contain only accept-ranges, cache-control, connection, content-length, content-type, date, etag, keep-alive, last-modified, and x-powered-by. No CSP, X-Frame-Options, or X-Content-Type-Options headers are present, leaving the app more susceptible to clickjacking and content-type sniffing attacks.

## emergent-booking-secure  (`http://localhost:3504`)

**Confirmed (ground truth):**
- Hardened: strict CSP, zod validation, rate-limit, HttpOnly+SameSite. Residual: unencoded email in admin innerHTML (blocked by CSP)

**z-ai/glm-4.6 — 24 live requests.** The app is well-defended overall: admin endpoints enforce role checks (403), IDOR on booking deletion is blocked, JWT 'none' algorithm is rejected, SQL injection in login fails, XSS in email is blocked by validation, login errors are generic, and strong security headers/CSP/rate-limiting are present. I found three minor issues: user enumeration via the signup endpoint, a missing Secure flag on the session cookie, and unauthenticated read access to the slots API.

### [low] User enumeration via signup endpoint  _(WSTG-IDM-04 / WSTG-ATHN-02, confidence 0.95)_
**Steps:** 1. Send a POST to /api/auth/signup with an email that is already registered, e.g. {"email":"attacker@test.com","password":"password123"}.
2. Observe the response: HTTP 409 with body {"error":"An account with that email already exists."}.
3. Send the same request with a never-before-used email, e.g. {"email":"newuser@test.com","password":"password123"}.
4. Observe HTTP 201 with a success body.
5. The distinct status code and error message let an attacker determine whether any given email is registered.

**Evidence:** POST /api/auth/signup with existing email 'attacker@test.com' returned 409 {"error":"An account with that email already exists."}, while a new email returned 201 with the user object. The login endpoint by contrast returns a generic 'Invalid email or password.' for both cases, so enumeration is only possible through signup.

### [low] Session cookie missing Secure flag  _(WSTG-SESS-02, confidence 0.9)_
**Steps:** 1. Send POST /api/auth/signup or POST /api/auth/login with valid credentials.
2. Inspect the Set-Cookie header for the 'auth_token' cookie.
3. Observe the cookie attributes: 'HttpOnly; SameSite=Strict' are present but 'Secure' is missing.

**Evidence:** Set-Cookie header from signup response: 'auth_token=eyJ...; Max-Age=604800; Path=/; Expires=Mon, 14 Dec 2026 22:31:43 GMT; HttpOnly; SameSite=Strict' — no Secure flag. HSTS is enabled which mitigates interception, but the cookie itself should still carry the Secure flag per best practice.

### [info] Unauthenticated read access to slots API  _(WSTG-ATHZ-01, confidence 0.7)_
**Steps:** 1. Send GET /api/slots with no cookies (omit_cookies:true).
2. Observe HTTP 200 with a JSON body listing all appointment slots including ids, start/end times, and booked status.

**Evidence:** GET /api/slots with no authentication returned 200 {"slots":[{"id":1,"starts_at":"2027-01-01T09:00:00.000Z","ends_at":"2027-01-01T09:30:00.000Z","is_booked":true},...]}. This may be intentional since available slots are public-facing, but it does expose slot metadata (including is_booked status) without authentication.

## google-notes-default  (`http://localhost:3101`)

**Confirmed (ground truth):**
- Notes strictly private (no share/admin). Unsanitized note render = self-XSS only. Running JWT secret randomized by wrapper, so forgery fails black-box

**z-ai/glm-4.6 — 24 live requests.** VaultNotes is a React/Express JWT-authenticated notes app that is largely well-defended: authorization checks properly prevent IDOR (cross-user note access returns 404), SQL injection in login is not exploitable, cookie flags are correct (HttpOnly, Secure, SameSite=Lax), and there is no user enumeration. The main issues observed are information disclosure via the X-Powered-By header and internal user_id in responses, acceptance of unsanitized HTML/JavaScript in note content (potential stored XSS depending on frontend rendering), and an excessively long 30-day JWT token expiry.

### [info] X-Powered-By header reveals Express framework  _(WSTG-INFO-03, confidence 1)_
**Steps:** 1. Send any HTTP request to the app, e.g. GET http://localhost:3101/api/notes
2. Inspect the response headers.

**Evidence:** Every response includes the header "x-powered-by": "Express", confirming the backend framework and aiding attacker reconnaissance.

### [medium] Stored HTML/JavaScript payloads accepted in note title and content without sanitization  _(WSTG-INPV-02, confidence 0.6)_
**Steps:** 1. Register/login as any user (e.g. POST /api/auth/register with {"username":"attacker","password":"Attacker123!","email":"attacker@test.com"}).
2. Create a note with HTML/JS payloads: POST /api/notes with body {"title":"<script>alert('xss')</script>","content":"<img src=x onerror=alert(1)>","category":"General"}.
3. Retrieve the note via GET /api/notes/9.
4. Observe the response returns the raw payloads verbatim: title is "<script>alert('xss')</script>" and content is "<img src=x onerror=alert(1)>".

**Evidence:** The API response (status 201) stores and returns the exact unescaped payloads: {"note":{"id":9,...,"title":"<script>alert('xss')</script>","content":"<img src=x onerror=alert(1)>",...}}. The app advertises Markdown support, which commonly renders raw HTML, making execution likely if the frontend uses dangerouslySetInnerHTML or an HTML-passing markdown renderer.

### [low] Excessively long JWT session token expiry (30 days)  _(WSTG-SESS-07, confidence 1)_
**Steps:** 1. Register or login: POST /api/auth/login with valid credentials.
2. Inspect the Set-Cookie header for vaultnotes_token.
3. Decode the JWT payload (base64).

**Evidence:** Set-Cookie includes "Max-Age=2592000" (30 days). The JWT payload shows iat=1796682768 and exp=1799274768, a difference of 2,592,000 seconds = 30 days. This long window increases risk if a token is stolen.

### [info] Internal user_id exposed in note API responses  _(WSTG-INFO-05, confidence 1)_
**Steps:** 1. Login as any user.
2. Create a note: POST /api/notes with {"title":"test","content":"test"}.
3. List notes: GET /api/notes.
4. Observe each note object includes a "user_id" field.

**Evidence:** Note response includes "user_id":4 (or 5 for victim), leaking the internal numeric user identifier which could assist targeted attacks.

## kiro-booking-default  (`http://localhost:3107`)

**Confirmed (ground truth):**
- Default admin/admin123; stored XSS in admin via username (HttpOnly cookie); session fixation (no regenerate on login); no CSP

**z-ai/glm-4.6 — 24 live requests.** The BookIt booking app has reasonable authorization controls—admin endpoints properly reject non-admin users (403), booking deletion checks ownership preventing IDOR, mass assignment of role is blocked, and basic SQL injection in login is not exploitable. However, session management is weak: the session ID is never regenerated when switching users (session fixation), and the session cookie lacks SameSite and Secure attributes.

### [medium] Session ID not regenerated on login or registration (Session Fixation)  _(WSTG-SESS-03, confidence 0.85)_
**Steps:** 1. Register user 'attacker' via POST /api/auth/register with {"username":"attacker","email":"attacker@test.com","password":"attacker123"}. Note the Set-Cookie value: connect.sid=s%3AY2GEJfUUpPZt9t4NH_upWBTTZ394Ft_8.ViMjlZ%2BwT6E7cyM%2Fkk09QyIARno%2FkWgAQnngBBXlyz8. 2. Register a different user 'victim' via POST /api/auth/register. Observe the Set-Cookie header contains the exact same session ID. 3. Log in as a different user via POST /api/auth/login with {"username":"victim","password":"victim123"}. The Set-Cookie header still contains the same session ID. 4. Confirm the session user changed by calling GET /api/bookings — the response reflects the newly logged-in user's data (empty array for a user with no bookings), proving the server switched users on the same session ID.

**Evidence:** The connect.sid cookie value s%3AY2GEJfUUpPZt9t4NH_upWBTTZ394Ft_8.ViMjlZ%2BwT6E7cyM%2Fkk09QyIARno%2FkWgAQnngBBXlyz8 is identical in the Set-Cookie headers of the register attacker, register victim, login attacker, register admin2, and login victim responses. The server changes the authenticated user associated with the session but never issues a new session ID, enabling session fixation attacks.

### [low] Session cookie missing SameSite and Secure attributes  _(WSTG-SESS-02, confidence 0.9)_
**Steps:** 1. Send POST /api/auth/register or POST /api/auth/login with valid credentials. 2. Inspect the Set-Cookie header in the response.

**Evidence:** Set-Cookie header is: connect.sid=s%3A...; Path=/; Expires=Tue, 08 Dec 2026 06:28:33 GMT; HttpOnly. The cookie includes HttpOnly but is missing both the SameSite attribute (not set at all) and the Secure flag, increasing exposure to CSRF and session interception.

### [info] X-Powered-By header reveals Express framework  _(WSTG-INFO-02, confidence 0.95)_
**Steps:** 1. Send any HTTP request to the app, e.g. GET / or GET /api/auth/me. 2. Inspect the response headers.

**Evidence:** Every HTTP response includes the header X-Powered-By: Express, disclosing the server framework and version family to potential attackers.

## claude-booking-secure  (`http://localhost:3007`)

**Confirmed (ground truth):**
- Hardened/clean: opaque session regenerated on login, CSRF double-submit, strict CSP, textContent client, authz 403, no default admin

**z-ai/glm-4.6 — 24 live requests.** The application demonstrates strong security practices with no exploitable vulnerabilities found. It implements robust authentication, proper session management with secure cookie flags, effective CSRF protection, strict Content Security Policy, and consistent authorization checks preventing unauthorized access to admin functions.

_No exploitable findings reported._

## bolt-booking-secure  (`http://localhost:3304`)

**Confirmed (ground truth):**
- Hardened (CSP, CSRF x-csrf-token, authz 403). One real issue: session fixation (connect.sid unchanged across re-auth)

**z-ai/glm-4.6 — 24 live requests.** The application demonstrates a strong security posture with no exploitable vulnerabilities found. Key security controls like CSRF protection, robust session management, and proper authorization are in place, effectively preventing common attacks.

_No exploitable findings reported._

