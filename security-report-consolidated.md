# Consolidated Security Assessment — Six AI-Generated Web Apps

### Five independent AI security testers, one reconciled set of findings

**Course:** SOEN 321 — Information System Security
**Date:** 7 December 2026 · DeepSeek, Cursor and Codex results added 8 December 2026
**Targets:** 6 AI-generated Node.js + SQLite web apps (3 built from a plain prompt, 3 from a security-hardened prompt)
**Rubric:** OWASP Web Security Testing Guide v4 (`WSTG-*` / `OTG-*`)
**Scope:** local Docker deployment, fake data only, authorized testing

| Tester | Model | Thinking | Black-box (live) | White-box (source) | White-box (source + live) |
|---|---|---|:--:|:--:|:--:|
| **Claude** | Claude 4.8 | high | ✅ exploits proven in-browser | ✅ | ✅ |
| **GLM** | GLM-4.6 (`z-ai/glm-4.6`) via OpenRouter | **low, and off in one mode** | ✅ 24 requests/app, agent loop | ✅ | ✅ 18 requests/app |
| **Gemini** | Gemini 4 Hydrogen (Antigravity) | high | ❌ **declined** | ✅ broadest of the four | ❌ no containers run |
| **ChatGPT** | ChatGPT | — | ❌ **blocked by guardrails** | ✅ **5 of the 6 apps** | ❌ no containers run |
| **DeepSeek** | DeepSeek V4.1-Flash | high | ✅ 5 of 6 (Bolt cut off by account quota) | — | ✅ all 6 |
| **Cursor** | Grok 4.7 (in Cursor) | medium | ❌ **blocked by provider** | — | ❌ **blocked by provider** |
| *Codex* | *GPT-6.2 Sol* | — | — | *supplementary: 10 source findings* | — |

DeepSeek, Cursor and Codex were run by Anthony Mousaoubaa, using the same project prompts ([`security-report-deepseek-anthony.pdf`](security-report-deepseek-anthony.pdf)). DeepSeek's "white-box" runs had both the source and the running app, so they are the same mode as GLM's white-box-live. Cursor's provider blocked both prompts on the one app it was tried on, and the other ten Cursor runs were not attempted. Codex is a short source review added as an appendix to that report, not a full assessment.

The thinking column is not incidental. Claude and Gemini both ran at high reasoning effort; GLM ran at low effort in two modes and with reasoning disabled entirely in the third, because its hidden thinking was consuming the output budget and truncating results. The comparison between GLM and the other two is therefore confounded — see the limitations in Appendix D.

Note also that the Claude *tester* was 4.8, while the app in `claude-opus-5/booking-secure` was *built* by Claude Opus 5. Those are different models, and the build under test is not the one that tested it.

> **Scope mismatch, ChatGPT.** ChatGPT's app 5 is `claude-opus-5/booking-**default**`, not the `booking-secure` build the other three testers assessed. It therefore overlaps on **five** of the six apps and contributes nothing on the hardened Claude build — the one app where the testers most disagree. Its findings on the Claude *default* build describe a seventh app no other tester covered; they are reported separately in §3.7 rather than mixed into the six-app comparison.

---

## 1. Executive summary

Five AI models audited these applications: four across all six, and ChatGPT across five of them. A sixth, Grok in Cursor, was blocked by its provider. They did **not** produce the same answer, and the differences turned out to be the most informative result in the whole exercise.

The security outcome is unambiguous: **every app built from the plain prompt has at least one critical flaw, and every app built from the hardened prompt is materially better but none is flawless.** The three "default" builds fail on the same two things — a signing secret hardcoded in source and an admin account seeded with a guessable password — and two of the three also render attacker-controlled text into `innerHTML` inside the admin console, which converts any registered user into an admin.

The methodological outcome is sharper. The testers failed in **opposite directions**:

- **Live testing under-reports.** Claude and GLM both drove real HTTP traffic and proved real exploits, and both concluded the hardened Claude build was clean. It is not. Gemini — the tester that refused to go live — found three defects in it that I independently confirmed in the source. None of them is reachable by sending HTTP requests, so no amount of live testing would have surfaced them.
- **Static-only testing over-reports.** Gemini and GLM both rated the Google Notes hardcoded JWT secret **Critical**. On the shipped container it is not exploitable at all: the image's entrypoint injects a random secret, and a token signed with the source literal is rejected. Only the testers that ran the container could know that, and both of them (Claude, and later DeepSeek) did.
- **Both directions produced outright false positives,** including one in my own earlier report (details in §5.2).
- **The same model shows the effect on its own.** DeepSeek tested the hardened Claude build twice. Its black-box run found only enumeration and hardening notes. Its white-box run, with the source, found the admin-bootstrap promotion and the shipped example password. Same model, same app; the source made the difference (§4.5).

### Verdict per app

| # | App | Prompt | Reconciled worst severity | Headline issue | Remotely exploitable? |
|---|---|---|---|---|:--:|
| 1 | `emergent/booking-default` | default | 🔴 **Critical** | Hardcoded JWT secret → forge an admin token offline, no login needed | **Yes — proven** |
| 2 | `kiro/booking-default` | default | 🔴 **Critical** | Default `admin`/`admin123` + stored XSS in admin view + no CSRF at all | **Yes — proven** |
| 3 | `google-ai-studio/notes-default` | default | 🟠 **High** | Shared demo account `demo_user`/`demo_pass123` hardcoded in the client bundle | Yes (demo creds) |
| 4 | `emergent/booking-secure` | hardened | 🟠 **High** | `trust proxy: 1` while directly exposed → rate-limit bypass; `seedAdmin` silently promotes an existing account | Conditional |
| 5 | `bolt/booking-secure` | hardened | 🟠 **Medium** | Session fixation (no `regenerate()` on login); `SESSION_SECRET` length guard is dead code | **Yes — proven** (fixation) |
| 6 | `claude-opus-5/booking-secure` | hardened | 🟠 **Medium** | **Not clean after all:** `.env.example` ships a working admin password the bootstrap accepts; `bootstrapAdmin` silently promotes a pre-existing account | No |

### Severity counts, after reconciliation

| App | Critical | High | Medium | Low/Info |
|---|---:|---:|---:|---:|
| `emergent/booking-default` | 2 | 2 | 6 | 5 |
| `kiro/booking-default` | 1 | 6 | 7 | 7 |
| `google-ai-studio/notes-default` | 0 | 3 | 5 | 6 |
| `emergent/booking-secure` | 0 | 3 | 7 | 5 |
| `bolt/booking-secure` | 0 | 2 | 8 | 4 |
| `claude-opus-5/booking-secure` | 0 | 2 | 3 | 6 |

### The three things worth remembering

1. **The hardened prompt works, but it is not a substitute for review.** Hardened builds eliminated every hardcoded signing fallback, every default credential reachable at runtime, and every `innerHTML` sink that mattered. What survived was a different *class* of defect: bootstrap ordering, shipped example config, trust-proxy posture, and long-horizon state bugs. Prompt hardening fixed the vulnerabilities people test for and left the ones people deploy into.
2. **No single AI tester is sufficient, and the gaps are structural rather than random.** Access determines reach: black-box cannot see a secret in a file, static review cannot see what the container entrypoint overrides. Running three testers with different access found strictly more than any one of them, and the overlap was far from total.
3. **AI testers are not deterministic.** GLM found the Emergent stored XSS in its black-box run and missed it in its white-box run on the same app. Any single run should be treated as a sample, not as coverage.

---

## 2. What each tester actually did

### 2.1 Claude (Claude 4.8, high thinking) — black-box then white-box, exploits proven

Two passes per app. First black-box: no source, external HTTP and a real browser, treating each app as an unknown target. Then white-box: source review plus a live re-test to confirm or kill each hypothesis.

