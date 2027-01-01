import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SERVICE_CHAT_URL, loadConfig, parseServiceChatUrl } from "../src/config.js";
import { PERSONA_SPECS } from "../src/personas.js";
import {
  SERVICE_SUMMARY_MAX, buildServiceUrl, cleanSummary, findCustomerPhones, looksLikeServiceIssue, resolveHandoff,
} from "../src/service.js";
import { TOKEN, fakeClient, parseSse, postJson, startApp, testConfig, unlimited } from "./helpers.js";

const NOW = () => new Date("2027-01-01T12:00:00+02:00");
const FAULT = "המהפך מציג תקלה והמערכת לא מייצרת";

/* ---------- SERVICE_CHAT_URL ---------- */

test("SERVICE_CHAT_URL: default, empty, unsafe and valid values", () => {
  assert.equal(DEFAULT_SERVICE_CHAT_URL, "https://app.triplesolar.co.il/service-chat");
  assert.equal(loadConfig({}).serviceChatUrl, DEFAULT_SERVICE_CHAT_URL);
  assert.equal(loadConfig({ SERVICE_CHAT_URL: "" }).serviceChatUrl, DEFAULT_SERVICE_CHAT_URL);
  assert.equal(loadConfig({ SERVICE_CHAT_URL: "   " }).serviceChatUrl, DEFAULT_SERVICE_CHAT_URL);
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x.example/a", "//x.example/a", "not a url", "https://user:pw@x.example/"]) {
    assert.equal(parseServiceChatUrl(bad), DEFAULT_SERVICE_CHAT_URL, bad);
  }
  assert.equal(parseServiceChatUrl(" https://staging.example/service-chat?env=stg#frag "), "https://staging.example/service-chat?env=stg");
  assert.equal(parseServiceChatUrl("http://localhost:3000/service-chat"), "http://localhost:3000/service-chat");
});

test("buildServiceUrl: required params, encoding, existing query params preserved", () => {
  const shimshon = new URL(buildServiceUrl(DEFAULT_SERVICE_CHAT_URL, { persona: "shimshon" }));
  assert.equal(shimshon.origin + shimshon.pathname, DEFAULT_SERVICE_CHAT_URL);
  assert.equal(shimshon.searchParams.get("source_site"), "triplesolar.co.il");
  assert.equal(shimshon.searchParams.get("bot_name"), "שמשון");
  assert.ok(!shimshon.href.includes("שמשון"), "Hebrew is percent-encoded");
  assert.deepEqual([...shimshon.searchParams.keys()], ["source_site", "bot_name"]);

  const igor = new URL(buildServiceUrl("https://x.example/s?env=stg&bot_name=old", { persona: "igor", summary: "סוללה לא נטענת", ref: "abc", phone: "050-765-4321" }));
  assert.equal(igor.searchParams.get("env"), "stg", "unrelated params kept");
  assert.deepEqual(igor.searchParams.getAll("bot_name"), ["איגור"], "our params replace same-named ones");
  assert.equal(igor.searchParams.get("source_site"), "triples-storage.co.il");
  assert.equal(igor.searchParams.get("summary"), "סוללה לא נטענת");
  assert.equal(igor.searchParams.get("ref"), "abc");
  assert.equal(igor.searchParams.get("phone"), "0507654321");

  const company = new URL(buildServiceUrl(DEFAULT_SERVICE_CHAT_URL, { persona: "igor", phone: "074-710-74-31" }));
  assert.equal(company.searchParams.get("phone"), null, "the company number is never sent as the customer phone");
});

test("summary: plain text, phones removed, at most 300 characters", () => {
  assert.equal(cleanSummary("  המהפך\nמציג **תקלה**  "), "המהפך מציג תקלה");
  assert.equal(cleanSummary("הממיר כבה. טלפון: 050-765-4321"), "הממיר כבה.");
  assert.ok(!/\d{7}/.test(cleanSummary("תחזרו אליי 0507654321 בבקשה, הממיר מצפצף").replace(/\D/g, "")));
  const long = cleanSummary("א".repeat(1000));
  assert.equal([...long].length, SERVICE_SUMMARY_MAX);
  assert.ok(long.endsWith("…"));
  const url = new URL(buildServiceUrl(DEFAULT_SERVICE_CHAT_URL, { persona: "shimshon", summary: "ב".repeat(999) }));
  assert.equal([...url.searchParams.get("summary")!].length, SERVICE_SUMMARY_MAX);
});

