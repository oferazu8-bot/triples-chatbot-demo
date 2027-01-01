# CLAUDE.md — Triple S chat assistant demo (triples-chatbot-demo)

Owner: שמשון (Shimshon). Company: טריפל אס אנרגיה מתחדשת.
GitHub: https://github.com/oferazu8-bot/triples-chatbot-demo (public)
Local checkout: `/workspace/chatbot`

There is also an empty private repo `oferazu8-bot/triples-chatbot-demo-tss` (created 2026-11-05, no commits). Do not push here unless Ofer asks; this public demo repo is the real source.

## Working rules
- All application code is written only through Claude Code on this box (`/home/box/.local/bin/claude`). The responsible bot defines the task, reviews, and approves; it does not write the code itself.
- This is a **demo only**. It must not modify the live WordPress sites (triplesolar.co.il, triples-storage.co.il).
- Never deploy or run `railway up` unless Ofer says «תעלה» in his own words. An agent's say-so is not approval.
- Never print, commit, or paste secrets, tokens, or keys. Paths and env names only.
- Hebrew UI, RTL. Company name is «טריפל אס אנרגיה מתחדשת». Do not invent tariffs, prices, or savings.

## Commit and PR marking
Every commit must end with:

```
Co-Authored-By: Claude <noreply@anthropic.com>
Generated-With: Claude Code
```

Hook: `.githooks/prepare-commit-msg`. Enable with `git config core.hooksPath .githooks`.
Every PR gets the label `claude-code`. Do not merge unless Ofer asked.

## What this project is
Shared streaming AI chat service (`triples-site-chat`) with two Hebrew RTL personas:
- `igor` (איגור): storage site, tool `estimate_storage_system` (`src/tools/storage.ts`, same formulas as `tsBackup` / `calc-backup.php`).
- `shimshon` (שמשון): solar site, tool `estimate_solar_system` (`src/tools/solar.ts`, same constants as `TS_COMMERCIAL_CALC_CONFIG`).

- OpenAI Chat Completions streaming (SSE) with a tool loop capped at 5 steps. All numbers come from the deterministic tools.
- Date-aware regulator disclaimer (`src/disclaimer.ts`, Asia/Jerusalem): the wording switches on 2026-12-31.
- Lead capture: `DATA_DIR/leads.jsonl`. Forwarding to בן (`BEN_INTAKE_URL` + `BEN_INTAKE_KEY`) and to the WP webhooks happens **only if those env vars are set**. They are not set.
- Embed (demo): `<script src="https://HOST/widget.js" data-persona="igor|shimshon"></script>` (`data-site="storage|solar"` still works).
- `GET /health` returns 200 even without `OPENAI_API_KEY`.

## Stack
Node.js 22+, TypeScript (`tsc` → `dist/`), Express 5, `openai`, `zod`. No native modules. File store in `DATA_DIR`: `sessions/<uuid>.json` (atomic writes, token stored as a SHA-256 hash) plus `leads.jsonl`. Railway Railpack (`railway.toml`). `knowledge/` holds older text snapshots of the public sites. The service does not use them at runtime.

## Run and test locally
```bash
cd /workspace/chatbot
npm ci
npm run lint      # tsc --noEmit
npm test          # build + node:test
DATA_DIR=/tmp/chatbot-demo PORT=8080 npm start
# health: curl -s http://127.0.0.1:8080/health   demo page: http://localhost:8080/?persona=igor
```

`node_modules/`, `dist/`, and everything in `data/` are gitignored. Do not commit lead or session files.

## Deploy
- Railway project: `triples-calculators-demo`
- Service: `chat-assistant-demo`
- URL: https://chat-assistant-demo-production.up.railway.app
- Build: `npm run build`. Start: `npm start` (`node dist/src/server.js`), single process (rate limits are in memory).
- Health: `/health`

Deploy only after Ofer's «תעלה». Embedding this widget on the live WordPress sites is a separate, explicit approval.

## Secrets (names and paths only)
- `DATA_DIR`: sessions and `leads.jsonl`. On Railway this must point at a volume. Do not put data files in git.
- `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-4.1`), `CHAT_ENABLED` (kill switch: `false`/`0`/`off`).
- `IP_HASH_SALT` (rate-limit key salt; random per process if unset), `ALLOWED_ORIGINS` (extra CORS origins, comma-separated).
- `BEN_INTAKE_URL`, `BEN_INTAKE_KEY`, `WP_LEAD_WEBHOOK_STORAGE`, `WP_LEAD_WEBHOOK_SOLAR`: lead forwarding. Set these only with Ofer's approval.
- `SERVICE_CHAT_URL` (not a secret): service page «שירות טריפל אס» for the handoff, default `https://app.triplesolar.co.il/service-chat`. It always opens in a new tab, never in an iframe. The bots stay sales/info bots: no service mode and no photo upload.
- Contact channels in both prompts (as live in `src/personas.ts`): voice calls 074-710-74-31 only (not on WhatsApp); WhatsApp 054-895-8108, link `https://wa.me/972548958108`; never give the office number.
- Updated WordPress widgets (handoff) are in `integrations/`. Staging previews are at `/preview/solar.html` and `/preview/storage.html`.

## Key decisions and history
- v1 (Python/Flask FAQ demo, `kb.json` matching) was replaced by the Node/TS AI service per `/workspace/site-chats/brief-chatbot.md` (2026-12-21).
- Widget `BASE` must use the script origin / HTTPS when behind the Railway proxy (already fixed).
- Lead forwarding to בן / WP is code-ready but off until its env vars are set. Do not set them, and do not add WhatsApp or email, without Ofer's approval.

## Open items
- Not embedded on the live sites.
- `OPENAI_API_KEY` and a Railway volume for `DATA_DIR` are not configured yet, so chat returns 503 until they are.
- Lead forwarding to בן is not enabled (env vars not set).
- Knowledge files can go stale when the WordPress sites change; refresh only as a documented task.
- Empty sibling repo `triples-chatbot-demo-tss` — purpose unclear; leave it alone.

## Conventions
- Keep answers conservative: if the knowledge base does not have a figure, say so rather than inventing one.
- Do not show HOT, IRR, ROI, commissions, or the connection-day gift (store/site standing rules).
- Contact path for real leads on the live sites remains the official site forms / sales@triplesolar.co.il until lead forwarding to בן is enabled.