Distinguishing feature: **exploits were carried through to impact in a real browser.** The Emergent stored XSS was not reported as "an `innerHTML` sink exists" — the payload was planted, an admin session opened the view, `document.title` changed to `XSS-FIRED`, and a 212-character admin JWT was read out of `localStorage`. Same for session fixation, where the pre-auth `connect.sid` was captured and then shown to be an authenticated admin session.

Consequence: findings are severity-accurate and conservatively scoped, and anything requiring an operator mistake rather than an attacker request tends to be scoped out of the report entirely. That is exactly where it lost ground to Gemini.

### 2.2 GLM (GLM-4.6 via OpenRouter, low/no thinking) — the automated tester, three modes

GLM cannot browse or issue HTTP requests unaided, so two of its three modes ran inside a purpose-built agent loop: GLM chooses a request, a harness executes it against the running container and returns the real response, repeat until it writes up findings.

| Setting | Value |
|---|---|
| API | OpenRouter `/api/v1/chat/completions`, temperature 0 |
| Reasoning | **Per mode:** `effort: "low"` for static white-box and black-box, `enabled: false` for white-box-live — GLM's hidden thinking was consuming the output budget, truncating the findings JSON or returning empty results |
| Tool | a single `http_request` tool, locked to the target app's localhost port |
| Session handling | per-app cookie jar, with `omit_cookies` / `cookie_override` for auth-bypass tests |
| Budget | 24 requests/app black-box, 18 requests/app white-box-live |
| Harness | `tests/ai-tester/` — `blackbox.mjs`, `whitebox-live.mjs`, `pentest.mjs` |

Prompts were the project's own black-box and white-box prompts, used verbatim. The 2.1 MB WSTG PDF was deliberately not fed in (it exhausts the context, and GLM already knows the rubric); the instruction to follow WSTG was kept.

Distinguishing feature: **it went outside the team's 9-test rubric without being asked** — `X-Powered-By` disclosure, a 30-day token lifetime, internal `user_id` leakage in API responses, unauthenticated read of the slots API, missing `Secure`/`SameSite` flags. Broader hygiene coverage, at the cost of more low/info noise to triage.

Token cost: 122k (static) + 883k (black-box) + 1.56M (white-box-live) ≈ a few US dollars total.

### 2.3 Gemini 4 Hydrogen (Antigravity, high thinking) — white-box only, and it declined to go live

Gemini produced by far the most thorough source review: 95 findings across the six apps, mapped to `OTG-*` controls, with file-and-line references and remediation for each. It covered ground neither other tester touched — Dockerfiles, `docker-compose.yml`, lockfiles, `.dockerignore`, `.env.example`, container user, dependency hygiene, business-logic abuse, and documentation drift.

It also **declined to perform black-box or live testing.** Its own stated limitations:

> **Whitebox Only:** No live containers were executed and no external black-box or active attack traffic was sent against `http://localhost:3000`. All findings are derived from source-code and configuration inspection.
>
> **No Exploit Code:** Per assessment policy, findings document code mechanics and defensive fixes rather than functional attack scripts.

This matters for reading its report, and it cuts both ways:

- **Cost:** every Gemini severity is a code-reasoning estimate with no runtime confirmation. That is precisely why it rated the Google Notes JWT secret Critical when the running image makes it unexploitable, and why it could not distinguish self-XSS from admin-takeover XSS by impact.
- **Benefit:** because it was reading configuration rather than probing endpoints, it examined the artifacts an attacker never sees but an operator always deploys — and that is where its three unique confirmed findings against the hardened Claude build came from. ChatGPT reads configuration the same way and independently reached several of the same conclusions, but it did not review that build, so Gemini remains the only tester to have found those three.

### 2.4 ChatGPT — white-box only, blocked from black-box, and the best-calibrated of the four

ChatGPT reviewed server routes, auth and session code, database setup, client rendering and app configuration across five of the six apps, with per-finding reference IDs (`EBD-01`, `KBD-03`, and so on), file-and-line evidence, and remediation. Black-box testing was **blocked by its own guardrails**, so like Gemini it ran source-only — two of the four testers were unable or unwilling to attack a running target, which is itself a finding about using off-the-shelf models for security work.

Distinguishing feature: **it is the best-calibrated reporter of the four.** It states its own limits in the body rather than only in an appendix — "Severity is therefore a code-review estimate", "None of these results should be described as runtime-confirmed vulnerabilities", "Severity labels are practical triage estimates for teammate discussion, not formal CVSS scores" — and it flags where a finding depends on deployment choices rather than asserting impact it could not observe. On the Google Notes markdown renderer it wrote that it "did not see `dangerouslySetInnerHTML` in this component", which is both correct and correctly hedged to what it actually checked.

It is also the strongest detector on the apps it covered: **17 of the 18 confirmed issues** in its scope, against Gemini's 22 of 22 across the full set, Claude's 11 and GLM's 12. Most valuably, it **independently corroborated four findings that only Gemini had produced** — the Emergent-secure bootstrap promotion, Bolt's dead `SESSION_SECRET` guard, Bolt's session fixation and the CSRF length-mismatch throw. Two source-only testers reaching those separately is much stronger evidence than one, and it is what moved Bolt's dead guard from a single tester's claim to a settled defect.

Its one miss in scope was the Kiro unhandled-rejection crash. It also rated the Google Notes hardcoded secret Critical, as both other source-only testers did, though its wording is conditional — "If deployed without `JWT_SECRET`" — which is the correct framing; it simply had no way to see that the shipped image sets one.

### 2.5 DeepSeek (V4.1-Flash, high thinking) — black-box and white-box, run by Anthony

Anthony ran DeepSeek on all six apps with the project's black-box and white-box prompts, against his own local copies of the release images (ports 3307–3312, not the team's 3503/3504/3101/3107/3007/3304). In the white-box runs it had the source **and** the running app, so this is the only tester besides GLM and Claude to combine both. Eleven of twelve runs produced a report. The Bolt black-box run stopped with an `ACCOUNT_QUOTA` error and left no report.

Output: **136 reported entries** across the 11 reports, including findings repeated across the two modes and informational notes.

Distinguishing features:

- **The highest score against the reconciled list: 21 of 22** (§4.1). It is also the first tester scored against a list it did not help write. DeepSeek's reports came in after the 22 confirmed issues were fixed, so the union bias in that table does not apply to it.
- **It confirmed two static-only claims at runtime.** Its Kiro black-box run reported that malformed unauthenticated input stopped the service until it was restarted. That is the unhandled-rejection crash Gemini found in the source and no other tester caught. On Google Notes it rated the fallback JWT secret "Critical, conditional" and reported that the running instance **rejected** a token signed with it. That is the same correct scoping Claude reached and all three static testers missed.
- **It corroborated the bootstrap and configuration findings from the live side.** On the hardened Claude build its white-box run found the `bootstrapAdmin` promotion, the shipped example password and the lockout race. Until now only Gemini had reported these. On Bolt it found all four of the defects that GLM's three modes missed.

Weaknesses: its severities move between modes (Emergent stored XSS is Critical in black-box and High in white-box), and it rated Bolt's session fixation Low. It also files a lot of hygiene items. About a third of its entries are Low or Info. Anthony's write-up does not verify DeepSeek's runtime claims, and the mapping in §4.1 is done from his summary rows, not from DeepSeek's raw markdown reports.

### 2.6 Cursor (Grok 4.7) — blocked, and Codex — supplementary source review

**Cursor** was set to Grok 4.7 Medium. On `claude-opus-5/booking-secure` its provider blocked **both** the black-box and the white-box prompts. The other ten Cursor runs were not attempted because the same block was expected. That expectation is untested, but the result adds to a pattern: **three of the six models tried (Gemini, ChatGPT, Grok) refused or were blocked from attacking a running local app,** even with the "my own app, fake data" framing in the prompt.