test("customer phones: only numbers the customer typed, never the company's", () => {
  assert.deepEqual(findCustomerPhones(["אפשר לחזור אליי 052-123-4567"]), ["0521234567"]);
  assert.deepEqual(findCustomerPhones(["הנייד שלי +972 50 765 4321"]), ["0507654321"]);
  assert.deepEqual(findCustomerPhones(["התקשרתי ל-074-710-74-31 ול-054-895-8108 ולא ענו"]), []);
  assert.deepEqual(findCustomerPhones(["החלטה 75705, מערכת של 10 kWp, 5,040 מ\"ר"]), []);
});

test("fallback detection: clear faults yes, sales / info questions no", () => {
  for (const t of [
    FAULT, "הסוללה לא נטענת מאז אתמול", "יש לי בעיה עם הממיר", "האינוורטר מראה error 35",
    "צריך טכנאי, המפסק קופץ", "אני רוצה לפתוח קריאת שירות", "יש ירידה בייצור של המערכת שלי", "המערכת הפסיקה לעבוד",
  ]) assert.equal(looksLikeServiceIssue(t), true, t);
  for (const t of [
    "כמה עולה מערכת סולארית של 10 קילוואט?", "מה ההבדל בין FULL, SMART ו-BOT?", "חישוב גודל סוללה לגיבוי בהפסקות חשמל",
    "מה קורה אם הממיר לא עובד?", "האם הגיבוי עובד כשאין חשמל?", "יש לי בעיה להבין את ההצעה", "מה כוללת האחריות על המהפך?",
    "שלום", "אשמח להצעת מחיר",
  ]) assert.equal(looksLikeServiceIssue(t), false, t);
});

test("resolveHandoff: model phone is used only if the customer typed it", () => {
  const h = resolveHandoff({
    baseUrl: DEFAULT_SERVICE_CHAT_URL, persona: "shimshon", userText: FAULT, priorUserTexts: [], ref: "r1",
    request: { summary: "תקלה במהפך", customerPhone: "050-111-2222" },
  })!;
  assert.equal(new URL(h.url).searchParams.get("phone"), null);
  assert.equal(h.summary, "תקלה במהפך");
  assert.equal(resolveHandoff({ baseUrl: DEFAULT_SERVICE_CHAT_URL, persona: "igor", userText: "כמה עולה סוללה?", priorUserTexts: [] }), null);
});

/* ---------- persona prompts ---------- */

test("prompts: voice 074-710-74-31 + WhatsApp 054-895-8108 (wa.me/972548958108), office number never given; service rules present", () => {
  for (const spec of Object.values(PERSONA_SPECS)) {
    const p = spec.systemPrompt(NOW());
    assert.match(p, /טלפון 074-710-74-31 – לשיחות קוליות בלבד, המספר הזה אינו בוואטסאפ/, spec.id);
    assert.match(p, /וואטסאפ של החברה: 054-895-8108 \(קישור: https:\/\/wa\.me\/972548958108\)/, spec.id);
    assert.match(p, /לעולם אל תאמר שאין לנו וואטסאפ/, spec.id);
    assert.match(p, /לעולם אל תמסור את מספר המשרד 04-633-4507/, spec.id);
    const waLinks = p.match(/wa\.me\/\d+/g) ?? [];
    assert.ok(waLinks.length > 0 && waLinks.every((l) => l === "wa.me/972548958108"), spec.id);
    assert.ok(!/המספר היחיד שמותר/.test(p), spec.id);
    assert.match(p, /open_service_request/);
    assert.match(p, /שירות טריפל אס/);
    assert.match(p, /אל תבקש ואל תציע לשלוח תמונות/);
    assert.match(p, /במשפט קצר אחד/);
    assert.match(p, /אל תכתוב שנפתחה קריאה/);
    assert.match(p, /שאלת המשך או שאלת מכירה/);
    const note = (spec.tools.open_service_request!.run({ summary: "המהפך מציג תקלה" }, NOW()) as { note: string }).note;
    assert.match(note, /עדיין לא נפתחה קריאת שירות/);
    assert.match(note, /אל תבטיח שיחזרו אליו/);
    assert.match(p, /החישוב לפי החלטות רשות החשמל 75705 ו-75704 \(2027–2031\)\. ט\.ל\.ח\./);
    assert.ok("open_service_request" in spec.tools);
  }
});

