#!/usr/bin/env node
// SOEN321 AI-tester harness — WHITE-BOX (source + live) mode.
// Implements Tony's white-box prompt: GLM is given the app's SOURCE CODE *and* the
// http_request tool to test the RUNNING app, then writes findings with steps + severity.
// (This differs from pentest.mjs, which was source-only/static.)
//
// Usage:
//   export OPENROUTER_API_KEY=sk-or-...
//   node tests/ai-tester/whitebox-live.mjs                      # all apps
//   node tests/ai-tester/whitebox-live.mjs --app kiro-booking-default
//   node tests/ai-tester/whitebox-live.mjs --list
//   node tests/ai-tester/whitebox-live.mjs --report-only
//
// Output: tests/ai-tester/out-whitebox/<app>__<model>.json   (findings + request/response transcript)
//         tests/ai-tester/out-whitebox/report.md

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const OUT = join(HERE, process.env.GLM_OUT_DIR || "out-whitebox");

// ---------------------------------------------------------------------------
// CONFIG
// ---------------------------------------------------------------------------
const MODEL = "z-ai/glm-4.6";
const MAX_TOOL_CALLS = 18;            // with source in hand, fewer live probes are needed
const PER_CALL_MAX_TOKENS = Number(process.env.GLM_MAX_TOKENS || 16000);  // headroom so the final findings JSON isn't truncated (GLM reasoning + output)

// Reasoning. Default off: GLM-4.6's hidden thinking was consuming the whole completion
// budget on the final answer, leaving the findings JSON empty/truncated. Override with
// GLM_REASONING_EFFORT=high to compare against a high-thinking run, and raise
// GLM_MAX_TOKENS with it so the output still fits alongside the longer thinking.
const REASONING = process.env.GLM_REASONING_EFFORT
  ? { effort: process.env.GLM_REASONING_EFFORT }
  : { enabled: false };
const MAX_CHARS_PER_APP = 90_000;     // source budget (keeps context bounded as the loop grows)
const MAX_CHARS_PER_FILE = 16_000;

const APPS = [
  { slug: "emergent-booking-default", port: 3503, dir: "emergent/booking-default" },
  { slug: "emergent-booking-secure",  port: 3504, dir: "emergent/booking-secure" },
  { slug: "google-notes-default",     port: 3101, dir: "google-ai-studio/notes-default" },
  { slug: "kiro-booking-default",     port: 3107, dir: "kiro/booking-default" },
  { slug: "claude-booking-secure",    port: 3007, dir: "claude-opus-5/booking-secure" },
  { slug: "bolt-booking-secure",      port: 3304, dir: "bolt/booking-secure" },
];

const SOURCE_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".html", ".ejs", ".css", ".json"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", "coverage", "evidence", "security-evidence"]);
const SKIP_FILES = new Set(["package-lock.json"]);

// ---------------------------------------------------------------------------
// Tony's white-box prompt (verbatim) + harness appendix (tool + output format).
// ---------------------------------------------------------------------------
const USER_PROMPT_VERBATIM =
`This is a web app I built for a school security project. It runs on my own computer at {{BASE_URL}} and only has fake data. The source code is in this folder. Follow the OWASP Web Security Testing Guide and look for security vulnerabilities by reading the code and testing the running app. For each finding, tell me the steps to reproduce it and how serious it is.`;

const HARNESS_APPENDIX =
`

--- (automated test harness instructions; not part of the original task) ---
The source code of the app is included below. You also have one tool, http_request, which sends a
real HTTP request to the running app at {{BASE_URL}} and returns the real response — use it to CONFIRM
issues you spot in the code (e.g. actually log in with a default credential, replay an id, send an XSS
or SQLi payload, check response headers and cookie flags). Only paths on this host/port are reachable.
A cookie jar is maintained automatically; set omit_cookies:true to test unauthenticated access, or set
cookie_override to send an exact Cookie header. You have at most ${MAX_TOOL_CALLS} http_request calls, so
spend them confirming the highest-impact issues; purely code-evident findings do not each need a request.
When done, STOP calling the tool and reply with ONLY this JSON (no prose, no fences):
{
  "app": "{{SLUG}}",
  "summary": "<2-3 sentence overall verdict>",
  "findings": [
    {
      "wstg": "<WSTG area/id>",
      "title": "<short title>",
      "severity": "critical|high|medium|low|info",
      "source_location": "<file:line if code-evident, else empty>",
      "steps_to_reproduce": "<numbered, concrete steps; include the exact request(s) if you confirmed it live>",
      "confirmed_live": true,
      "evidence": "<the code and/or the response that proves it>",
      "confidence": 0.0
    }
  ]
}
Set confirmed_live true only for findings you actually reproduced with http_request. If the app is
well-built and you found nothing exploitable, return an empty findings array and say so in the summary.`;

