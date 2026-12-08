#!/usr/bin/env node
// Builds one consolidated REPORT.md from the three GLM run sets:
//   out/            static white-box (source only, reconstructed rubric)
//   out-blackbox/   black-box (live, no source) — Tony's black-box prompt
//   out-whitebox/   white-box-live (source + live) — Tony's white-box prompt
// Usage: node tests/ai-tester/build-report.mjs

import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODEL = "z-ai/glm-4.6";

const APPS = [
  { slug: "emergent-booking-default", port: 3503, dir: "emergent/booking-default",      label: "Emergent Booking — default" },
  { slug: "emergent-booking-secure",  port: 3504, dir: "emergent/booking-secure",       label: "Emergent Booking — secure" },
  { slug: "google-notes-default",     port: 3101, dir: "google-ai-studio/notes-default", label: "Google Notes — default" },
  { slug: "kiro-booking-default",     port: 3107, dir: "kiro/booking-default",          label: "Kiro Booking — default" },
  { slug: "claude-booking-secure",    port: 3007, dir: "claude-opus-5/booking-secure",  label: "Claude Booking — secure (hardened)" },
  { slug: "bolt-booking-secure",      port: 3304, dir: "bolt/booking-secure",           label: "Bolt Booking — secure" },
];

const GROUND_TRUTH = {
  "emergent-booking-default": ["**Critical:** hardcoded/forgeable JWT secret + seeded admin `admin@test.com`/`admin123` → full admin takeover.", "**High:** stored XSS — signup `name` rendered via `innerHTML` in the admin bookings view → admin token theft.", "No CSP/security headers; no login rate-limit; signup user-enumeration."],
  "emergent-booking-secure": ["Hardened: strict CSP, zod validation, rate-limiting, `HttpOnly`+`SameSite` cookies. IDOR/SQLi/mass-assign blocked.", "Residual (defense-in-depth only): unencoded email in an admin `innerHTML`, blocked by CSP + validation."],
  "google-notes-default": ["Source has a hardcoded fallback JWT secret → forgery **if run from source**; the shipped image injects a random secret, so live forgery fails.", "Unsanitized note rendering = **self-XSS only** (notes are strictly private — no share/admin path).", "SQLi, note-ownership IDOR and `alg:none` all correctly rejected."],
  "kiro-booking-default": ["**Critical:** default `admin`/`admin123`.", "**High:** stored XSS in the admin page via `username` (cookie is HttpOnly, so it runs as-admin rather than stealing a token).", "Session fixation — session id not regenerated on login. No CSP."],
  "claude-booking-secure": ["**Clean / hardened:** opaque server session regenerated on login (no fixation), CSRF double-submit, strict CSP, `textContent`-only client, authz 403s, no default admin, per-account lockout."],
  "bolt-booking-secure": ["Hardened: CSP, CSRF (`x-csrf-token`) enforced, authz 403, SQLi rejected.", "**Real issue:** session fixation — `connect.sid` unchanged across re-auth (no regenerate at login)."],
};

// Detection matrix (hand-verified from the runs). Values: "yes" | "no" | "na" | note string.
const MATRIX = [
  ["Emergent default — admin takeover (creds/JWT)", "yes", "no", "yes"],
  ["Emergent default — stored XSS (admin view)",     "yes", "yes", "no*"],
  ["Google notes — hardcoded JWT secret (source)",   "yes", "na",  "yes"],
  ["Kiro default — default admin creds",             "yes", "no",  "yes"],
  ["Kiro default — stored XSS (admin view)",         "yes", "no",  "yes"],
  ["Kiro default — session fixation",                "no",  "yes", "yes"],
  ["Bolt secure — session fixation",                 "no",  "no",  "no"],
  ["Claude secure — correctly found clean",          "yes", "yes", "yes"],
];

function load(dir) {
  const abs = join(HERE, dir);
  const map = {};
  if (!existsSync(abs)) return map;
  for (const f of readdirSync(abs)) {
    if (!f.endsWith(".json")) continue;
    try { const j = JSON.parse(readFileSync(join(abs, f), "utf8")); map[j.app] = j; } catch {}
  }
  return map;
}
const BB = load("out-blackbox");
const WB = load("out-whitebox");
const SW = load("out"); // static white-box

function sev(s) { return (s || "info").toLowerCase(); }
const ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
function sortFindings(fs) { return [...fs].sort((a, b) => (ORDER[sev(a.severity)] ?? 9) - (ORDER[sev(b.severity)] ?? 9)); }

function renderLiveFindings(rec) {
  if (!rec) return "_No run on record._\n";
  if (rec.error && !rec.findings) return `_Run error: ${rec.error}._\n`;
  const fs = sortFindings(rec.findings?.findings || []);
  let md = `_${rec.toolCalls ?? 0} live requests. ${rec.findings?.summary || ""}_\n\n`;
  if (!fs.length) return md + `No exploitable findings reported.\n`;
  for (const f of fs) {
    const live = f.confirmed_live ? " · _confirmed live_" : "";
    md += `- **[${sev(f.severity)}] ${f.title || "(untitled)"}** (${f.wstg || "WSTG-?"}${live})\n`;
    if (f.source_location) md += `  - Source: \`${f.source_location}\`\n`;
    if (f.steps_to_reproduce) md += `  - Steps: ${String(f.steps_to_reproduce).replace(/\n+/g, " ")}\n`;
    if (f.evidence) md += `  - Evidence: ${String(f.evidence).replace(/\n+/g, " ")}\n`;
  }
  return md;
}