/* ---------- HTTP ---------- */

test("model handoff tool → done.handoff with summary, phone from the customer, ref = session id (never the token)", async () => {
  const config = testConfig();
  const { client, calls } = fakeClient([
    { text: "שלום! במה אפשר לעזור?" },
    { toolCalls: [{ name: "open_service_request", args: { summary: "המהפך מציג תקלה והמערכת לא מייצרת מאז הבוקר. טלפון 052-123-4567", customerPhone: "052-123-4567" } }] },
    { text: "מצטער לשמוע. אפשר לפתוח קריאת שירות בכפתור למטה." },
  ]);
  const app = await startApp({ config, createClient: () => client, chatLimiter: unlimited(), now: NOW });
  try {
    const r1 = parseSse(await (await postJson(`${app.base}/api/chat`, { persona: "shimshon", message: "היי, הטלפון שלי 052-123-4567", token: TOKEN })).text());
    const sessionId = r1.at(-1)!.data.sessionId as string;
    assert.equal(r1.at(-1)!.data.handoff, undefined);

    const ev = parseSse(await (await postJson(`${app.base}/api/chat`, { persona: "shimshon", message: FAULT + " מאז הבוקר", token: TOKEN, sessionId })).text());
    assert.equal(ev.filter((e) => e.event === "tool").length, 0, "no calculator card event for the handoff tool");
    const done = ev.at(-1)!;
    assert.equal(done.event, "done");
    assert.equal(done.data.tools, undefined);
    assert.equal(done.data.disclaimer, undefined, "handoff alone does not trigger the regulator disclaimer");
    assert.equal(done.data.handoff.label, "פתיחת קריאת שירות");
    const u = new URL(done.data.handoff.url);
    assert.equal(u.origin + u.pathname, DEFAULT_SERVICE_CHAT_URL);
    assert.equal(u.searchParams.get("source_site"), "triplesolar.co.il");
    assert.equal(u.searchParams.get("bot_name"), "שמשון");
    assert.equal(u.searchParams.get("summary"), "המהפך מציג תקלה והמערכת לא מייצרת מאז הבוקר.");
    assert.equal(u.searchParams.get("phone"), "0521234567");
    assert.equal(u.searchParams.get("ref"), sessionId);
    assert.ok(!done.data.handoff.url.includes(TOKEN));

    // The tool result goes back to the model; the saved session marks the handoff turn.
    assert.match(String(calls[2]!.messages.find((m) => m.role === "tool")!.content), /"ok":true/);
    const saved = JSON.parse(fs.readFileSync(path.join(config.dataDir, "sessions", `${sessionId}.json`), "utf8"));
    assert.equal(saved.messages.at(-1).handoff.summary, u.searchParams.get("summary"));
  } finally { await app.close(); }
});

test("fallback: a clear fault gets the button even if the model skips the tool; sales questions do not", async () => {
  const config = testConfig({}, { SERVICE_CHAT_URL: "https://svc.example/service-chat?env=stg" });
  const { client } = fakeClient(() => ({ text: "מצטער לשמוע, אפשר לפתוח קריאת שירות." }));
  const app = await startApp({ config, createClient: () => client, chatLimiter: unlimited(), now: NOW });
  try {
    const d1 = parseSse(await (await postJson(`${app.base}/api/chat`, { persona: "igor", message: "הסוללה לא נטענת והממיר מצפצף", token: TOKEN })).text()).at(-1)!;
    const u = new URL(d1.data.handoff.url);
    assert.equal(u.origin + u.pathname, "https://svc.example/service-chat");
    assert.equal(u.searchParams.get("env"), "stg");
    assert.equal(u.searchParams.get("source_site"), "triples-storage.co.il");
    assert.equal(u.searchParams.get("bot_name"), "איגור");
    assert.match(u.searchParams.get("summary")!, /הסוללה לא נטענת/);
    assert.equal(u.searchParams.get("phone"), null, "no phone unless the customer gave one");

    const d2 = parseSse(await (await postJson(`${app.base}/api/chat`, { persona: "igor", message: "כמה עולה סוללה לבית?", token: TOKEN })).text()).at(-1)!;
    assert.equal(d2.data.handoff, undefined);
  } finally { await app.close(); }
});