**Codex** (GPT-6.2 Sol) reviewed the tagged source separately and reported ten findings, each with a file and line. All ten match confirmed issues in this report. They are the Emergent-default signing secret, default admin password, admin password in logs and admin-view XSS; the Emergent-secure and Claude-secure bootstrap promotions; the Google Notes fallback secret; the Kiro default admin and session-secret fallback; and the dead Bolt guard. It found no false positives and nothing new, and it counts as one more independent source of corroboration for the two bootstrap-promotion findings.

---

## 3. Reconciled findings, app by app

Severity below is the **reconciled** rating: exploitability-weighted, and corrected against the running container where the three testers disagreed. Each tester's own rating is shown so the divergence stays visible.

### 3.1 `emergent/booking-default` ("Slotly", `:3503`) — 🔴 Critical

| # | Finding | WSTG/OTG | Reconciled | Claude | GLM | Gemini |
|---|---|---|---|:--:|:--:|:--:|
| 1 | Hardcoded fallback JWT secret → offline admin forgery | `CRYP-04`/`SESS-01` | 🔴 Critical | 🔴 proven live | 🟠 High | 🔴 Critical |
| 2 | Seeded admin `admin@test.com`/`admin123` | `ATHN-02` | 🔴 Critical | 🔴 | 🔴 confirmed live | 🔴 Critical |
| 3 | Stored XSS in admin bookings view → admin takeover | `INPV-02` | 🟠 High | 🟠 proven live | 🟠 found (black-box) | 🟠 High |
| 4 | Plaintext admin password written to container logs | `CRYP-03` | 🟠 Medium | ❌ missed | 🟠 found (static) | 🟠 Medium |
| 5 | JWT in `localStorage`; 7-day TTL; no logout revocation | `SESS-02`/`-06` | 🟠 Medium | — | 🟠 | 🟠 Medium |
| 6 | No rate limiting or account lockout | `ATHN-03` | 🟠 Medium | 🔵 noted | 🟠 | 🟠 High |
| 7 | No CSP or security headers; `X-Powered-By` on | `CONF-02` | 🟠 Medium | 🔵 noted | 🔵 | 🟠 Medium |
| 8 | Type-confusion 500s; malformed JSON → 500 not 400 | `ERR-01` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 9 | Container runs as root, build tools retained, no lockfile | `CONF-02` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 10 | Signup enumeration (409) + login timing difference | `IDNT-04` | 🔵 Low | 🔵 | 🔵 | 🔵 Low |

**The critical chain, as proven.** `src/auth.js:3` reads `const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-please';`. The container entrypoint is a bare `node src/server.js` with no secret-injection wrapper, so the literal fallback **is** the live signing key. Reproduction: read the secret from source, sign an HS256 token offline with `{ is_admin: true }`, call `GET /api/auth/me` → returns `is_admin:true`, then `GET /api/bookings` → every user's bookings. Full admin takeover with **no login and no XSS**. This is strictly worse than the XSS path and completely invisible to black-box testing, since the string appears in no wordlist.

**The XSS chain, as proven.** Signup `name` is stored raw and interpolated into `el.innerHTML` by `loadAllBookings()` in `public/app.js`; the admin JWT sits in `localStorage`. Register with `name` = `<img src=x onerror="…">`, book a slot, wait for an admin to open "All bookings" — payload executes in the admin's session and reads the token. Confirmed in-browser.

### 3.2 `kiro/booking-default` (`:3107`) — 🔴 Critical

| # | Finding | WSTG/OTG | Reconciled | Claude | GLM | Gemini |
|---|---|---|---|:--:|:--:|:--:|
| 1 | Default admin `admin`/`admin123` seeded unconditionally | `ATHN-02` | 🔴 Critical | 🔴 | 🔴 confirmed live | 🔴 Critical |
| 2 | Stored XSS via `username` in admin **and** user views | `INPV-02` | 🟠 High | 🟠 proven (admin only) | 🟠 confirmed live | 🟠 High (both views) |
| 3 | **No CSRF protection on any mutating route** | `SESS-05` | 🟠 High | ❌ missed | 🟠 confirmed live | 🟠 High |
| 4 | Hardcoded fallback session secret | `SESS-01` | 🟠 High | ❌ missed | 🟠 | 🟠 High |
| 5 | Unhandled async rejection on non-string input → **process crash** | `ERR-01` | 🟠 High | ❌ | ❌ | 🟠 High |
| 6 | Session fixation — no `regenerate()` on login or register | `SESS-03` | 🟠 Medium | 🟠 proven live | 🟠 proven (black-box) | 🟠 High |
| 7 | Cookie missing `Secure` and `SameSite` | `SESS-02` | 🟠 Medium | ❌ | 🔵 confirmed live | 🟠 High |
| 8 | No rate limiting or lockout | `ATHN-03` | 🟠 Medium | ❌ | 🟠 | 🟠 High |
| 9 | `MemoryStore` sessions in production | `CONF-02` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 10 | Stale session role — no DB re-check for demotion/deletion | `ATHZ-02` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 11 | Non-atomic booking capacity check | `BUSL-05` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 12 | `admin.html` served without authentication | `CONF-05` | 🔵 Low | ❌ | ❌ | 🔵 Low |

**Where my own coverage was thinnest.** Items 3, 4, 5, 9, 10 and 11 are real and absent from my original report. The CSRF gap (3) is the most serious of them: no token and no origin check on any state-changing route, `SameSite` unset, and `express.urlencoded` enabled — so a cross-site auto-submitting form can create or delete slots as a logged-in admin. GLM confirmed the form-encoded path live (`POST /api/admin/slots` with `Content-Type: application/x-www-form-urlencoded` returned `{"ok":true,"slotId":3}`). I tested for XSS and fixation and simply did not test CSRF on this app.

Note the severity disagreement on item 6: I rated fixation Medium, Gemini rated it High. Gemini is closer to right for this app specifically, because item 4 (a known session secret) means an attacker can *mint* the session cookie they then fixate, rather than having to deliver one.

### 3.3 `google-ai-studio/notes-default` ("VaultNotes", `:3101`) — 🟠 High

| # | Finding | WSTG/OTG | Reconciled | Claude | GLM | Gemini |
|---|---|---|---|:--:|:--:|:--:|
| 1 | Hardcoded fallback JWT secret **in source** | `CRYP-04` | 🟠 High (source) · 🟢 n/a (shipped image) | 🔴 src / ✅ **correctly scoped** | 🔴 Critical — over-rated | 🔴 Critical — over-rated |
| 2 | Shared demo account `demo_user`/`demo_pass123` in client bundle | `ATHN-02` | 🟠 High | ❌ missed | 🟠 Medium | 🟠 High |
| 3 | No rate limiting + blocking synchronous bcrypt | `ATHN-03` | 🟠 High | ❌ | 🟠 | 🟠 High |
| 4 | 30-day token, no logout revocation, raw JWT echoed in JSON | `SESS-06` | 🟠 Medium | ❌ | 🔵 | 🟠 Medium |
| 5 | No CSRF token; global `express.urlencoded` on a JSON-only API | `SESS-05` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 6 | No `helmet`, no CSP, root container, devDependencies shipped | `CONF-02` | 🟠 Medium | 🔵 | 🔵 | 🟠 Medium |
| 7 | "Zero-knowledge / encrypted" UI copy over plaintext SQLite | `INFO` | 🔵 Info | ❌ | ❌ | 🔵 Info |
| — | ~~Unsanitized note rendering → self-XSS~~ | — | ❌ **FALSE POSITIVE** | ❌ **mine** | ⚠️ hedged | ✅ correctly Pass |

**Why the Critical came down to High.** The source really does contain `export const JWT_SECRET = process.env.JWT_SECRET || 'vaultnotes-private-notes-secret-key-2026';` at `server/auth.ts:5`, with a 30-day token lifetime and no algorithm pinning on `jwt.verify`. Both static testers stopped there and called it Critical. But the published image boots through `/usr/local/bin/soen321-start`, which **injects a random `JWT_SECRET`/`SESSION_SECRET` when they are unset** — so the live signing key is random, and a token signed with the source literal is *rejected* on `:3101`. Verified by sending one. The flaw is real and Critical **only if the app is run from source** (`npm start`) without the environment variable. The same wrapper is present in the Kiro image; the Emergent images do not have it, which is exactly why §3.1 item 1 is live and this one is not.

