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
  - `done`: `{ sessionId, turnsLeft, tools?, disclaimer?, handoff? }`. `disclaimer` is present when the reply contains a digit or a calculator ran. `handoff` is described below.
  - `error`: `{ error }`.
- `GET /api/config`: public widget config, no secrets. Returns `{ serviceChatUrl, serviceName, buttonLabel, personas: { igor|shimshon: { sourceSite, botName, serviceUrl } } }`. `serviceUrl` is the ready «תקלה / שירות» link for the opening bubble.

  `token` is an anonymous browser-held random string (32–128 chars, `[A-Za-z0-9_-]`). Only its SHA-256 is stored. History is read from server storage only. Any history the client sends is ignored.
  Returns 503 with the Hebrew "service unavailable" message when `CHAT_ENABLED` is off or `OPENAI_API_KEY` is missing.
- `POST /api/leads` `{ persona, name, phone, email?, city?, interest?, notes?, pageUrl?, sessionId?, summary? }` returns `{ ok, id, forwarded: { ben, wp } }`.

## Service handoff («שירות טריפל אס»)
Both bots remain sales and information bots. Service issues go to one service page in the בן system, configured by `SERVICE_CHAT_URL` (default `https://app.triplesolar.co.il/service-chat`).
- **`SERVICE_CHAT_URL`**: only absolute `http(s)` URLs without credentials are accepted. An empty, missing, or unsafe value falls back to the default, and any `#fragment` is dropped. Query params already in the URL are kept, and the service's own params replace any with the same name.
- **Query params:** `source_site` (`triplesolar.co.il` for shimshon, `triples-storage.co.il` for igor), `bot_name` (`שמשון` / `איגור`). Mid-conversation links also carry `summary` (Hebrew, at most 300 characters, phone numbers removed), `ref` (the session id, never the token) and `phone` (only a number the customer typed; the company numbers are never used).
- **Opening bubble:** two buttons. «שאלה / הצעת מחיר» focuses the input. «תקלה / שירות» opens the service page with `source_site` and `bot_name`.
- **Mid-conversation:** the model calls the `open_service_request` tool (`summary`, optional `customerPhone`) when the customer reports a fault. This tool emits no `tool` SSE event and does not trigger the disclaimer. If the model skips the tool, a conservative keyword check on clear fault messages (`src/service.ts`) still adds the button with a summary built from the customer's words. `done.handoff = { url, label: "פתיחת קריאת שירות", serviceName }`.
- **Widgets:** the link is always `<a target="_blank" rel="noopener noreferrer">`, never an iframe (the service page sends `X-Frame-Options: DENY`). Photos are never requested in the chat.

## WordPress widgets and staging previews
The live sites use their own theme widgets, not `public/widget.js`. Updated, ready-to-copy versions are in `integrations/` (see `integrations/README.md`).
The service also serves staging previews of those exact files: `/preview/solar.html` (שמשון) and `/preview/storage.html` (איגור). They are linked from the demo index. The previews call the same-origin API, and their lead form never posts to WordPress: `wpLeadUrl` is not set and `isStaging` is true. Same-origin pages are always allowed by CORS.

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
`IP_HASH_SALT`, `ALLOWED_ORIGINS`, `BEN_INTAKE_URL`, `BEN_INTAKE_KEY`, `WP_LEAD_WEBHOOK_STORAGE`, `WP_LEAD_WEBHOOK_SOLAR`,
`SERVICE_CHAT_URL` (service page for the handoff; default `https://app.triplesolar.co.il/service-chat`; not a secret).

## Embed (not on the live sites yet)
```html
<script src="https://HOST/widget.js" data-persona="igor" defer></script>
```
`data-site="storage|solar"` still works and maps to igor/shimshon. The page origin must be in the CORS allowlist.