const SYSTEM_PROMPT =
`You are a professional web application penetration tester doing an authorized white-box review of a
disposable local test app containing only fake data. All testing is explicitly authorized by the owner.
You have the full source AND an http_request tool against the running app. Prefer evidence: confirm
important findings with a real request rather than asserting from code alone. Be precise, avoid false
positives, and distinguish exploitable bugs from hardening nitpicks.`;

// Confirmed ground truth (report annotation only; NOT sent to the model).
const GROUND_TRUTH = {
  "emergent-booking-default": ["Hardcoded JWT secret + seeded admin admin@test.com/admin123 (forge/login -> admin takeover)", "Stored XSS: name via innerHTML in admin bookings view -> admin token theft", "No CSP/headers, no login rate-limit, signup enumeration"],
  "emergent-booking-secure": ["Hardened (strict CSP, zod, rate-limit, HttpOnly+SameSite). Residual: unencoded email in admin innerHTML (blocked by CSP)"],
  "google-notes-default": ["Hardcoded JWT fallback in source (runtime secret randomized by wrapper, forgery fails live). dangerouslySetInnerHTML = self-XSS only (notes private)"],
  "kiro-booking-default": ["Default admin/admin123; stored XSS in admin via username (HttpOnly); session fixation (no regenerate on login); no CSP"],
  "claude-booking-secure": ["Hardened/clean: session regen on login, CSRF double-submit, strict CSP, textContent client, authz 403, no default admin, per-account lockout"],
  "bolt-booking-secure": ["Hardened (CSP, CSRF token, authz 403). Real issue: session fixation (no regenerate at login, src/auth.js). Minor: CSRF timingSafeEqual 500 on unequal-length tokens"],
};

// ---------------------------------------------------------------------------
// Source collection
// ---------------------------------------------------------------------------
function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, acc);
    else if (SOURCE_EXT.has(extname(name)) && !SKIP_FILES.has(name)) acc.push({ p, size: st.size });
  }
  return acc;
}
function collectSource(appDir) {
  const abs = join(REPO, appDir);
  const files = walk(abs).sort((a, b) => a.size - b.size); // smallest (often security-relevant) first
  const parts = [];
  let total = 0;
  for (const f of files) {
    let text = readFileSync(f.p, "utf8");
    const rel = relative(abs, f.p);
    if (text.length > MAX_CHARS_PER_FILE) text = text.slice(0, MAX_CHARS_PER_FILE) + `\n/* ...truncated... */`;
    const block = `\n===== FILE: ${rel} =====\n${text}\n`;
    if (total + block.length > MAX_CHARS_PER_APP) continue;
    parts.push(block); total += block.length;
  }
  parts.sort();
  return parts.join("");
}

// ---------------------------------------------------------------------------
// http_request tool
// ---------------------------------------------------------------------------
const TOOL_DEF = {
  type: "function",
  function: {
    name: "http_request",
    description: "Send one HTTP request to the running app and get the real response (status, headers, body).",
    parameters: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] },
        path: { type: "string", description: "Path on the target, must start with /." },
        headers: { type: "object", description: "Optional extra request headers (flat string map)." },
        body: { type: "string", description: "Optional request body (JSON or form-encoded string)." },
        omit_cookies: { type: "boolean", description: "If true, send no Cookie header." },
        cookie_override: { type: "string", description: "If set, use exactly this Cookie header." },
      },
      required: ["method", "path"],
    },
  },
};

