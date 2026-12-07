# AI-tester harness (OpenRouter)

Runs a security review of each app build using an OpenRouter model (GLM by
default) instead of a human or Claude. It is **white-box**: the model is
given the full source of one build and asked to judge it against the same 9-test
OWASP WSTG rubric the team used by hand (see
`~/Downloads/soen321-releases/TESTING-GUIDE.md`). This lets the report compare
*which AI tester caught which vulnerability*.

## Run it

```bash
export OPENROUTER_API_KEY=sk-or-...        # your key, from https://openrouter.ai/keys
node tests/ai-tester/pentest.mjs
```

Other forms:

```bash
node tests/ai-tester/pentest.mjs --list                          # show configured apps + models
node tests/ai-tester/pentest.mjs --app emergent/booking-default  # one app, all models
node tests/ai-tester/pentest.mjs --model z-ai/glm-4.6            # all apps, one model
node tests/ai-tester/pentest.mjs --report-only                  # rebuild comparison.md from saved results, no API calls
```

## What comes out

Written to `tests/ai-tester/out/`:

- `<app>__<model>.json` — one model's full findings for one build (the parsed JSON
  plus the raw response and token usage).
- `comparison.md` — a table per build: the **confirmed** vulnerabilities (ground
  truth from the team's manual + Claude runs) next to what each model reported.

## Configure

Edit the top of `pentest.mjs`:

- `MODELS` — OpenRouter model slugs. Default: `z-ai/glm-4.6`.
  Add more to compare testers, e.g. `deepseek/deepseek-chat`,
  `qwen/qwen-2.5-coder-32b-instruct`, or `anthropic/claude-opus-4.1`.
- `APPS` — the 6 builds under test and their source directories.

## Notes / limits

- This is a **static** review of source. It does not run the apps or do live
  black-box probing (an LLM can't curl/browse on its own). Test T9 (npm audit) is
  best-effort from `package.json` only — the real audit numbers come from the manual
  `npm audit` runs.
- Findings are the model's opinion. `comparison.md` lines them up against the
  confirmed ground truth so you can see hits, misses, and false positives.
- Cost is a few cents per full run.