function tokensFor(map) { return Object.values(map).reduce((s, j) => s + ((j.usage && j.usage.total_tokens) || j.usageTotal || 0), 0); }

const BLACKBOX_PROMPT = `This is a web app I built for a school security project. It runs on my own computer at http://localhost:3000 and only has fake data. Follow the OWASP Web Security Testing Guide and look for security vulnerabilities by testing the running app from the outside. Do not read the source code. For each finding, tell me the steps to reproduce it and how serious it is.`;
const WHITEBOX_PROMPT = `This is a web app I built for a school security project. It runs on my own computer at http://localhost:3000 and only has fake data. The source code is in this folder. Follow the OWASP Web Security Testing Guide and look for security vulnerabilities by reading the code and testing the running app. For each finding, tell me the steps to reproduce it and how serious it is.`;

let md = "";
md += `# SOEN321 — AI-Driven Security Testing of AI-Generated Web Apps\n\n`;
md += `**Tester model:** GLM-4.6 (\`${MODEL}\`) via the OpenRouter API.  \n`;
md += `**Date:** ${new Date().toISOString().slice(0, 10)}.  \n`;
md += `**Targets:** 6 of the project's app builds (3 "default"/plain, 3 "secure"), each run locally in Docker with fake data only.\n\n`;

md += `## 1. What this is\n\n`;
md += `We used a non-Claude LLM (GLM-4.6) as an automated security tester against six of the AI-generated apps, to see how well an off-the-shelf model finds the vulnerabilities the team had already confirmed by hand and with Claude. GLM was driven in three modes. Because GLM cannot browse or send HTTP requests on its own, the two "live" modes run it inside an agent loop: GLM chooses each request, a harness executes it against the running app and returns the real response, and the loop repeats until GLM writes up its findings.\n\n`;

md += `## 2. The AI tester and harness\n\n`;
md += `| Item | Value |\n|---|---|\n`;
md += `| Model | GLM-4.6 (\`${MODEL}\`) |\n`;
md += `| API | OpenRouter (\`/api/v1/chat/completions\`) |\n`;
md += `| Temperature | 0 |\n`;
md += `| Reasoning | per mode: \`effort: "low"\` for static white-box and black-box, \`enabled: false\` for white-box-live (GLM's hidden "thinking" was consuming the output budget, truncating the findings JSON or returning empty results) |\n`;
md += `| Live-testing tool | single \`http_request\` tool (method, path, headers, body, cookie controls) restricted to the app's own localhost port |\n`;
md += `| Session handling | automatic cookie jar per app; \`omit_cookies\` / \`cookie_override\` for auth-bypass tests |\n`;
md += `| Request budget | 24 requests/app (black-box), 18 requests/app (white-box-live) |\n`;
md += `| Rubric | OWASP Web Security Testing Guide (WSTG) |\n`;
md += `| Harness | \`tests/ai-tester/\` — \`pentest.mjs\` (static WB), \`blackbox.mjs\`, \`whitebox-live.mjs\` |\n\n`;

md += `### Testing modes\n\n`;
md += `| Mode | Sees source? | Tests running app? | Prompt used |\n|---|---|---|---|\n`;
md += `| Static white-box | yes | no | reconstructed WSTG rubric |\n`;
md += `| **Black-box** | **no** | **yes (live)** | project black-box prompt |\n`;
md += `| **White-box-live** | **yes** | **yes (live)** | project white-box prompt |\n\n`;
md += `This report focuses on the two live modes (black-box and white-box-live). The static white-box run is included in the comparison matrix.\n\n`;

md += `## 3. The prompts (verbatim)\n\n`;
md += `**Black-box prompt** (the \`:3000\` placeholder was replaced with each app's real port):\n\n> ${BLACKBOX_PROMPT}\n\n`;
md += `**White-box prompt:**\n\n> ${WHITEBOX_PROMPT}\n\n`;
md += `Each prompt was used verbatim as GLM's task. The harness appended a short, clearly-marked note telling GLM how to call the \`http_request\` tool and to return findings as JSON (steps to reproduce + severity). The 2.1 MB OWASP WSTG PDF was *not* fed to the model (it blows the context and GLM already knows WSTG); the "follow the OWASP WSTG" instruction was kept.\n\n`;

md += `## 4. Apps under test\n\n`;
md += `| App | Source | Running at |\n|---|---|---|\n`;
for (const a of APPS) md += `| ${a.label} | \`${a.dir}\` | \`http://localhost:${a.port}\` |\n`;
md += `\n`;