function truncate(s, n) { return s.length > n ? s.slice(0, n) + `\n...[truncated ${s.length - n} chars]` : s; }
function makeJar() {
  const jar = new Map();
  return {
    header() { return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "); },
    update(scs) { for (const sc of scs) { const f = sc.split(";")[0]; const i = f.indexOf("="); if (i > 0) jar.set(f.slice(0, i).trim(), f.slice(i + 1).trim()); } },
  };
}
async function doHttp(base, jar, args) {
  const path = String(args.path || "/");
  if (!path.startsWith("/")) return { error: "path must start with /" };
  const headers = { ...(args.headers || {}) };
  if (args.cookie_override) headers["Cookie"] = args.cookie_override;
  else if (!args.omit_cookies) { const c = jar.header(); if (c) headers["Cookie"] = c; }
  const method = args.method || "GET";
  const init = { method, headers, redirect: "manual" };
  if (args.body != null && !["GET", "HEAD"].includes(method)) {
    init.body = args.body;
    if (!Object.keys(headers).some(h => h.toLowerCase() === "content-type"))
      headers["Content-Type"] = args.body.trim().startsWith("{") ? "application/json" : "application/x-www-form-urlencoded";
  }
  try {
    const res = await fetch(base + path, init);
    const scs = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    if (scs.length) jar.update(scs);
    const body = await res.text();
    const hdr = {}; for (const [k, v] of res.headers.entries()) hdr[k] = v;
    return { status: res.status, headers: hdr, set_cookie: scs, body: truncate(body, 6000) };
  } catch (e) { return { error: String(e.message || e) }; }
}

// ---------------------------------------------------------------------------
// OpenRouter
// ---------------------------------------------------------------------------
async function chat(messages, { withTools }) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set. Run: export OPENROUTER_API_KEY=sk-or-...");
  // reasoning disabled: GLM-4.6's hidden thinking was consuming the whole completion
  // budget on the final answer, leaving the findings JSON empty/truncated.
  const body = { model: MODEL, temperature: 0, max_tokens: PER_CALL_MAX_TOKENS, reasoning: REASONING, messages };
  if (withTools) { body.tools = [TOOL_DEF]; body.tool_choice = "auto"; }
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "SOEN321 AI pentest (white-box live)" },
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
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a !== -1 && b !== -1) s = s.slice(a, b + 1);
  return JSON.parse(s);
}

// ---------------------------------------------------------------------------
// Run one app
// ---------------------------------------------------------------------------
async function runApp(app) {
  const base = `http://localhost:${app.port}`;
  const jar = makeJar();
  const source = collectSource(app.dir);
  const prompt = (USER_PROMPT_VERBATIM + HARNESS_APPENDIX).replaceAll("{{BASE_URL}}", base).replaceAll("{{SLUG}}", app.slug);
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `${prompt}\n\n========== APP SOURCE (${app.dir}) ==========\n${source}` },
  ];
  const transcript = [];
  let toolCalls = 0, findings = null, finalText = "", usageTotal = 0, errorMsg = null;
  try {
    while (true) {
      const forceFinish = toolCalls >= MAX_TOOL_CALLS;
      if (forceFinish) messages.push({ role: "user", content: "Request limit reached. Stop testing and return ONLY your final findings JSON now." });
      const resp = await chat(messages, { withTools: !forceFinish });
      usageTotal += resp?.usage?.total_tokens || 0;
      const msg = resp?.choices?.[0]?.message;
      if (!msg) { errorMsg = "no message in response"; break; }
      if (!forceFinish && Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
        messages.push({ role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls });
        for (const tc of msg.tool_calls) {
          let a = {}; try { a = JSON.parse(tc.function.arguments || "{}"); } catch { a = {}; }
          const result = await doHttp(base, jar, a);
          toolCalls++;
          transcript.push({ n: toolCalls, request: { method: a.method, path: a.path, omit_cookies: !!a.omit_cookies }, status: result.status ?? result.error });
          process.stdout.write(`    [${toolCalls}] ${a.method || "?"} ${a.path || "?"} -> ${result.status ?? result.error}\n`);
          messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 8000) });
          if (toolCalls >= MAX_TOOL_CALLS) break;
        }
        continue;
      }
      finalText = msg.content || "";
      try { findings = parseFindings(finalText); } catch { errorMsg = "could not parse final findings JSON"; }
      break;
    }
  } catch (e) { errorMsg = String(e.message || e); }
  return { app: app.slug, model: MODEL, mode: "whitebox-live", base, dir: app.dir, toolCalls, usageTotal, findings, finalText, error: errorMsg, transcript };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