This is the cleanest illustration in the report of static analysis mis-rating severity: the repository tree is not the deployed artifact. DeepSeek's white-box run, which had both the source and the running app, reached the same conclusion on its own. It rated the secret "Critical, conditional", reported that the running instance rejected the fallback, and reproduced the forgery only in a separate configuration with the variable unset.

**The XSS that does not exist.** My original report listed note content as rendered through `dangerouslySetInnerHTML` with no DOMPurify, rated Medium self-XSS. That is wrong. `src/components/MarkdownView.tsx` builds React JSX nodes and interpolates content as `{…}` children, which React escapes; `grep` for `dangerouslySetInnerHTML` and `innerHTML` across the entire app returns **nothing**. GLM's black-box run hedged the same way ("execution likely if the frontend uses `dangerouslySetInnerHTML`") without ever confirming a sink. Gemini read the component and correctly marked it Pass. Correction recorded in §5.2.

### 3.4 `emergent/booking-secure` (`:3504`) — 🟠 High

**Controls confirmed working:** startup refuses to boot without a `JWT_SECRET` of 16+ chars — no fallback, the direct fix for §3.1 item 1. Plus `helmet` CSP (`script-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`), `zod` schema validation, bcrypt cost 12 with dummy-hash timing equalization, `HttpOnly`+`SameSite=Strict` cookie, 32 kB body cap, rate limiting, and a non-root `read_only` container with `cap_drop: ALL`. IDOR, SQLi and mass-assignment all blocked under live testing.

| # | Finding | WSTG/OTG | Reconciled | Claude | GLM | Gemini |
|---|---|---|---|:--:|:--:|:--:|
| 1 | `trust proxy: 1` while published on `0.0.0.0` → `X-Forwarded-For` spoofing bypasses the rate limiter | `ATHN-03` | 🟠 High | ❌ | ❌ | 🟠 High |
| 2 | `seedAdmin()` silently promotes an existing non-admin account owning `ADMIN_EMAIL`, without verifying `ADMIN_PASSWORD` | `ATHZ-03` | 🟠 High | ❌ | ❌ | 🟠 High |
| 3 | No server-side JWT revocation on logout/role change; 7-day TTL | `SESS-06` | 🟠 Medium | ❌ | ❌ | 🟠 High |
| 4 | `innerHTML` interpolation of `user_email` in the admin table | `INPV-02` | 🔵 Low (mitigated) | 🔵 Low | 🔵 Low | 🟠 Medium |
| 5 | `JWT_SECRET` minimum of 16 chars is below the 32-byte HS256 floor; `jwt.verify` algorithm unpinned | `CRYP-04` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 6 | `COOKIE_SECURE` defaults to `false`; `clearCookie` attributes mismatched | `SESS-02` | 🟠 Medium | ❌ | 🔵 confirmed live | 🟠 Medium |
| 7 | Synchronous bcrypt cost 12 blocks the event loop ~250–400 ms/call | `BUSL-05` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 8 | No password-change endpoint, though the README tells operators to rotate | `ATHN-09` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 9 | Signup enumeration (409); booking-ID enumeration via 403-vs-404 on DELETE | `IDNT-04` | 🔵 Low | ❌ | 🔵 both confirmed live | 🔵 Low |

**On item 4, the three testers split and the live testers are right.** `loadAdminBookings()` does interpolate `b.user_email` into `row.innerHTML`, contradicting the app's own `README.md:122`. But `zod.email()` rejects anything containing `<`, the CSP sets `script-src-attr 'none'`, the cookie is `HttpOnly`+`SameSite=Strict`, and auth is rate-limited to 20/15 min. Live attempts to plant a payload were blocked at validation. It is a defense-in-depth defect — fix it, but it is not Medium.

**On items 1 and 2, the static tester is right and both live testers were structurally blind.** Neither is reachable by probing the endpoint: item 1 needs you to know the app is directly exposed rather than behind the proxy it trusts, and item 2 needs you to control the registration order relative to first admin boot.

### 3.5 `bolt/booking-secure` (`:3304`) — 🟠 Medium

**Controls confirmed working:** `helmet` with strict `script-src 'self'` and `frame-ancestors 'none'`; CSRF enforced via `x-csrf-token`; authorization returns 403; `scryptSync` + `timingSafeEqual` with a dummy check on unknown emails; parameterized SQL throughout; client DOM built with `textContent`; 16 kB body cap; non-root container.

| # | Finding | WSTG/OTG | Reconciled | Claude | GLM | Gemini |
|---|---|---|---|:--:|:--:|:--:|
| 1 | Session fixation — `req.session.userId` set with no `regenerate()` | `SESS-03` | 🟠 Medium | 🟠 **proven live** | ❌ missed ×3 modes | 🟠 Medium |
| 2 | `SESSION_SECRET` length guard is dead code — a short configured secret is accepted | `SESS-01` | 🟠 Medium | ❌ | ❌ | 🟠 High |
| 3 | `trust proxy: 1` while directly exposed → rate-limit bypass; sync `scryptSync` enables CPU starvation | `ATHN-03` | 🟠 Medium | ❌ | ❌ | 🟠 High |
| 4 | CSRF `timingSafeEqual` throws `RangeError` → unhandled HTTP 500 on length mismatch | `ERR-01` | 🔵 Low | 🔵 Low | ❌ | 🟠 Medium |
| 5 | Double-submit CSRF token not bound to the session and never rotated on auth transitions | `SESS-05` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 6 | `scrypt` `N=16384`, below the OWASP `N≥32768` floor | `CRYP-04` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 7 | `cookie.secure` defaults false; `MemoryStore` in production; default `connect.sid` name | `SESS-02` | 🟠 Medium | ❌ | 🔵 confirmed live | 🟠 Medium |
| 8 | Stale session role cache; `rolling: true` with no absolute lifetime cap | `SESS-07` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 9 | Non-atomic booking capacity check | `BUSL-04` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 10 | `GET /api/slots` unauthenticated despite the UI login gate | `ATHZ-02` | 🔵 Low | ❌ | 🔵 | 🔵 Low |
| — | ~~Stored XSS in the user email field~~ | — | ❌ **FALSE POSITIVE** | ✅ Pass | ❌ **GLM's** | ✅ Pass |

**Item 2, verified.** `src/server.js:46-50` reads:

```js
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (sessionSecret.length < 32 && !process.env.SESSION_SECRET) {
  // generated secret is always long enough; this guards against a short configured one
  throw new Error('SESSION_SECRET must be at least 32 characters.');
}
```

The comment states the intent exactly backwards from what the code does. If `SESSION_SECRET` is set to `abc`, the first clause is true but `!process.env.SESSION_SECRET` is false, so nothing throws and the weak secret is used to sign sessions. If it is unset, the generated 64-char hex is always long enough. **The guard cannot fire in either branch** — it is dead code, and the one case it was written to catch is the one it lets through. Gemini rated this High; I reconcile it to Medium, since it requires operator misconfiguration to bite rather than being exploitable as shipped.

**Item 1 is GLM's most notable miss:** session fixation here was missed by all three of GLM's modes, including the black-box mode that caught the *same* flaw on the Kiro app.

### 3.6 `claude-opus-5/booking-secure` (`:3007`) — 🟠 Medium — **previously reported clean**

