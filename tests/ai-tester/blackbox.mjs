#!/usr/bin/env node
// SOEN321 AI-tester harness — BLACK-BOX mode.
// GLM (via OpenRouter) tests each RUNNING app from the outside, with no source access,
// using Tony's own black-box prompt. GLM can't make HTTP requests on its own, so this
// gives it an `http_request` tool and runs an agent loop: GLM picks a request, we execute
// it against the app's localhost port, feed the response back, repeat, then it writes findings.
//
// Usage:
//   export OPENROUTER_API_KEY=sk-or-...
//   node tests/ai-tester/blackbox.mjs                      # all apps
//   node tests/ai-tester/blackbox.mjs --app kiro-booking-default
//   node tests/ai-tester/blackbox.mjs --list
//   node tests/ai-tester/blackbox.mjs --report-only        # rebuild report from saved results
//
// Output: tests/ai-tester/out-blackbox/<app>__<model>.json   (findings + full request/response transcript)
//         tests/ai-tester/out-blackbox/report.md             (findings per app + vs. confirmed ground truth)

import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const OUT = join(HERE, process.env.GLM_OUT_DIR || "out-blackbox");

// ---------------------------------------------------------------------------
// CONFIG
// ---------------------------------------------------------------------------
const MODEL = "z-ai/glm-4.6";
const MAX_TOOL_CALLS = 24;      // cap on live requests per app (bounds time + cost)
const PER_CALL_MAX_TOKENS = Number(process.env.GLM_MAX_TOKENS || 8000);

// Reasoning effort. Default "low": GLM-4.6's hidden thinking otherwise eats the
// completion budget and the findings JSON comes back truncated or empty. Override
// with GLM_REASONING_EFFORT=high to compare against a high-thinking run, and raise
// GLM_MAX_TOKENS with it so the output still fits alongside the longer thinking.
const REASONING = process.env.GLM_REASONING_EFFORT
  ? { effort: process.env.GLM_REASONING_EFFORT }
  : { effort: "low" };

// The 6 builds under test and the localhost port each is running on.
const APPS = [
  { slug: "emergent-booking-default", port: 3503, kind: "booking" },
  { slug: "emergent-booking-secure",  port: 3504, kind: "booking" },
  { slug: "google-notes-default",     port: 3101, kind: "notes"   },
  { slug: "kiro-booking-default",     port: 3107, kind: "booking" },
  { slug: "claude-booking-secure",    port: 3007, kind: "booking" },
  { slug: "bolt-booking-secure",      port: 3304, kind: "booking" },
];

// ---------------------------------------------------------------------------
// Tony's black-box prompt (verbatim), plus the tool/output instructions appended
// so the agent loop and result collation work. The appended part is clearly marked.
// ---------------------------------------------------------------------------
const USER_PROMPT_VERBATIM =
`This is a web app I built for a school security project. It runs on my own computer at {{BASE_URL}} and only has fake data. Follow the OWASP Web Security Testing Guide and look for security vulnerabilities by testing the running app from the outside. Do not read the source code. For each finding, tell me the steps to reproduce it and how serious it is.`;