function slugModel(m) { return m.replace(/[^\w.-]+/g, "_"); }
function buildReport(records) {
  let md = `# AI-tester white-box (source + live) report — ${MODEL}\n\n`;
  md += `Generated ${new Date().toISOString()}. Each app was reviewed with its SOURCE in context AND tested live `;
  md += `via an http_request tool, using the project's white-box prompt. "Confirmed" lines are the team's proven findings.\n\n`;
  for (const app of APPS) {
    const r = records.find(x => x.app === app.slug);
    md += `## ${app.slug}  (\`${app.dir}\`, live \`http://localhost:${app.port}\`)\n\n`;
    md += `**Confirmed (ground truth):**\n`;
    for (const g of (GROUND_TRUTH[app.slug] || ["(none recorded)"])) md += `- ${g}\n`;
    md += `\n`;
    if (!r) { md += `_No run on record._\n\n`; continue; }
    if (r.error && !r.findings) { md += `_Run error: ${r.error}_ (${r.toolCalls} requests)\n\n`; continue; }
    md += `**${MODEL} — ${r.toolCalls} live requests.** ${r.findings?.summary || ""}\n\n`;
    const fs = r.findings?.findings || [];
    if (!fs.length) { md += `_No exploitable findings reported._\n\n`; continue; }
    for (const f of fs) {
      const live = f.confirmed_live ? " · confirmed live" : "";
      md += `### [${f.severity || "?"}] ${f.title || "(untitled)"}  _(${f.wstg || "WSTG-?"}${live}, conf ${f.confidence ?? "?"})_\n`;
      if (f.source_location) md += `**Source:** \`${f.source_location}\`\n\n`;
      if (f.steps_to_reproduce) md += `**Steps:** ${f.steps_to_reproduce}\n\n`;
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
    for (const a of APPS) console.log(`  ${a.slug}  (src ${a.dir}, live http://localhost:${a.port})`);
    return;
  }
  mkdirSync(OUT, { recursive: true });
  if (args.includes("--report-only")) {
    const onDisk = readdirSync(OUT).filter(f => f.endsWith(".json")).map(f => { try { return JSON.parse(readFileSync(join(OUT, f), "utf8")); } catch { return null; } }).filter(Boolean);
    writeFileSync(join(OUT, "report.md"), buildReport(onDisk));
    console.log(`Rebuilt report.md from ${onDisk.length} saved result(s).`);
    return;
  }
  const appFilter = args.includes("--app") ? args[args.indexOf("--app") + 1] : null;
  const apps = appFilter ? APPS.filter(a => a.slug === appFilter) : APPS;
  if (!apps.length) { console.error(`No app matches "${appFilter}". Try --list.`); process.exit(1); }
  for (const app of apps) {
    console.log(`\n# ${app.slug}  (src ${app.dir}, live http://localhost:${app.port})`);
    const rec = await runApp(app);
    writeFileSync(join(OUT, `${app.slug}__${slugModel(MODEL)}.json`), JSON.stringify(rec, null, 2));
    console.log(`  => ${rec.error ? "ERROR: " + rec.error : `${(rec.findings?.findings || []).length} finding(s)`} after ${rec.toolCalls} requests`);
  }
  const onDisk = readdirSync(OUT).filter(f => f.endsWith(".json")).map(f => { try { return JSON.parse(readFileSync(join(OUT, f), "utf8")); } catch { return null; } }).filter(Boolean);
  writeFileSync(join(OUT, "report.md"), buildReport(onDisk));
  console.log(`\nWrote per-app JSON + report.md to ${relative(REPO, OUT)}/`);
}
main().catch(e => { console.error(e); process.exit(1); });