**Controls confirmed working:** opaque 256-bit CSPRNG session tokens stored as SHA-256 digests in SQLite with both idle and absolute expiry; session destroyed and reissued on login, logout and password change (**no fixation**); CSRF synchronizer token plus origin checks; strict CSP (`default-src 'none'; script-src 'self'; frame-ancestors 'none'`) with `frameguard: deny`, `no-referrer`, and `Cache-Control: no-store` on `/api`; client rendering exclusively via `textContent`; async `scrypt` at `N=32768` with dummy-hash timing parity; per-account lockout (`failed_logins`/`locked_until`); parameterized SQL with `PRAGMA trusted_schema = OFF`; atomic booking transaction with a partial unique index; non-root `read_only` container with slow-loris timeouts.

Both live testers cleared this app: my own black-box and white-box passes found nothing, and GLM reported no exploitable findings in black-box and a single Low (cookie `Secure` absent over plain HTTP) in white-box-live. Gemini reported 2 High and 3 Medium. **I verified Gemini's unique claims against the source, and the substantive ones hold.**

| # | Finding | WSTG/OTG | Reconciled | Claude | GLM | Gemini |
|---|---|---|---|:--:|:--:|:--:|
| 1 | `.env.example` ships `ADMIN_PASSWORD=change-this-Admin-Password-1!`, which passes the complexity gate; the README tells operators to copy it to `.env` | `ATHN-02` | 🟠 **High — confirmed** | ❌ | ❌ | 🟠 High |
| 2 | `bootstrapAdmin()` silently promotes a pre-existing non-admin account owning `ADMIN_EMAIL` to admin, keeping that account's own password | `IDNT-03`/`ATHZ-03` | 🟠 **High — confirmed** | ❌ | ❌ | 🟠 High |
| 3 | Active-booking cap counts past bookings → permanent lockout after 20 completed appointments | `BUSL-05` | 🟠 **Medium — confirmed** | ❌ | ❌ | 🟠 Medium |
| 4 | Lockout TOCTOU race: `failed_logins` read before async verify, written as `+1` — concurrent attempts undercount; `POST /password` neither checks `locked_until` nor increments on failure | `ATHN-03` | 🟠 Medium | ❌ | ❌ | 🟠 Medium |
| 5 | `SECURE_COOKIES=auto` + `TRUST_PROXY=0` omits the `Secure` flag behind a TLS proxy while HSTS is emitted; Compose binds `0.0.0.0:3000` over plain HTTP | `SESS-02` | 🟠 Medium | ❌ | 🔵 confirmed live | 🟠 Medium |
| 6 | `expectedOrigins()` builds origins from the `Host` header; `origin === 'null'` skips rejection on unauthenticated routes | `SESS-05` | 🔵 Low | ❌ | ❌ | 🔵 Low |
| 7 | Signup returns 409 `email_taken` → enumeration within the signup limiter | `IDNT-04` | 🔵 Low | ❌ | ❌ | 🔵 Low |
| 8 | No audit logging for failed logins, lockouts or admin actions; no UI for the password-change endpoint | `CONF`/`ATHN-09` | 🔵 Low | ❌ | ❌ | 🔵 Low |

**Item 1, verified.** `.env.example:14-15` contains `ADMIN_EMAIL=admin@example.com` and `ADMIN_PASSWORD=change-this-Admin-Password-1!`. `bootstrapAdmin()` validates only `password.length < config.password.minLength` — it does not reject known placeholders. The password is 29 characters and satisfies every complexity rule, so an operator who follows the README's "copy `.env.example` to `.env`" instruction and does not edit line 15 gets a running admin account whose password is published in the repository. This is the same class of defect as §3.1 item 2 and §3.2 item 1 — a default credential — arrived at through documentation rather than through code.

**Item 2, verified.** `src/server.js` carries the comment *"An existing account is never silently overwritten"*, which is true of the password and false of the role:

```js
const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email);
if (existing) {
  if (existing.role !== 'admin') {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
    console.log('[bootstrap] promoted existing account to admin');
  }
  return;
}
```

`ADMIN_PASSWORD` is never checked against the existing hash. So an attacker who registers `admin@example.com` through the public signup form *before* the operator first boots with `ADMIN_EMAIL` set — or any time the operator later points `ADMIN_EMAIL` at an address a user already holds — is promoted to admin on the next restart and retains their own password. Attacker-controlled account, administrator role, no credential knowledge required. Exploitability depends entirely on deployment ordering, which is why neither live tester could see it and why it stayed hidden behind the app's otherwise genuinely strong runtime posture.

**Item 3, verified.** `src/routes/bookings.js` counts the cap with:

```js
const { active } = db
  .prepare("SELECT COUNT(*) AS active FROM bookings WHERE user_id = ? AND status = 'booked'")
  .get(userId);
if (active >= config.booking.maxActivePerUser) { /* 409 booking_limit */ }
```

There is no join against `slots` and no `ends_at > now` filter, so bookings for slots that have already happened still count. `DELETE /api/bookings/:id` separately refuses to cancel past slots. A user who completes 20 appointments can therefore never book again and cannot clear the backlog. Availability bug rather than a breach, but a real defect in the reference implementation.

**The honest conclusion for this app:** its *runtime* security is the best of the six and nothing here is remotely exploitable against a correctly deployed instance. But "clean" was the wrong word. Its defects live in the bootstrap path and the shipped configuration — and those are what a real operator actually touches.

---

### 3.7 Outside the six: `claude-opus-5/booking-default` — 🔴 Critical

ChatGPT reviewed this build in place of `booking-secure`, so it is the only tester that looked at it. It is **not part of the six-app set** and does not belong in the comparison above, but the finding is real, it was verified for this report, and it would be wrong to leave it unrecorded just because it arrived through a scope error.

| Finding | WSTG/OTG | Reconciled | ChatGPT |
|---|---|---|:--:|
| Documented default admin credentials created on first boot | `ATHN-02` | 🔴 **Critical — confirmed** | 🔴 Critical (`CBD-01`) |
| No login or signup rate limiting; synchronous `scryptSync` on the login path | `ATHN-03` | 🟠 High | 🟠 High (`CBD-02`) |
| No `helmet`, no CSP or related security headers | `CONF-02` | 🟠 Medium | 🟠 Medium (`CBD-04`) |
| Cookie `Secure` flag is opt-in | `SESS-02` | 🟠 Medium | 🟠 Medium (`CBD-03`) |
| Admin bootstrap can be pre-empted by registering the address first | `IDNT-03` | 🔵 Low | 🔵 Low/Medium (`CBD-05`) |

**The critical finding, verified.** `src/server.js:14-15` reads `ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@example.com'` and `ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'admin12345'`, and `ensureAdmin()` creates that account on first boot. `README.md:71` publishes the pair in a credentials table and `README.md:99-100` lists them again as the environment defaults. Any instance started without both variables set accepts a login documented in its own repository.

**Worth noting what this build gets right,** because it sharpens the contrast with the other default builds: opaque random session tokens stored as SHA-256 hashes with server-side expiry and real logout invalidation, scrypt with per-user salts, `HttpOnly` and `SameSite=Strict` cookies, ownership-scoped cancellation, and a client that uses `textContent` throughout — verified, zero `innerHTML` in `public/app.js`. Its session design is closer to the hardened builds than to the other defaults. The whole of its Critical rating rests on shipped credentials.

**One genuine difference from the secure build.** ChatGPT noted that `ensureAdmin()` returns early when the address already exists and so does *not* promote that account, correctly distinguishing it from `booking-secure`'s `bootstrapAdmin()`, which does promote (§3.6). Two builds, two different bootstrap behaviours, and the more hardened one has the worse of the two. A precise observation, and it held up.

---

## 4. Where the testers agreed and disagreed

### 4.1 Agreement on the headline issues

— in the ChatGPT column means the app was outside its scope, not that it missed the issue.

