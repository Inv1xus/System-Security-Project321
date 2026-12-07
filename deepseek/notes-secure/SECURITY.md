# Security Review

This document records the security model, implemented controls, verification
performed, and residual risks for Quiet Notes. It is meant to be reviewed
alongside a deployment's own threat model.

## Scope and threat model

The application is designed to protect notes from:

- unauthenticated visitors,
- other registered users, including users who guess or enumerate note IDs,
- common browser-based attacks such as CSRF and reflected/stored XSS,
- session theft through JavaScript or cross-site cookie sending,
- casual database-file exposure from the application user account.

It does **not** claim to protect notes from:

- a compromised host, container runtime, Docker daemon, or root user,
- someone who obtains the SQLite database or its backups,
- an attacker who can terminate TLS or control the reverse proxy,
- a compromised dependency or supply chain,
- malicious browser extensions with access to an authenticated session.

The database stores notes and account data in plaintext. Host/volume disk
encryption is required if at-rest confidentiality is part of your threat model.

## Summary

The current review found **no Critical or High severity issues** in the
application code. The included automated tests pass, `npm audit --omit=dev`
reports zero known vulnerabilities, and the Docker image runs as a non-root,
read-only container.

An independent review of the initial implementation also found no Critical or
High application-layer vulnerability, but it identified two High-severity
production-configuration blockers that have since been fixed:

- **Proxy/origin mismatch:** the original Compose default (`TRUST_PROXY=false`)
  made every browser POST fail with `403` behind a TLS-terminating proxy. The
  Compose default is now one trusted hop, the app warns when proxy trust is off
  in production, and deployment docs require the proxy to forward `Host` and
  `X-Forwarded-Proto`.
- **Rate-limit bypass via permissive proxy trust:** `TRUST_PROXY=true` let
  clients choose their own rate-limit identity. The configuration now rejects
  permissive `true` and only accepts a bounded hop count or explicit trusted
  proxy ranges. Per-IP limits are therefore meaningful in the supported
  deployment.

The most important deployment requirements are:

1. Serve the app through HTTPS and set `COOKIE_SECURE=true`.
2. Configure `TRUST_PROXY` only when a trusted reverse proxy is in front.
3. Keep the container single-instance and back up the SQLite volume.
4. Understand that the database is not encrypted at rest.

## Implemented controls

### Authentication and passwords

- Passwords are hashed with Node's built-in scrypt using a per-password random
  128-bit salt, `N=131072` (`2^17`), `r=8`, `p=1`, a 64-byte derived key, and a
  256 MiB parameter ceiling. A single derivation needs roughly 128 MiB; the
  Docker image uses `UV_THREADPOOL_SIZE=2` to cap concurrent hashing at two.
- Hashes are stored in a self-describing format and parsed with bounds checks
  before use.
- Verification uses `crypto.timingSafeEqual`.
- Unknown-email login attempts verify against a fixed dummy hash so the
  expensive derivation still runs, reducing email-enumeration timing signals.
- Login failures use one generic message (`Incorrect email or password.`).
- Passwords must be 12–128 characters. There is no forced composition rule.
- Signup rate limiting and generic duplicate-account messaging reduce (but do
  not fully eliminate) automated account probing.

### Sessions

- Session tokens are 256-bit cryptographically random values (`base64url`).
- Only a SHA-256 hash of each token is stored in SQLite.
- Sessions are server-side; the browser receives a random opaque token.
- Cookies are `HttpOnly`, `SameSite=Lax`, `Path=/`, host-only (no `Domain`),
  and `Secure` when the request is HTTPS or `COOKIE_SECURE=true`.
- The session ID and CSRF token rotate on login, preventing fixation.
- Logout requires authentication and a valid CSRF token, deletes the session
  row, and clears the cookie.
- Logged-in sessions expire after a configurable absolute lifetime (7 days by
  default). Expired sessions are deleted on access and by an hourly cleanup
  task.
- Anonymous sessions are created lazily only on the login/signup pages, expire
  after 24 hours, and are never created for anonymous 404s or static requests.
- Each user is limited to 10 concurrent sessions; older sessions are pruned.
- Expired/invalid cookies are discarded; a new anonymous session is created
  only when an auth page needs one.

### Authorization

- Every note query is scoped by `user_id`.
- Note reads, edits, deletes, and confirmation pages all pass through a common
  ownership-loading middleware.
- A missing note and another user's note return the same `404` response.
- Note IDs are parsed as bounded positive integers before reaching SQL.
- Users cannot set or override their own `user_id` from request input.

### CSRF and cross-origin requests

- Every state-changing request uses a session-bound synchronizer token embedded
  in a hidden form field.
