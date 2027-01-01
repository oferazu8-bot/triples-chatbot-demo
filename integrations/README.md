# WordPress chat widgets: service handoff (ready to copy)

The live sites do **not** load `public/widget.js`. Each theme has its own widget that talks to the same chat API.
These are updated copies of those widgets. The first commit on this branch holds the unmodified originals, so `git diff` shows exactly what changed.

| Site | Copy from (this repo) | To (theme) |
|---|---|---|
| triplesolar.co.il (שמשון) | `wordpress-solar/assets/js/ts-chat.js` | `triples-solar/assets/js/ts-chat.js` |
| | `wordpress-solar/assets/css/ts-chat.css` | `triples-solar/assets/css/ts-chat.css` |
| triples-storage.co.il (איגור) | `wordpress-storage/assets/js/chat-widget.js` | `triples-storage/assets/js/chat-widget.js` |
| | `wordpress-storage/assets/css/chat-widget.css` | `triples-storage/assets/css/chat-widget.css` |

Copy the JS and CSS together, then bump the theme version (`TRIPLES_SOLAR_VERSION` / `TSS_VERSION`) so caches refresh.
No PHP or markup change is required: the widgets add the buttons themselves.
Copying to the live themes is a separate, explicit approval (see CLAUDE.md).

## What changed
- **Opening bubble:** the welcome bubble gets two buttons. «שאלה / הצעת מחיר» focuses the input. «תקלה / שירות» is a link that opens «שירות טריפל אס» in a new tab with `source_site` and `bot_name`. The buttons are added once to the static welcome markup, so restoring a conversation or starting «שיחה חדשה» never duplicates them.
- **Mid-conversation:** when the chat API's `done` event carries `handoff.url`, a «פתיחת קריאת שירות» link is added under that reply. It is saved in the widget's localStorage history and restored on reload. The chat stays usable afterwards.
- **Links:** always `<a target="_blank" rel="noopener noreferrer">`, never an iframe. Only `http(s)` URLs are accepted. The links have a screen-reader hint «נפתח בלשונית חדשה» and 40–44px touch targets, and the opening buttons stack full-width on mobile.
- **Service URL:** fetched once from `{api}/api/config` when the chat is first opened (the server's `SERVICE_CHAT_URL`). Until then, or if the fetch fails, the default `https://app.triplesolar.co.il/service-chat?...` is used. An optional `serviceUrl` in `window.tsChat` / `window.TSS_CHAT_CONFIG` overrides it.
- **Solar lead form:** `wpLeadUrl` is now optional (skipped when missing), and `isStaging: true` marks the lead «סביבת בדיקה – לא לטיפול». The live config in `inc/chat-widget.php` keeps working unchanged.

## Staging previews
The chat service serves these exact files under `/preview/wp/…` and renders them with the public site markup:
- `/preview/solar.html`
- `/preview/storage.html`

The previews use the same-origin API and do not set `wpLeadUrl`, so the lead form never reaches WordPress.