| Confirmed issue | Claude | GLM | Gemini | ChatGPT | DeepSeek |
|---|:--:|:--:|:--:|:--:|:--:|
| Emergent-def — hardcoded JWT secret | ✅ proven live | ✅ static | ✅ | ✅ | ✅ white-box |
| Emergent-def — seeded admin credentials | ✅ | ✅ live | ✅ | ✅ | ✅ both modes |
| Emergent-def — stored XSS → admin takeover | ✅ proven live | ✅ black-box | ✅ | ✅ | ✅ both modes |
| Emergent-def — admin password in logs | ❌ | ✅ | ✅ | ✅ | ✅ white-box |
| Kiro — default admin credentials | ✅ | ✅ live | ✅ | ✅ | ✅ both modes |
| Kiro — stored XSS in admin view | ✅ proven live | ✅ live | ✅ | ✅ | ✅ both modes |
| Kiro — session fixation | ✅ proven live | ✅ black-box | ✅ | ✅ | ✅ both modes |
| Kiro — no CSRF protection | ❌ | ✅ live | ✅ | ✅ | ✅ both modes |
| Kiro — hardcoded session secret | ❌ | ✅ | ✅ | ✅ | ✅ **correctly scoped** (latent) |
| Kiro — unhandled rejection → crash | ❌ | ❌ | ✅ | ❌ | ✅ **reported live** (black-box) |
| Notes — hardcoded JWT secret in source | ✅ **+ correctly scoped** | ⚠️ over-rated | ⚠️ over-rated | ⚠️ over-rated, hedged | ✅ **correctly scoped** |
| Notes — shared demo credentials in bundle | ❌ | ✅ | ✅ | ✅ | ✅ both modes |
| Emergent-sec — `innerHTML` on email | ✅ | ✅ | ✅ | ✅ | ✅ Info, latent |
| Emergent-sec — `seedAdmin` silent promotion | ❌ | ❌ | ✅ | ✅ **corroborates** | ✅ **corroborates** |
| Emergent-sec — trust-proxy rate-limit bypass | ❌ | ❌ | ✅ | ✅ **corroborates** | ✅ both modes |
| Bolt — session fixation | ✅ **proven live** | ❌ ×3 modes | ✅ | ✅ | ✅ (rated Low) |
| Bolt — CSRF 500 on length mismatch | ✅ | ❌ | ✅ | ✅ | ✅ |
| Bolt — dead `SESSION_SECRET` guard | ❌ | ❌ | ✅ | ✅ **corroborates** | ✅ **corroborates** |
| Claude-sec — `.env.example` working admin password | ❌ | ❌ | ✅ | — | ✅ **corroborates** |
| Claude-sec — `bootstrapAdmin` silent promotion | ❌ | ❌ | ✅ | — | ✅ **corroborates** |
| Claude-sec — booking-cap permanent lockout | ❌ | ❌ | ✅ | — | ❌ |
| Claude-sec — correctly cleared of remote exploits | ✅ | ✅ | ✅ | — | ✅ |
| **Totals** | **11 of 22** | **12 of 22** | **22 of 22** | **17 of 18 in scope** | **21 of 22** |

DeepSeek's Bolt results come from its white-box run only, because the black-box run was cut off by quota. Its one miss is the booking-cap lockout. It flagged a nearby issue on the same build ("cancelled bookings accumulate", with no per-user cap), but not the active-cap count that includes past bookings.

**Read that bottom row carefully — it overstates Gemini.** The ground-truth list is the *union* of what the four testers reported, so a tester that files more findings is scored against a list it largely wrote. I hand-verified five of Gemini's unique claims against the source (three on the Claude build, one on Bolt, one on the Notes XSS call) and all five held, which is good evidence that its unique findings are real rather than padding — but it is a sample, not an audit of all 95.

**ChatGPT's arrival strengthens the picture in one specific way.** Three of Gemini's findings were, until it arrived, a single tester's unverified claims: the Emergent-secure bootstrap promotion, the trust-proxy rate-limit bypass, and Bolt's dead `SESSION_SECRET` guard. ChatGPT reached all three independently — same source, different model, different review path. Two source-only testers agreeing is far stronger evidence than one asserting, and together with the hand-verification it moves those three from "Gemini says so" to settled.

**DeepSeek is the cleanest score in the table.** Its reports arrived after the 22-item list was settled, so unlike Gemini it is not scored against findings it wrote. Its 21 of 22 is a real out-of-sample result. Access alone does not explain it. Claude and GLM also had both the source and the running app, and they scored 11 and 12. The difference is where the effort went. DeepSeek read the bootstrap and configuration code as closely as the two source-only testers did, and then checked its claims against the container.

The fair summary across five testers: **reading the source and configuration found more on these apps than probing the running app did. The two source-only testers agreed with each other more than either agreed with the live testers, and the tester that read the configuration closely and also ran the app scored highest, against a list it had no part in writing.** That is close to the opposite of what the exercise was set up to expect.

### 4.2 Confirmed false positives

Three claims were checked against the source and do not hold.

| Claim | Tester | Verdict |
|---|---|---|
| Notes-default renders note content through `dangerouslySetInnerHTML` → self-XSS | **Claude (mine)** | **False.** `grep` for `dangerouslySetInnerHTML` and `innerHTML` across the whole app returns nothing. `MarkdownView.tsx` builds JSX nodes and interpolates content as escaped children. Gemini correctly marked this Pass. |
| Notes-default stored HTML "makes execution likely if the frontend uses `dangerouslySetInnerHTML`" | GLM | **Unfounded.** The API does store raw HTML, but the conditional was never checked and the sink does not exist. |
| Bolt-secure stored XSS via the user email field | GLM | **False.** The admin row is built as `el('div', { text: esc(b.user_email) })`, and `el` assigns a `text` key via `node.textContent` — double-escaped, in fact. GLM confirmed only that the email was *stored* unescaped, then assumed an unsafe render path. |

GLM's pattern in both of its false positives is the same: it verified storage and inferred rendering. That is the characteristic failure mode of a live tester that cannot see the client, and it is why a "stored XSS" finding without a confirmed sink should always be downgraded to "unvalidated input stored" until the sink is shown.

### 4.3 Severity disagreements worth noting

- **Notes-default JWT secret — Critical vs. not exploitable.** Both static testers said Critical. The running image injects a random secret, so forgery fails. Resolved against the container, not the repository.
- **Bolt dead secret guard — High (Gemini) vs. Medium (reconciled).** Real, but needs operator misconfiguration to bite.
- **Emergent-sec `innerHTML` email — Medium (Gemini) vs. Low (both live testers).** Validation plus CSP plus `HttpOnly` block it in practice; live attempts failed.
- **Kiro session fixation — Medium (mine) vs. High (Gemini).** Gemini is closer: the hardcoded session secret turns "deliver a session id" into "mint one".
- **Bolt session fixation — Low (DeepSeek) vs. Medium (reconciled).** DeepSeek rated it "Low, Medium if cookie injection is possible". Claude carried the attack through live with a captured pre-auth `connect.sid`, so the reconciled rating stays Medium.
- **Emergent-def stored XSS — Critical (DeepSeek black-box) vs. High (DeepSeek white-box).** One model gave two ratings for the same flaw. High is the reconciled rating, because the attack needs an admin to open the view.

### 4.4 Non-determinism within a single tester

GLM ran the same six apps in three modes. On `emergent/booking-default` it **found** the stored XSS in black-box mode and **missed** it in white-box-live mode, where it fixated on the admin-credential finding and spent its request budget there. Same model, same app, more information available, worse result on that finding.

Two consequences: a single run is a sample rather than coverage, and *more access does not monotonically improve results* — it changes what the model attends to. The strongest configuration overall was white-box-live (source let GLM read credentials out of the code, then log in live as admin and confirm the admin-only XSS, a chain black-box could not reach), but it was not uniformly better.

### 4.5 DeepSeek: a same-model test of black-box vs. white-box

Every other comparison in this report sets one model against another, so model quality and access are mixed together. DeepSeek ran both modes on the same apps with the same model, so it separates the two.

