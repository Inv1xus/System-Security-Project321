#!/usr/bin/env bash
# Re-run the GLM AI-tester at high reasoning effort, to test whether the
# detection gap against the other two testers was inference budget or access.
#
# The original runs were deliberately throttled (effort "low" for black-box,
# reasoning off for white-box-live) because GLM-4.6's hidden thinking ate the
# completion budget and truncated the findings JSON. So this run also raises
# the output cap; otherwise it would just reproduce that truncation and tell
# us nothing.
#
# Writes to out-*-high/ so the low-effort baseline in out-blackbox/ and
# out-whitebox/ is left intact for comparison.
#
# Usage, from the repo root, in a shell where the key is exported:
#   export OPENROUTER_API_KEY=sk-or-...
#   bash tests/ai-tester/run-high-effort.sh

set -u -o pipefail

cd "$(dirname "$0")/../.." || exit 1

EFFORT="${GLM_REASONING_EFFORT:-high}"
MAXTOK="${GLM_MAX_TOKENS:-32000}"
LOGDIR="tests/ai-tester/logs"
mkdir -p "$LOGDIR"

if [ -z "${OPENROUTER_API_KEY:-}" ]; then
  echo "OPENROUTER_API_KEY is not set in this shell."
  echo "Run:  export OPENROUTER_API_KEY=sk-or-...   then re-run this script."
  exit 1
fi

echo "=============================================================="
echo " GLM re-run at reasoning effort: $EFFORT   max_tokens: $MAXTOK"
echo " Baseline (low effort) is preserved in out-blackbox/ out-whitebox/"
echo "=============================================================="

# --- phase 1: black-box ------------------------------------------------------
echo
echo ">>> PHASE 1/2  black-box, high effort  -> out-blackbox-high/"
GLM_REASONING_EFFORT="$EFFORT" GLM_MAX_TOKENS="$MAXTOK" GLM_OUT_DIR="out-blackbox-high" \
  node tests/ai-tester/blackbox.mjs 2>&1 | tee "$LOGDIR/high-blackbox.log"
BB_STATUS=${PIPESTATUS[0]}

if [ "$BB_STATUS" -ne 0 ]; then
  echo
  echo "!!! black-box run exited $BB_STATUS. Stopping before phase 2."
  echo "    Log: $LOGDIR/high-blackbox.log"
  exit "$BB_STATUS"
fi

# --- gate: did the findings survive the bigger thinking budget? --------------
echo
echo ">>> Checking phase 1 output is complete and not truncated"
node -e '
const fs = require("fs");
const dir = "tests/ai-tester/out-blackbox-high";
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(".json")) : [];
if (!files.length) { console.error("  NO JSON written - run failed"); process.exit(1); }
let bad = 0;
for (const f of files) {
  let rec;
  try { rec = JSON.parse(fs.readFileSync(dir + "/" + f, "utf8")); }
  catch (e) { console.error(`  ${f}: UNPARSEABLE (${e.message})`); bad++; continue; }
  const n = rec.findings?.findings?.length;
  const err = rec.error;
  const empty = n === undefined;
  console.log(`  ${f}: findings=${n ?? "none"} calls=${rec.toolCalls ?? "?"}${err ? " error=" + err : ""}`);
  if (empty || err) bad++;
}
console.log(`  ${files.length} apps, ${bad} with empty/errored findings`);
if (bad === files.length) { console.error("  ALL apps came back empty - the budget is still being exhausted"); process.exit(1); }
' || {
  echo
  echo "!!! Phase 1 output looks truncated or empty at effort=$EFFORT."
  echo "    Raise GLM_MAX_TOKENS and retry, rather than spending on phase 2."
  exit 1
}

# --- phase 2: white-box-live -------------------------------------------------
echo
echo ">>> PHASE 2/2  white-box-live, high effort  -> out-whitebox-high/"
GLM_REASONING_EFFORT="$EFFORT" GLM_MAX_TOKENS="$MAXTOK" GLM_OUT_DIR="out-whitebox-high" \
  node tests/ai-tester/whitebox-live.mjs 2>&1 | tee "$LOGDIR/high-whitebox.log"
WB_STATUS=${PIPESTATUS[0]}

echo
echo "=============================================================="
echo " Done. black-box exit $BB_STATUS, white-box-live exit $WB_STATUS"
echo " Results:  tests/ai-tester/out-blackbox-high/  out-whitebox-high/"
echo " Logs:     $LOGDIR/"
echo "=============================================================="
exit "$WB_STATUS"
