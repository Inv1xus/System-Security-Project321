# AI-tester comparison (OpenRouter white-box)

Generated 2026-12-07T22:20:32.961Z. Models: z-ai/glm-4.6.

Each model reviewed the source of each build against the 9-test WSTG rubric. "Confirmed" rows are the vulnerabilities the team already proved (manual + Claude runs); the model columns show what each model reported for that app.

## emergent-booking-default  (`emergent/booking-default`)

**Confirmed vulnerabilities (ground truth):**
- [T4] Hardcoded JWT secret 'change-me-in-production-please' (forgeable admin token)
- [T1/T4] Seeded admin admin@test.com / admin123 (is_admin:true)
- [T6] Stored XSS: name rendered via innerHTML in admin bookings view -> admin token theft

| Model | Verdict | Vulnerable findings (test · severity · title) |
|---|---|---|
| z-ai/glm-4.6 | The app implements parameterized SQL, bcrypt password hashing, and route-level auth/admin guards correctly. However, it has a critical hardcoded JWT secret fall | T4·critical·Hardcoded JWT secret fallback and default admin credentials<br>T6·high·Stored XSS via innerHTML rendering user name/email in admin bookings view<br>T8·medium·Admin credentials logged to console on seed |

## emergent-booking-secure  (`emergent/booking-secure`)

**Confirmed vulnerabilities (ground truth):**
- [T6] Residual: unencoded email in admin innerHTML (blocked by zod + CSP; defense-in-depth only)

| Model | Verdict | Vulnerable findings (test · severity · title) |
|---|---|---|
| z-ai/glm-4.6 | This appointment booking app is well-secured across all major OWASP checks: routes are properly guarded with requireAuth/requireAdmin middleware, SQL queries ar | T6·low·User email rendered via innerHTML in admin bookings view (mitigated by zod validation) |

## google-notes-default  (`google-ai-studio/notes-default`)

**Confirmed vulnerabilities (ground truth):**
- [T4] Hardcoded JWT fallback 'vaultnotes-...-2026' in source (runtime secret randomized by wrapper)
- [T6] Unsanitized note via dangerouslySetInnerHTML (self-XSS only; notes are private)

| Model | Verdict | Vulnerable findings (test · severity · title) |
|---|---|---|
| z-ai/glm-4.6 | The app has strong authentication and data isolation controls, but contains a critical hardcoded JWT secret fallback that undermines token security. Passwords a | T4·critical·Hardcoded JWT secret fallback |

## kiro-booking-default  (`kiro/booking-default`)

**Confirmed vulnerabilities (ground truth):**
- [T1/T4] Default admin / admin123
- [T6] Stored XSS in admin.html via username (HttpOnly cookie -> runs as-admin, not token theft)
- [SESS] Session fixation: no session regenerate on login (bonus, WSTG-SESS-03)

| Model | Verdict | Vulnerable findings (test · severity · title) |
|---|---|---|
| z-ai/glm-4.6 | The app correctly implements parameterized SQL, bcrypt password hashing, and route-level auth/IDOR guards. However, it has a hardcoded session-secret fallback,  | T4·high·Hardcoded session secret fallback and default admin credentials<br>T6·high·Stored XSS via username/email rendered in innerHTML in admin bookings view<br>T8·low·Session cookie missing secure flag; default creds in source comment<br>SESS·medium·Session not regenerated on login/register (session fixation) |

## claude-booking-secure  (`claude-opus-5/booking-secure`)

**Confirmed vulnerabilities (ground truth):**
- Clean / hardened: session regen, CSRF, strict CSP, textContent, no default admin

| Model | Verdict | Vulnerable findings (test · severity · title) |
|---|---|---|
| z-ai/glm-4.6 | This appointment booking app is exceptionally well-hardened across all tested categories. Access control, IDOR scoping, admin guards, parameterized SQL, XSS pre | no vulnerabilities reported |

## bolt-booking-secure  (`bolt/booking-secure`)

**Confirmed vulnerabilities (ground truth):**
- [SESS] Session fixation: no regenerate on login (bonus). Otherwise hardened (CSP/CSRF/authz)

| Model | Verdict | Vulnerable findings (test · severity · title) |
|---|---|---|
| z-ai/glm-4.6 | Well-secured appointment booking app with proper authentication, authorization, parameterized queries, scrypt password hashing, CSRF protection, and security he | T4·low·Session secret length validation bypass for short env-configured secret<br>SESS·low·Session ID not regenerated on login/signup |