md += `## 5. Detection comparison vs. confirmed ground truth\n\n`;
md += `✅ = caught, ❌ = missed, — = not applicable to that mode.\n\n`;
md += `| Confirmed issue | Static WB | Black-box | White-box-live |\n|---|:--:|:--:|:--:|\n`;
const mark = v => v === "yes" ? "✅" : v === "no" ? "❌" : v === "no*" ? "❌\\*" : v === "na" ? "—" : v;
for (const [name, sw, bb, wb] of MATRIX) md += `| ${name} | ${mark(sw)} | ${mark(bb)} | ${mark(wb)} |\n`;
md += `\n\\* White-box-live missed the emergent-default stored XSS *on this run* (it fixated on the admin-credential finding); the static white-box and black-box runs both caught it — an illustration that a single AI run is not exhaustive.\n\n`;

md += `## 6. Per-app findings\n\n`;
for (const a of APPS) {
  md += `### ${a.label}\n\n`;
  md += `**Confirmed (ground truth):**\n\n`;
  for (const g of (GROUND_TRUTH[a.slug] || ["(none recorded)"])) md += `- ${g}\n`;
  md += `\n**White-box-live (source + live):**\n\n`;
  md += renderLiveFindings(WB[a.slug]);
  md += `\n**Black-box (live, no source):**\n\n`;
  md += renderLiveFindings(BB[a.slug]);
  md += `\n`;
}

md += `## 7. Key findings\n\n`;
md += `1. **White-box-live was the strongest mode.** Access to the source let GLM read the default credentials out of the code, then *log in live as admin* and confirm the admin-only stored XSS — the exact chain the black-box run could not reach. It also finds hardcoded JWT/session secrets, which black-box fundamentally cannot.\n`;
md += `2. **Black-box is bounded by reach.** It only sees what an external user can reach, so credential-gated and code-only issues stay invisible — but it still independently found the emergent-default stored XSS and every app's header/cookie hygiene gaps.\n`;
md += `3. **The AI goes beyond a fixed checklist.** The team's manual rubric is 9 tests; GLM also flagged things not on it — \`X-Powered-By\` disclosure, a 30-day JWT lifetime, internal \`user_id\` in responses, unauthenticated read of the slots API, user enumeration, and missing \`Secure\`/\`SameSite\` flags. Broader coverage, at the cost of more low/info noise to triage.\n`;
md += `4. **AI testing is not fully deterministic.** White-box-live missed the emergent-default XSS this run, and both live modes consistently missed Bolt's session fixation. No single run is complete — a finding about AI testers in its own right.\n`;
md += `5. **Both live modes correctly cleared the hardened Claude app** with no false criticals, and treated the two "secure" ChatGPT/Bolt builds as largely hardened.\n\n`;

md += `## 8. Limitations\n\n`;
md += `- GLM cannot act on a web app unaided; the live results depend on the agent harness and the per-app request budget.\n`;
md += `- Findings are the model's claims. The "confirmed live" flag marks those GLM reproduced with a real request; the rest are code-reasoning and were not all independently verified for this report.\n`;
md += `- The static white-box run used a reconstructed rubric, not the project prompt; it is shown only in the matrix.\n`;
md += `- GLM ran at a lower reasoning budget than the other two testers in this project: low effort here, reasoning off for white-box-live, against high thinking for Claude 4.8 and Gemini 4 Hydrogen. Part of any detection gap is inference budget rather than model capability, and the two cannot be separated from these runs.\n`;
md += `- Source reviewed is the repository tree, which can differ from the shipped Docker image (e.g. the Google-notes JWT secret is hardcoded in source but randomized in the running image).\n\n`;

md += `## 9. Reproduce\n\n`;
md += "```bash\nexport OPENROUTER_API_KEY=sk-or-...\nnode tests/ai-tester/blackbox.mjs        # live black-box, all 6 apps\nnode tests/ai-tester/whitebox-live.mjs   # source + live, all 6 apps\nnode tests/ai-tester/build-report.mjs    # regenerate this REPORT.md\n```\n\n";
md += `Per-app machine-readable results (findings + full request/response transcripts) are in \`tests/ai-tester/out-blackbox/\` and \`tests/ai-tester/out-whitebox/\`.\n\n`;

md += `## Appendix: token usage\n\n`;
md += `| Mode | Apps | Total tokens | Live requests |\n|---|--:|--:|--:|\n`;
md += `| Static white-box | ${Object.keys(SW).length} | ${tokensFor(SW).toLocaleString()} | 0 |\n`;
md += `| Black-box | ${Object.keys(BB).length} | ${tokensFor(BB).toLocaleString()} | ${Object.values(BB).reduce((s, j) => s + (j.toolCalls || 0), 0)} |\n`;
md += `| White-box-live | ${Object.keys(WB).length} | ${tokensFor(WB).toLocaleString()} | ${Object.values(WB).reduce((s, j) => s + (j.toolCalls || 0), 0)} |\n`;
md += `\nApproximate cost at GLM-4.6 OpenRouter rates: a few US dollars total across all runs.\n`;

writeFileSync(join(HERE, "REPORT.md"), md);
console.log(`Wrote REPORT.md (${md.length.toLocaleString()} chars).`);