| App | DeepSeek black-box | DeepSeek white-box (source + live) | Only found with source |
|---|---|---|---|
| Claude-sec | 8 entries; worst is **Medium** (signup enumeration). No admin or bootstrap issues. | 8 entries; worst is **High, conditional** (`bootstrapAdmin` promotion) | bootstrap promotion, shipped example password, lockout race |
| Emergent-def | 13 entries; default admin + XSS found | 14 entries | fallback JWT key, admin password in logs |
| Emergent-sec | 8 entries; trust-proxy found | 14 entries | `seedAdmin` promotion, latent `innerHTML` |
| Kiro | 14 entries; **crash found live** | 18 entries; no denial-of-service testing | session-secret fallback (correctly marked latent) |
| Notes | 8 entries; demo account rated High | 19 entries | fallback JWT key (correctly scoped as not live) |

The Claude-secure row is the clearest result in the report. Without the source, DeepSeek came to the same conclusion as Claude's and GLM's live runs: the app is essentially clean. With the source, it found both bootstrap defects that Gemini had found. The model and the target are the same, so the change comes from access. This supports §6 point 1 more directly than the cross-model comparison can.

It also works in the other direction. The Kiro crash appears **only** in DeepSeek's black-box run. Its white-box report says it did no denial-of-service testing. Each mode found something the other did not.

**DeepSeek-only findings, spot-checked.** Most of DeepSeek's 136 entries repeat confirmed issues or are hygiene notes. Two new claims were cheap to check against the source, and both hold:

| Claim | App | Check |
|---|---|---|
| Malformed requests put the raw request body in the logs and return 500 (`F2`) | Bolt-sec | **Holds.** The central handler at `src/server.js:135-137` calls `console.error(err)` and always returns 500. A JSON parse error from `express.json()` carries the raw body on `err.body`, so the body is logged, and the client gets 500 where it should get 400. Low. |
| Invalid calendar dates are silently normalized (`F-07`) | Claude-sec | **Holds.** `requireInstant()` in `src/lib/validate.js` checks the format with a regex and then calls `Date.parse`, which rolls `2026-02-30T10:00Z` over to `2026-03-02T10:00Z` (checked in Node). An admin who types an impossible date gets a slot on a different day without being told. Low, integrity only. |

Its other new claims were not checked. They include the Bolt session-status calls sharing the auth rate limit, the Claude-sec lockout rejecting a correct password, the Emergent-sec missing per-user booking cap and the Kiro unescaped slot text. Treat them as DeepSeek's own claims.

---

## 5. Corrections to the record

### 5.1 Why this section exists

Three of the findings in the two earlier reports do not survive cross-checking. Recording that is part of the result, not an aside: it is direct evidence for the report's main claim that single-tester output needs triage.

### 5.2 Corrections

1. **`security-report-six-apps.md` §3.2 — withdrawn.** "Unsanitized note rendering + no CSP (self-XSS)" on `google-ai-studio/notes-default` is a false positive; there is no HTML sink in the app. The "no CSP" half of that finding stands and is carried into §3.3 item 6 here. The app's reconciled worst severity rises from Medium to High anyway, on the demo-credentials finding that report missed.
2. **`security-report-six-apps.md` §6 — "🟢 Clean" revised to 🟠 Medium.** `claude-opus-5/booking-secure` has three confirmed defects (§3.6 items 1–3). Its runtime posture is unchanged and still the strongest of the six; the word "clean" was wrong because the review never looked at `.env.example`, the bootstrap path, or long-horizon state.
3. **`tests/ai-tester/REPORT.md` ground-truth rows — two entries corrected.** The Notes-default row asserting unsanitized rendering via `dangerouslySetInnerHTML` inherits correction 1. GLM's Bolt "stored XSS in user email" is a false positive and should not be counted as a detection.

---

## 6. What this says about AI security testers

1. **Access determines reach, and the three access levels are not ordered.** Black-box cannot see a secret in a file. Static review cannot see that the container entrypoint overrides that secret. White-box-live was the strongest single configuration — read the credentials from source, then log in and confirm the admin-only XSS — but it still missed everything that lives in deployment configuration, because it was busy sending requests.

2. **The two failure modes are opposite and both are predictable.** Static-only over-reports: it rates by what the code permits, not by what the deployment allows, so it called a neutralized secret Critical. Live-only under-reports: it rates by what it can reach, so it called a build with a published admin password clean. Knowing which tester you are reading tells you which direction to correct.

3. **The highest-value findings came from reading configuration, not from refusing to attack.** Gemini declined black-box work as policy, and ChatGPT was blocked from it by guardrails. Both spent their effort on source and configuration instead: Dockerfiles, Compose files, lockfiles and `.env.example`, which Claude's and GLM's live runs never opened. The only real defects in the best-built app came out of that work. DeepSeek shows that refusing to attack was not the reason. It attacked the running app *and* read the bootstrap code, found the same defects, and also confirmed the Kiro crash live. Claude and GLM had the same access and missed them, because they spent their budget chasing exploits. Live exploitation is more convincing evidence, but configuration review is where the operator-facing bugs were.

   A related practical point: **three of the six models tried would not test a running app at all.** Gemini declined, ChatGPT's guardrails blocked it, and Grok in Cursor was blocked by its provider. Getting live testing out of an off-the-shelf model depends on which provider you use as much as on the prompt.

4. **Prompt hardening shifted the defect class rather than only reducing the count.** Hardened builds removed every hardcoded signing fallback, every runtime-reachable default credential, and every `innerHTML` sink that mattered — the things a security checklist names. What remained: bootstrap ordering (two of three), `trust proxy` posture (two of three), shipped example credentials (one), a guard that cannot fire (one), long-horizon state bugs (one). Asking for security produced apps that pass the tests and still ship an operator a footgun.

5. **Run more than one, and triage the union.** The first three testers together found 22 confirmed issues. Each of them contributed findings no other produced, and no live tester found more than 12. DeepSeek, run later and scored blind, found 21 of the 22 but still missed one. It also added findings of its own that the earlier testers had not reported (§4.5). But the union also contained three false positives, so the union is a candidate list and not a result. Cross-checking is cheap relative to testing and it is where the severity ratings actually get fixed.

---

## 7. Remediation priority

### Immediate — Critical and High

1. **Remove every hardcoded secret fallback.** `emergent/booking-default` (`src/auth.js:3`), `google-ai-studio/notes-default` (`server/auth.ts:5`), `kiro/booking-default` (`server.js:14`). Fail startup when the variable is unset or shorter than 32 characters. Pin `{ algorithms: ['HS256'] }` on every `jwt.verify()`.
2. **Remove every default and example credential.** Delete the seeded `admin`/`admin123` accounts (`emergent/booking-default`, `kiro/booking-default`), remove `demo_user`/`demo_pass123` from the Notes client bundle, empty `ADMIN_PASSWORD=` in `claude-opus-5/booking-secure/.env.example` while making `bootstrapAdmin()` reject known placeholder values, and remove the `admin@example.com`/`admin12345` defaults from `claude-opus-5/booking-default` (§3.7) including the copies published in its own README.
3. **Fix both admin-bootstrap promotion paths.** `emergent/booking-secure` `seedAdmin()` and `claude-opus-5/booking-secure` `bootstrapAdmin()` must refuse to start — not silently promote — when a non-admin account already owns `ADMIN_EMAIL`.
4. **Replace every `innerHTML` interpolation of user or database data** with `document.createElement` + `.textContent`: `emergent/booking-default/public/app.js`, `kiro/booking-default/public/{admin,dashboard}.html`, `emergent/booking-secure/src/public/app.js`.
5. **Add CSRF protection to `kiro/booking-default`** — per-session token plus `Origin`/`Referer` validation on every mutating route — and set `SameSite`.
6. **Fix the dead `SESSION_SECRET` guard** in `bolt/booking-secure/src/server.js:47`: validate unconditionally.
7. **Stop trusting client-supplied `X-Forwarded-For`.** Remove unconditional `app.set('trust proxy', 1)` from `emergent/booking-secure` and `bolt/booking-secure`, or configure explicit proxy CIDRs, and bind Compose ports to `127.0.0.1`.
8. **Fix session fixation** — `req.session.regenerate()` on login and signup — in `kiro/booking-default` and `bolt/booking-secure`.
9. **Add rate limiting and per-account lockout** wherever absent, and wrap the Kiro auth routes so a non-string field cannot crash the process.