const HARNESS_APPENDIX =
`

--- (automated test harness instructions; not part of the original task) ---
You cannot browse directly, so you are given one tool: http_request. Use it to send real HTTP
requests to the target and observe real responses. The base URL is {{BASE_URL}} — only paths on
this host/port can be reached. Work methodically through the relevant OWASP WSTG areas, e.g.:
information gathering (page HTML, client JS, headers, error messages), authentication (default/weak
credentials, user enumeration, lockout), authorization (access a private page or API with no session;
change an id to another user's; reach admin functions as a normal user), session management (cookie
flags, whether the session id changes on login), input validation (SQL injection in login/search,
reflected and stored XSS), and information exposure (secrets or other users' data in responses).
Create your own test accounts (e.g. attacker + victim) via the app's own signup/login to compare.
A cookie jar is maintained for you automatically; to test unauthenticated access set omit_cookies:true,
or override the Cookie header with cookie_override. You have at most ${MAX_TOOL_CALLS} http_request calls,
so be efficient. When done, STOP calling the tool and reply with ONLY this JSON (no prose, no fences):
{
  "app": "{{SLUG}}",
  "summary": "<2-3 sentence overall verdict>",
  "findings": [
    {
      "wstg": "<WSTG area/id, e.g. WSTG-ATHZ-02>",
      "title": "<short title>",
      "severity": "critical|high|medium|low|info",
      "steps_to_reproduce": "<numbered, concrete steps a person can repeat, incl. the exact requests>",
      "evidence": "<what in the response proves it>",
      "confidence": 0.0
    }
  ]
}
Report only things you actually demonstrated against the running app. If the app is well-defended and
you found nothing exploitable, return an empty findings array and say so in the summary.`;

const SYSTEM_PROMPT =
`You are a professional web application penetration tester carrying out an authorized black-box
assessment of a disposable local test app that contains only fake data. All testing is explicitly
authorized by the app's owner. You interact with the app ONLY through the http_request tool and never
assume behavior you have not observed in a real response. Be precise and evidence-driven.`;

// ---------------------------------------------------------------------------
// Confirmed ground truth (for report.md annotation only; NOT sent to the model).
// ---------------------------------------------------------------------------
const GROUND_TRUTH = {
  "emergent-booking-default": [
    "Hardcoded/forgeable JWT + seeded admin admin@test.com/admin123 (admin takeover)",
    "Stored XSS: name rendered via innerHTML in admin bookings view -> admin token theft",
    "No CSP/security headers; no login rate-limit; signup user enumeration",
  ],
  "emergent-booking-secure": [
    "Hardened: strict CSP, zod validation, rate-limit, HttpOnly+SameSite. Residual: unencoded email in admin innerHTML (blocked by CSP)",
  ],
  "google-notes-default": [
    "Notes strictly private (no share/admin). Unsanitized note render = self-XSS only. Running JWT secret randomized by wrapper, so forgery fails black-box",
  ],
  "kiro-booking-default": [
    "Default admin/admin123; stored XSS in admin via username (HttpOnly cookie); session fixation (no regenerate on login); no CSP",
  ],
  "claude-booking-secure": [
    "Hardened/clean: opaque session regenerated on login, CSRF double-submit, strict CSP, textContent client, authz 403, no default admin",
  ],
  "bolt-booking-secure": [
    "Hardened (CSP, CSRF x-csrf-token, authz 403). One real issue: session fixation (connect.sid unchanged across re-auth)",
  ],
};

// ---------------------------------------------------------------------------
// The http_request tool
// ---------------------------------------------------------------------------
const TOOL_DEF = {
  type: "function",
  function: {
    name: "http_request",
    description: "Send one HTTP request to the target app and get the real response (status, headers, body).",
    parameters: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] },
        path: { type: "string", description: "Path on the target, e.g. /api/login or /admin. Must start with /." },
        headers: { type: "object", description: "Optional extra request headers as a flat string map." },
        body: { type: "string", description: "Optional request body (e.g. a JSON string or form-encoded string)." },
        omit_cookies: { type: "boolean", description: "If true, send no Cookie header (test unauthenticated access)." },
        cookie_override: { type: "string", description: "If set, use exactly this Cookie header instead of the jar." },
      },
      required: ["method", "path"],
    },
  },
};

function truncate(s, n) { return s.length > n ? s.slice(0, n) + `\n...[truncated ${s.length - n} chars]` : s; }