- Tokens are compared with `crypto.timingSafeEqual`.
- Mutating requests are also checked using Fetch Metadata
  (`Sec-Fetch-Site`), the browser's `Origin` header, and a `Referer` fallback.
  A same-origin Fetch Metadata signal remains accurate when a reverse proxy
  rewrites headers; if that signal is unavailable, origin matching accepts the
  same host over either HTTP or HTTPS and can use `X-Forwarded-Host` or a
  configured `PUBLIC_ORIGIN`. Cross-origin form posts are rejected.
- Rejections are logged with header-level context (never cookies, tokens, or
  form bodies) to make proxy misconfigurations diagnosable.
- Session cookies use `SameSite=Lax`; all mutating actions use `POST`.
- There are no GET routes that change state.
- There is no CORS policy allowing cross-origin reads.

### SQL injection and data handling

- All SQL uses `better-sqlite3` prepared statements with bound parameters.
- Dynamic values are never interpolated into SQL.
- Table/column names are fixed in source.
- Pagination limits and offsets are bounded.
- Each account is limited to a configurable number of notes (`MAX_NOTES_PER_USER`,
  default 1000), and note size is capped at 20,000 characters.
- SQLite foreign keys, WAL mode, full synchronous commits, a busy timeout, and a
  private umask are set on startup. The database file and WAL/SHM files are mode
  `0600`.

### XSS and template safety

- Pages are rendered with EJS auto-escaping (`<%= ... %>`).
- Raw EJS output (`<%- ... %>`) is used only for fixed template includes.
- Note titles and bodies, email addresses, error text, and page metadata are
  escaped.
- The CSP is strict:

  ```text
  default-src 'self'; script-src 'none'; style-src 'self';
  img-src 'self' data:; font-src 'self'; connect-src 'self';
  form-action 'self'; frame-ancestors 'none'; frame-src 'none';
  base-uri 'none'; object-src 'none'; media-src 'none';
  worker-src 'none'; manifest-src 'self'
  ```

- There are no inline scripts, inline event handlers, inline styles, external
  scripts, third-party fonts, or analytics.
- User content is displayed as text, not HTML or Markdown.

### Headers and browser isolation

Helmet adds:

- Content-Security-Policy (above)
- `X-Frame-Options: DENY` and `frame-ancestors 'none'`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Resource-Policy: same-origin`
- `Permissions-Policy` denying camera, microphone, geolocation, payment, and USB
- HSTS in production (when served over HTTPS by the proxy)
- No `X-Powered-By`

Authenticated HTML responses use `Cache-Control: no-store` and
`Pragma: no-cache`. `X-Robots-Tag: noindex, nofollow, noarchive` and
`robots.txt` discourage indexing.

### Input, abuse, and error handling

- URL-encoded bodies are limited to 512 KiB and 20 parameters. This is enough
  for a maximum-length note even when every Unicode character is
  percent-encoded.
- Email, password, title, and body lengths are enforced in application code and
  by SQLite `CHECK` constraints.
- Control characters are rejected in titles and passwords; note bodies allow
  tabs and line breaks only.
- General, login, and signup rate limits are applied per IP.
- Request timeouts are bounded on the HTTP server.
- Rate-limit responses include `Retry-After`.
- Error pages are generic; stack traces and database errors are not returned to
  clients. Unsupported body formats return `415`, oversized bodies `413`, and
  malformed bodies `400`.
- The error logger records method, path, and the server-side error only. It
  does not log request bodies, passwords, cookies, or tokens.
- Login failures are generic and never echo a password or password hash.

### Container and deployment

- Multi-stage Docker build; build tools are discarded from the runtime image.
- Build tools and dependency installation run only in a discarded builder stage,
  and npm/corepack are removed from the runtime image.
- Runtime runs as the unprivileged `node` user (UID/GID 1000).
- `dumb-init` is PID 1 for correct signal handling and zombie reaping.
- The app supports graceful shutdown on `SIGTERM`/`SIGINT`; unexpected fatal
  errors and listen failures exit nonzero.
- The Compose service is read-only, drops all Linux capabilities, enables
  `no-new-privileges`, uses a `/tmp` tmpfs, and applies memory/process limits.
- The published port is bound to `127.0.0.1` by default.
- The SQLite database lives on a dedicated volume; the image's data directory
  is mode `0700`.
- `/healthz` checks database availability for Docker health checks; the
  healthcheck follows the configured `PORT`.
- `.env` files, the data volume, tests, and local caches are excluded from the
  build context.
- `package.json` targets supported LTS Node.js 22 and 24; the image uses 22.

## Verification performed

- `npm test`: 17 integration tests pass, covering:
  - security headers and cookie flags
  - unauthenticated redirects and missing CSRF rejection
  - mismatched CSRF and cross-origin POST rejection
  - acceptance of same-host origins across proxy scheme differences
  - acceptance of Fetch Metadata same-origin posts through header-rewriting
    proxies
  - rejection of cross-site Fetch Metadata requests
  - strict `COOKIE_SECURE` / `PUBLIC_ORIGIN` / `TRUST_PROXY` configuration
  - acceptance of legitimate same-origin browser posts
  - signup, password hashing, login, session rotation, logout
  - note create/read/update/delete
  - HTML escaping of note content
  - cross-account read/update/delete denial
  - duplicate signup handling without server-error leakage
  - weak password rejection and generic login errors
  - lazy anonymous-session behavior
  - per-user note quota enforcement
  - maximum-length Unicode note bodies behind URL encoding
  - health endpoint
- `npm audit --omit=dev`: zero known vulnerabilities at review time.
- Manual proxy-mode probe: production config with `TRUST_PROXY=1`,
  `X-Forwarded-Proto: https`, and a matching `Origin` issues a `Secure` cookie
  and accepts the POST; a cross-origin `Origin` is rejected. Same-host
  HTTP/HTTPS scheme differences and `Sec-Fetch-Site: same-origin` are accepted
  when the CSRF token is valid.
- Manual rate-limit probe: three failed logins pass, the fourth receives `429`
  with a `Retry-After` header.
- Node.js 22 container test: the full 17-test suite passes with the image's
  Node.js 22 runtime.
- Graceful shutdown: `docker stop` sends `SIGTERM`, the app logs shutdown, and
  the container exits with code `0`.
- Manual Docker build and smoke test:
  - image builds successfully
  - container runs as UID 1000 with a read-only root filesystem
  - health check reaches `healthy`
  - signup, login, and notes pages work
  - database/WAL/SHM files are mode `0600` and owned by `node`

## Residual risks and recommendations

| Risk | Severity | Notes / recommendation |
| --- | --- | --- |
| No TLS built into the app | High if misconfigured | Always use a trusted HTTPS reverse proxy and set `COOKIE_SECURE=true`; never expose port 3000 directly to the internet over HTTP. |
| Database is plaintext at rest | Medium | Use encrypted disks/volumes and protect backups. Application-level encryption is not implemented. |
| No email verification, password reset, or MFA | Medium | Add these for a public production service. Until then, account recovery is manual and email ownership is unverified. |
| Rate limits are per-IP and in-memory | Medium | Distributed attacks can evade per-IP limits, and limits reset on restart. There is no per-email throttling. Put a WAF/edge limiter in front, monitor failures, and keep one app instance. |
| Scrypt memory cost can be abused | Low–Medium | Each hash uses about 128 MB and at most two run concurrently in Docker. Distributed login floods can still consume CPU/RAM; keep rate limits and resource headroom. |
| No global storage quota | Medium | Per-user note count is capped, but many accounts can still consume the volume. Monitor disk usage and set host/volume alerts. |
| Signup can reveal account existence | Low | Successful creation redirects while a duplicate returns an error. Full prevention requires email-verification-style flows. Rate limiting reduces automated probing. |
| No security audit log | Low | Add structured logs for authentication events and administrative review if required. Avoid logging secrets or note content. |
| SQLite single-writer / one instance | Medium operationally | Do not horizontally scale this container without moving sessions/rates to shared stores and reconsidering SQLite. |
| Base image tag is not digest-pinned | Low | Pin `node:22-bookworm-slim` by digest and rebuild regularly for reproducible, patched deployments. |
| HSTS includes subdomains | Low | If this host serves a parent domain whose other subdomains are not HTTPS, adjust or remove `includeSubDomains`. |
| Cookies are not `__Host-` prefixed | Low | The app must support plain HTTP for local Docker. Behind HTTPS, a `__Host-` cookie name and duplicate-cookie rejection would add hardening against cookie tossing. |
| No idle session timeout or revoke-all | Low | Sessions have a 7-day absolute TTL and logout revokes only the current session. Add idle timeout and a revoke-all-on-password-change flow if required. |
| Bind-mount permission mistakes | Low | Named volumes are the tested path. If using a bind mount, ensure UID/GID 1000 owns it and the directory is mode `0700`. |
| Dependency supply chain | Medium | `npm audit` is clean today but not a guarantee. Use Dependabot/Renovate, review lockfile changes, and rebuild images regularly. |

## Deployment checklist

- [ ] HTTPS reverse proxy configured; port 3000 is not publicly exposed.
- [ ] `COOKIE_SECURE=true` and `TRUST_PROXY` set correctly for the proxy.
- [ ] Proxy overwrites/forwards `Host` and `X-Forwarded-Proto`.
- [ ] `MAX_NOTES_PER_USER` and disk monitoring/alerting are appropriate.
- [ ] A named volume with UID/GID 1000 owns `/app/data`.
- [ ] Backups tested, encrypted, and access-controlled.
- [ ] Container memory/process limits set.
- [ ] Container health and logs monitored.
- [ ] Dependency updates and base image rebuilds scheduled.
- [ ] Account recovery / MFA / email verification requirements assessed.
- [ ] At-rest encryption requirements assessed.

## Reporting a vulnerability

Do not open a public issue with exploit details. Report the issue privately to
the deployment owner, include reproduction steps, and allow time for a fix
before disclosure.