test("GET /api/config exposes the configured service URL; same-origin pages are allowed by CORS", async () => {
  const config = testConfig({}, { SERVICE_CHAT_URL: "https://svc.example/service-chat" });
  const { client } = fakeClient(() => ({ text: "שלום" }));
  const app = await startApp({ config, createClient: () => client, chatLimiter: unlimited(), now: NOW });
  try {
    const j = await (await fetch(`${app.base}/api/config`)).json();
    assert.equal(j.serviceChatUrl, "https://svc.example/service-chat");
    assert.equal(j.serviceName, "שירות טריפל אס");
    assert.equal(j.personas.shimshon.serviceUrl, `https://svc.example/service-chat?source_site=triplesolar.co.il&bot_name=${encodeURIComponent("שמשון")}`);
    assert.equal(j.personas.igor.serviceUrl, `https://svc.example/service-chat?source_site=triples-storage.co.il&bot_name=${encodeURIComponent("איגור")}`);
    assert.ok(!JSON.stringify(j).includes("sk-test"));

    const same = await postJson(`${app.base}/api/chat`, { persona: "igor", message: "שלום", token: TOKEN }, { Origin: app.base });
    assert.equal(same.status, 200);
    assert.equal(same.headers.get("access-control-allow-origin"), app.base);
    await same.text();
    const foreign = await postJson(`${app.base}/api/chat`, { persona: "igor", message: "שלום", token: TOKEN }, { Origin: "https://evil.example" });
    assert.equal(foreign.status, 403);
  } finally { await app.close(); }
});

test("preview pages and the WordPress widgets they load are served; widgets use new-tab links only", async () => {
  const app = await startApp({ now: NOW });
  try {
    const index = await (await fetch(`${app.base}/`)).text();
    assert.match(index, /href="\/preview\/solar\.html"/);
    assert.match(index, /href="\/preview\/storage\.html"/);
    const pages = {
      solar: { js: "/preview/wp/wordpress-solar/assets/js/ts-chat.js", css: "/preview/wp/wordpress-solar/assets/css/ts-chat.css", cfg: /window\.tsChat = \{ api: location\.origin, persona: "shimshon"/ },
      storage: { js: "/preview/wp/wordpress-storage/assets/js/chat-widget.js", css: "/preview/wp/wordpress-storage/assets/css/chat-widget.css", cfg: /window\.TSS_CHAT_CONFIG = \{ api: location\.origin, persona: "igor"/ },
    };
    for (const [name, p] of Object.entries(pages)) {
      const r = await fetch(`${app.base}/preview/${name}.html`);
      assert.equal(r.status, 200, name);
      const html = await r.text();
      assert.match(html, p.cfg);
      assert.ok(!/wpLeadUrl/.test(html), `${name}: preview lead form never posts to WordPress`);
      assert.ok(!/wp-content|railway\.app/.test(html), `${name}: no live-site assets`);
      for (const asset of [p.js, p.css]) assert.equal((await fetch(app.base + asset)).status, 200, asset);
      const js = await (await fetch(app.base + p.js)).text();
      assert.match(js, /target = ["']_blank["']/);
      assert.match(js, /noopener noreferrer/);
      assert.ok(!/<iframe|createElement\(\s*["']iframe/i.test(js), "the service page is never framed");
      assert.match(js, /תקלה \/ שירות/);
      assert.match(js, /שאלה \/ הצעת מחיר/);
      assert.match(js, /פתיחת קריאת שירות/);
    }
    for (const img of ["shimshon-avatar.png", "igor-avatar.png"]) assert.equal((await fetch(`${app.base}/preview/img/${img}`)).status, 200);
  } finally { await app.close(); }
});