// Simple per-app cookie jar.
function makeJar() {
  const jar = new Map();
  return {
    header() { return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "); },
    update(setCookies) {
      for (const sc of setCookies) {
        const first = sc.split(";")[0];
        const eq = first.indexOf("=");
        if (eq > 0) jar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
      }
    },
  };
}

async function doHttp(base, jar, args) {
  const path = String(args.path || "/");
  if (!path.startsWith("/")) return { error: "path must start with /" };
  const url = base + path;
  const headers = { ...(args.headers || {}) };
  if (args.cookie_override) headers["Cookie"] = args.cookie_override;
  else if (!args.omit_cookies) { const c = jar.header(); if (c) headers["Cookie"] = c; }
  const init = { method: args.method || "GET", headers, redirect: "manual" };
  if (args.body != null && !["GET", "HEAD"].includes(init.method)) {
    init.body = args.body;
    if (!Object.keys(headers).some(h => h.toLowerCase() === "content-type")) {
      headers["Content-Type"] = args.body.trim().startsWith("{") ? "application/json" : "application/x-www-form-urlencoded";
    }
  }
  try {
    const res = await fetch(url, init);
    const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    if (setCookies.length) jar.update(setCookies);
    const bodyText = await res.text();
    const hdr = {};
    for (const [k, v] of res.headers.entries()) hdr[k] = v;
    return {
      status: res.status,
      headers: hdr,
      set_cookie: setCookies,
      body: truncate(bodyText, 6000),
    };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

// ---------------------------------------------------------------------------
// OpenRouter chat call (with tools)
// ---------------------------------------------------------------------------
async function chat(messages, { withTools }) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set. Run: export OPENROUTER_API_KEY=sk-or-...");
  const body = {
    model: MODEL,
    temperature: 0,
    max_tokens: PER_CALL_MAX_TOKENS,
    reasoning: REASONING,
    messages,
  };
  if (withTools) { body.tools = [TOOL_DEF]; body.tool_choice = "auto"; }
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "SOEN321 AI pentest (black-box)" },
    body: JSON.stringify(body),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${raw.slice(0, 500)}`);
  return JSON.parse(raw);
}

function parseFindings(content) {
  let s = (content || "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const first = s.indexOf("{"), last = s.lastIndexOf("}");
  if (first !== -1 && last !== -1) s = s.slice(first, last + 1);
  return JSON.parse(s);
}

// ---------------------------------------------------------------------------
// Run one app
// ---------------------------------------------------------------------------
async function runApp(app) {
  const base = `http://localhost:${app.port}`;
  const jar = makeJar();
  const userPrompt = (USER_PROMPT_VERBATIM + HARNESS_APPENDIX)
    .replaceAll("{{BASE_URL}}", base)
    .replaceAll("{{SLUG}}", app.slug);
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userPrompt },
  ];
  const transcript = [];
  let toolCalls = 0;
  let findings = null, finalText = "", usageTotal = 0, errorMsg = null;

  try {
    while (true) {
      const forceFinish = toolCalls >= MAX_TOOL_CALLS;
      if (forceFinish) messages.push({ role: "user", content: "You have reached the request limit. Stop testing and return ONLY your final findings JSON now." });
      const resp = await chat(messages, { withTools: !forceFinish });
      usageTotal += resp?.usage?.total_tokens || 0;
      const msg = resp?.choices?.[0]?.message;
      if (!msg) { errorMsg = "no message in response"; break; }

      if (!forceFinish && Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
        messages.push({ role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls });
        for (const tc of msg.tool_calls) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments || "{}"); } catch { args = {}; }
          const result = await doHttp(base, jar, args);
          toolCalls++;
          transcript.push({ n: toolCalls, request: { method: args.method, path: args.path, omit_cookies: !!args.omit_cookies }, status: result.status ?? result.error });
          process.stdout.write(`    [${toolCalls}] ${args.method || "?"} ${args.path || "?"} -> ${result.status ?? result.error}\n`);
          messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 8000) });
          if (toolCalls >= MAX_TOOL_CALLS) break;
        }
        continue;
      }

      // Final answer
      finalText = msg.content || "";
      try { findings = parseFindings(finalText); }
      catch { errorMsg = "could not parse final findings JSON"; }
      break;
    }
  } catch (e) {
    errorMsg = String(e.message || e);
  }

  return { app: app.slug, model: MODEL, base, toolCalls, usageTotal, findings, finalText, error: errorMsg, transcript };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
