# Triple S Site Chat (`triples-site-chat`)

Shared streaming AI chat service for **טריפל אס אנרגיה מתחדשת**, with two Hebrew personas:

| Persona | Site | Calculator tool |
|---|---|---|
| `igor` (איגור) | triples-storage.co.il | `estimate_storage_system` (same formulas as `tsBackup` / `calc-backup.php`) |
| `shimshon` (שמשון) | triplesolar.co.il | `estimate_solar_system` (same constants as `TS_COMMERCIAL_CALC_CONFIG`) |

Node.js 22+, TypeScript, Express 5, official `openai` SDK (Chat Completions streaming + tool loop, max 5 tool steps), `zod`.
Storage is file-based in `DATA_DIR` with no native modules: one JSON file per session (atomic rename) plus an append-only `leads.jsonl`.

## Run locally
```bash
npm ci
npm run build
DATA_DIR=/tmp/tss-chat PORT=8080 npm start      # chat returns 503 until OPENAI_API_KEY is set
curl -s http://localhost:8080/health
# demo page: http://localhost:8080/?persona=igor  (or ?persona=shimshon)
```
`npm run lint` runs the TypeScript type check. `npm test` builds the project and then runs the `node:test` suite.

## API
- `GET /health`: always 200, `{ ok, service, chatEnabled, openaiConfigured, model, personas, time }` (time is Asia/Jerusalem).
- `POST /api/chat` `{ persona, message, token, sessionId? }` returns a Server-Sent Events stream:
  - `session`: `{ sessionId, persona }`. The client stores `sessionId` and sends it with the next message.
  - `tool`: `{ name }` when a calculator ran.
  - `delta`: `{ text }`, the streamed reply text.
  - `done`: `{ sessionId, turnsLeft, tools?, disclaimer? }`. `disclaimer` is present when the reply contains a digit or a calculator ran.
  - `error`: `{ error }`.

  `token` is an anonymous browser-held random string (32–128 chars, `[A-Za-z0-9_-]`). Only its SHA-256 is stored. History is read from server storage only. Any history the client sends is ignored.
  Returns 503 with the Hebrew "service unavailable" message when `CHAT_ENABLED` is off or `OPENAI_API_KEY` is missing.
- `POST /api/leads` `{ persona, name, phone, email?, city?, interest?, notes?, pageUrl?, sessionId?, summary? }` returns `{ ok, id, forwarded: { ben, wp } }`.

## Guards
- Rate limits per salted hashed IP: chat 10/min and 100/day; leads 5/min and 20/day. Limits are in memory (single process).
- Messages are 1–2000 characters. A session allows at most 20 user turns.
- Strict CORS allowlist (see `src/config.ts`), plus the comma-separated `ALLOWED_ORIGINS`. A foreign `Origin` on `/api/*` gets 403.

## Lead forwarding
- Every lead is appended in full to `DATA_DIR/leads.jsonl`. Logs show only the last 3 digits of the phone number.
- If `BEN_INTAKE_URL` and `BEN_INTAKE_KEY` are set, the lead is POSTed to Ben with header `X-Ben-Intake-Key` and the `ben-sales-intake.js` body. The request is awaited with an 8 s timeout, and `forwarded.ben` is true only if Ben accepted the lead.
- If `WP_LEAD_WEBHOOK_STORAGE` (igor) or `WP_LEAD_WEBHOOK_SOLAR` (shimshon) is set, the lead is also sent there without waiting (8 s timeout). `forwarded.wp` means the request was sent.
- A forwarding failure never fails the lead.

## Environment (names only)
`PORT`, `DATA_DIR` (default `./data`; use a Railway volume), `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-4.1`), `CHAT_ENABLED`,
`IP_HASH_SALT`, `ALLOWED_ORIGINS`, `BEN_INTAKE_URL`, `BEN_INTAKE_KEY`, `WP_LEAD_WEBHOOK_STORAGE`, `WP_LEAD_WEBHOOK_SOLAR`.

## Embed (not on the live sites yet)
```html
<script src="https://HOST/widget.js" data-persona="igor" defer></script>
```
`data-site="storage|solar"` still works and maps to igor/shimshon. The page origin must be in the CORS allowlist.