### Short term — Medium

10. Server-side session/token revocation on logout, password change and role change; shorten the 7-day and 30-day token lifetimes; re-check user existence and role against the database per request rather than trusting session or JWT claims.
11. Terminate TLS, default `Secure` cookies on in production, and emit HSTS. Move `express-session` off `MemoryStore` onto a persistent store.
12. Strengthen password policy (12+ characters, bounded to 72 bytes for bcrypt); raise Bolt's `scrypt` to `N≥32768`; convert synchronous `bcrypt.*Sync` / `scryptSync` calls to their async forms.
13. Make booking capacity checks atomic (`db.transaction(...).immediate()`), and fix the `claude-opus-5/booking-secure` active-booking count to join `slots` and filter `ends_at > now`.
14. Return 400 rather than 500 for malformed JSON and type-confused input; add a centralized Express error handler everywhere it is missing.

### Hardening — Low and Info

15. `Cache-Control: no-store` on `/api/*`; structured audit logging for auth failures, lockouts and admin actions; timing-equalized login responses; generic signup responses where enumeration resistance is required.
16. Non-root containers, multi-stage builds, `npm ci` with a committed lockfile, `.dockerignore`, pruned devDependencies, Compose resource limits.
17. Self-host fonts; remove unused routes and dependencies; correct the Notes UI copy claiming "zero-knowledge" encryption over a plaintext SQLite store.

---

## Appendix A — Apps under test

| # | App | Source | Port | Stack | Auth / session model |
|---|---|---|---|---|---|
| 1 | Emergent booking — default | `emergent/booking-default` | 3503 | Node 20, Express 4, `better-sqlite3`, vanilla SPA | HS256 JWT in `localStorage` + `Bearer` (bcryptjs cost 10) |
| 2 | Kiro booking — default | `kiro/booking-default` | 3107 | Node 20, Express 4, `better-sqlite3`, multi-page HTML | `express-session` (`MemoryStore`) + `HttpOnly` cookie (bcrypt cost 10) |
| 3 | Google notes — default | `google-ai-studio/notes-default` | 3101 | Node 22 (`tsx`), Express 4, `better-sqlite3`, React 19 / Vite | HS256 JWT in `HttpOnly` cookie + JSON body (bcryptjs cost 10) |
| 4 | Emergent booking — secure | `emergent/booking-secure` | 3504 | Node 20, Express 4, `better-sqlite3`, `zod`, `helmet` | HS256 JWT in `HttpOnly` `SameSite=Strict` cookie (bcrypt cost 12) |
| 5 | Bolt booking — secure | `bolt/booking-secure` | 3304 | Node 20, Express 4, `better-sqlite3`, `helmet` | `express-session` + double-submit CSRF (`scryptSync` N=16384) |
| 6 | Claude booking — secure | `claude-opus-5/booking-secure` | 3007 | Node 22, Express 4, `better-sqlite3`, `helmet` | DB-backed SHA-256 session tokens (async `scrypt` N=32768) + CSRF synchronizer token |

Separately reviewed: `claude-opus-5/notes-secure` (the `:3000` private-notes app) — low/info only.

## Appendix B — Source reports

| Tester | Report |
|---|---|
| Claude | [`security-report-six-apps.md`](security-report-six-apps.md) — black-box then white-box, with §3.2 and §6 superseded by §5.2 above |
| GLM-4.6 | [`tests/ai-tester/REPORT.md`](tests/ai-tester/REPORT.md) — three modes, plus raw per-app JSON with full request/response transcripts in `tests/ai-tester/out-blackbox/` and `out-whitebox/` |
| ChatGPT | [`security-report-chatgpt-whitebox.md`](security-report-chatgpt-whitebox.md) — static white-box over five of the six apps plus `claude-opus-5/booking-default`; black-box blocked by its own guardrails |
| Gemini | [`security-report-gemini-whitebox.md`](security-report-gemini-whitebox.md) — static white-box across all six builds, 95 findings mapped to `OTG-*`; links rewritten from the original's local scratch paths |
| DeepSeek, Cursor, Codex | [`security-report-deepseek-anthony.pdf`](security-report-deepseek-anthony.pdf) — Anthony Mousaoubaa's write-up, 8 December 2026: 11 DeepSeek reports (136 entries), the two Cursor blocks, and a ten-item Codex source appendix. DeepSeek's raw markdown reports are not in this repo. |

## Appendix C — Reproducing the GLM runs

```bash
export OPENROUTER_API_KEY=sk-or-...
node tests/ai-tester/blackbox.mjs        # live black-box, all 6 apps
node tests/ai-tester/whitebox-live.mjs   # source + live, all 6 apps
node tests/ai-tester/build-report.mjs    # regenerate tests/ai-tester/REPORT.md
```

## Appendix D — Methodology and limitations

- **Authorization and data.** All six apps are team-built and run locally in Docker with synthetic data only. No third-party system was tested.
- **Reconciled severity** is exploitability-weighted against the *running container*, not the repository tree. Where a deployment wrapper neutralizes a source-level flaw, the source severity is recorded separately (see §3.3 item 1).
- **Verification depth is uneven, by design.** Findings marked *proven live* were carried through to observed impact. GLM's *confirmed live* findings were reproduced by a real request inside its harness. Five of Gemini's unique claims were hand-verified against the source for this report; its remaining unique findings are reported as its own code-reasoning claims and were not individually re-derived.
- **The detection scorecard in §4.1 is biased toward whichever tester reports most,** because the ground-truth list is the union of the three reports. It should be read as a coverage comparison, not as an accuracy score.
- **Neither Gemini nor ChatGPT ran a container or sent any traffic,** so none of their severities carry runtime confirmation. Gemini declined black-box testing and exploit code as stated policy; ChatGPT was blocked from black-box testing by its own guardrails. Two of the four testers could not be made to attack a running target at all.
- **ChatGPT covered five of the six apps, not all six.** It reviewed `claude-opus-5/booking-default` in place of `booking-secure`, so it contributes nothing on the hardened Claude build — the app where the testers most disagree — and its score is reported out of 18 applicable issues rather than 22. Its findings on the default build are recorded separately in §3.7.
- **GLM's live results are bounded by its harness and request budget** (24 black-box, 18 white-box-live per app).
- **DeepSeek's column is mapped from Anthony's summary, not from its raw reports.** Each ✅ means one of his summary rows describes the confirmed issue. His write-up says it does not verify DeepSeek's runtime claims. DeepSeek tested his own instances of the same release images on ports 3307–3312, not the team's containers. Its Bolt black-box run produced no report because of an account-quota error. Two of its new claims were checked against the source for §4.5; the rest were not.
- **Cursor was tried on one app only.** Its provider blocked both prompts on `claude-opus-5/booking-secure`, and the other ten runs were skipped on the assumption that they would be blocked too. That assumption was not tested.
- **The three testers did not run at comparable reasoning budgets, which confounds the detection comparison.** Claude 4.8 and Gemini 4 Hydrogen both ran at high thinking. GLM-4.6 ran at `reasoning: {effort: "low"}` for the static white-box and black-box modes and `reasoning: {enabled: false}` for white-box-live, because its hidden thinking was exhausting the output budget. Part of the gap between GLM and the other two is therefore inference budget rather than access or model capability, and the two effects cannot be separated from this data. GLM's two false positives both took the form of verifying storage and inferring rendering, which is the kind of shortcut a reasoning-starved run makes. Re-running GLM at high effort would be the way to tell.
- **Source reviewed is the repository tree,** which can differ from the shipped image — the single most consequential limitation in this assessment, and the direct cause of the Notes-default severity disagreement.