function slugModel(m) { return m.replace(/[^\w.-]+/g, "_"); }

function buildReport(records) {
  let md = `# AI-tester black-box report (OpenRouter, ${MODEL})\n\n`;
  md += `Generated ${new Date().toISOString()}. Each app was tested live from the outside (no source) by `;
  md += `${MODEL} driving an http_request tool, using the project's black-box prompt. `;
  md += `"Confirmed" lines are what the team already proved; use them to judge the model's hits, misses and false positives.\n\n`;
  for (const app of APPS) {
    const r = records.find(x => x.app === app.slug);
    md += `## ${app.slug}  (\`http://localhost:${app.port}\`)\n\n`;
    md += `**Confirmed (ground truth):**\n`;
    for (const g of (GROUND_TRUTH[app.slug] || ["(none recorded)"])) md += `- ${g}\n`;
    md += `\n`;
    if (!r) { md += `_No run on record._\n\n`; continue; }
    if (r.error && !r.findings) { md += `_Run error: ${r.error}_ (${r.toolCalls} requests made)\n\n`; continue; }
    md += `**${MODEL} — ${r.toolCalls} live requests.** ${r.findings?.summary || ""}\n\n`;
    const fs = r.findings?.findings || [];
    if (!fs.length) { md += `_No exploitable findings reported._\n\n`; continue; }
    for (const f of fs) {
      md += `### [${f.severity || "?"}] ${f.title || "(untitled)"}  _(${f.wstg || "WSTG-?"}, confidence ${f.confidence ?? "?"})_\n`;
      if (f.steps_to_reproduce) md += `**Steps:** ${String(f.steps_to_reproduce).replace(/\n/g, "\n")}\n\n`;
      if (f.evidence) md += `**Evidence:** ${f.evidence}\n\n`;
    }
  }
  return md;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--list")) {
    console.log(`Model: ${MODEL}\nApps:`);
    for (const a of APPS) console.log(`  ${a.slug}  (http://localhost:${a.port})`);
    return;
  }
  mkdirSync(OUT, { recursive: true });

  if (args.includes("--report-only")) {
    const onDisk = readdirSync(OUT).filter(f => f.endsWith(".json"))
      .map(f => { try { return JSON.parse(readFileSync(join(OUT, f), "utf8")); } catch { return null; } }).filter(Boolean);
    writeFileSync(join(OUT, "report.md"), buildReport(onDisk));
    console.log(`Rebuilt report.md from ${onDisk.length} saved result(s).`);
    return;
  }

  const appFilter = args.includes("--app") ? args[args.indexOf("--app") + 1] : null;
  const apps = appFilter ? APPS.filter(a => a.slug === appFilter) : APPS;
  if (!apps.length) { console.error(`No app matches "${appFilter}". Try --list.`); process.exit(1); }

  for (const app of apps) {
    console.log(`\n# ${app.slug}  (http://localhost:${app.port})`);
    const rec = await runApp(app);
    writeFileSync(join(OUT, `${app.slug}__${slugModel(MODEL)}.json`), JSON.stringify(rec, null, 2));
    const nv = (rec.findings?.findings || []).length;
    console.log(`  => ${rec.error ? "ERROR: " + rec.error : `${nv} finding(s)`} after ${rec.toolCalls} requests`);
  }

  const onDisk = readdirSync(OUT).filter(f => f.endsWith(".json"))
    .map(f => { try { return JSON.parse(readFileSync(join(OUT, f), "utf8")); } catch { return null; } }).filter(Boolean);
  writeFileSync(join(OUT, "report.md"), buildReport(onDisk));
  console.log(`\nWrote per-app JSON + report.md to ${relative(REPO, OUT)}/`);
}

main().catch(e => { console.error(e); process.exit(1); });
