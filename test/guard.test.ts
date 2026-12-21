import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_UNAVAILABLE_ERROR, DEFAULT_ALLOWED_ORIGINS, loadConfig, switchOn } from "../src/config.js";
import { RateLimiter, chatLimiter, checkMessage, leadLimiter, originAllowed } from "../src/guard.js";
import { TOKEN, fakeClient, parseSse, postJson, startApp, testConfig, unlimited } from "./helpers.js";

const MIN = 60_000, DAY = 86_400_000;

test("chat limiter: 10 / minute and 100 / day per key", () => {
  let t = 0;
  const rl = chatLimiter(() => t);
  for (let i = 0; i < 10; i++) assert.equal(rl.hit("ip"), true);
  assert.equal(rl.hit("ip"), false, "11th in the same minute");
  assert.equal(rl.hit("other-ip"), true, "keys are independent");
  let accepted = 10;
  while (accepted < 100) { t += MIN; for (let i = 0; i < 10 && accepted < 100; i++) { assert.equal(rl.hit("ip"), true); accepted++; } }
  t += MIN;
  assert.equal(rl.hit("ip"), false, "101st in the same day");
  t += DAY;
  assert.equal(rl.hit("ip"), true, "a day later it resets");
});

test("lead limiter: 5 / minute and 20 / day", () => {
  let t = 0;
  const rl = leadLimiter(() => t);
  for (let i = 0; i < 5; i++) assert.equal(rl.hit("ip"), true);
  assert.equal(rl.hit("ip"), false);
  for (let m = 1; m < 4; m++) { t += MIN; for (let i = 0; i < 5; i++) assert.equal(rl.hit("ip"), true); }
  t += MIN;
  assert.equal(rl.hit("ip"), false, "21st lead in a day");
});

test("rejected hits do not consume quota", () => {
  let t = 0;
  const rl = new RateLimiter([{ windowMs: 1000, max: 1 }], () => t);
  assert.equal(rl.hit("k"), true);
  for (let i = 0; i < 5; i++) assert.equal(rl.hit("k"), false);
  t = 1000;
  assert.equal(rl.hit("k"), true);
});

test("message validation: 1..2000 chars", () => {
  assert.deepEqual(checkMessage("  שלום  "), { ok: true, text: "שלום" });
  assert.deepEqual(checkMessage("   "), { ok: false, error: "empty" });
  assert.deepEqual(checkMessage(42), { ok: false, error: "invalid" });
  assert.equal(checkMessage("א".repeat(2000)).ok, true);
  assert.deepEqual(checkMessage("א".repeat(2001)), { ok: false, error: "tooLong" });
});

test("kill switch parsing", () => {
  for (const v of ["false", "0", "off", "OFF", " False "]) assert.equal(switchOn(v), false, v);
  for (const v of [undefined, "true", "1", "on"]) assert.equal(switchOn(v), true, String(v));
});

test("CORS allowlist + ALLOWED_ORIGINS", () => {
  const c = loadConfig({ ALLOWED_ORIGINS: "https://extra.example.com, https://two.example.com/" });
  for (const o of DEFAULT_ALLOWED_ORIGINS) assert.equal(originAllowed(o, c.allowedOrigins), true, o);
  assert.equal(DEFAULT_ALLOWED_ORIGINS.length, 11);
  assert.equal(originAllowed("https://extra.example.com", c.allowedOrigins), true);
  assert.equal(originAllowed("https://two.example.com", c.allowedOrigins), true);
  for (const o of ["https://evil.example.com", "http://triplesolar.co.il", "https://triplesolar.co.il.evil.com", "http://localhost:3000", undefined]) {
    assert.equal(originAllowed(o, c.allowedOrigins), false, String(o));
  }
});

test("HTTP: /health is 200 without OPENAI_API_KEY", async () => {
  const app = await startApp({ config: testConfig({ openaiApiKey: "" }) });
  try {
    const r = await fetch(`${app.base}/health`);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.service, "triples-site-chat");
    assert.equal(j.chatEnabled, false);
    assert.equal(j.openaiConfigured, false);
    assert.equal(j.model, "gpt-4.1");
    assert.deepEqual(j.personas, ["igor", "shimshon"]);
    assert.match(j.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+0[23]:00$/);
  } finally { await app.close(); }
});

test("HTTP: kill switch and missing key → 503 with the exact Hebrew error", async () => {
  for (const config of [testConfig({ chatSwitchOn: false }), testConfig({ openaiApiKey: "" }), testConfig({}, { CHAT_ENABLED: "off" })]) {
    const app = await startApp({ config });
    try {
      const r = await postJson(`${app.base}/api/chat`, { persona: "igor", message: "שלום", token: TOKEN });
      assert.equal(r.status, 503);
      assert.deepEqual(await r.json(), { error: CHAT_UNAVAILABLE_ERROR });
      const h = await (await fetch(`${app.base}/health`)).json();
      assert.equal(h.chatEnabled, false);
    } finally { await app.close(); }
  }
});

test("HTTP: chat rate limit → 429 on the 11th request in a minute", async () => {
  const app = await startApp({ config: testConfig({ chatSwitchOn: false }) });
  try {
    for (let i = 0; i < 10; i++) assert.equal((await postJson(`${app.base}/api/chat`, {})).status, 503);
    assert.equal((await postJson(`${app.base}/api/chat`, {})).status, 429);
  } finally { await app.close(); }
});

test("HTTP: lead rate limit → 429 on the 6th request in a minute", async () => {
  const app = await startApp();
  try {
    for (let i = 0; i < 5; i++) assert.equal((await postJson(`${app.base}/api/leads`, {})).status, 400);
    assert.equal((await postJson(`${app.base}/api/leads`, {})).status, 429);
  } finally { await app.close(); }
});

test("HTTP: message too long → 413, empty → 400, bad persona / token → 400", async () => {
  const { client } = fakeClient([{ text: "שלום" }]);
  const app = await startApp({ createClient: () => client, chatLimiter: unlimited() });
  try {
    assert.equal((await postJson(`${app.base}/api/chat`, { persona: "igor", message: "x".repeat(2001), token: TOKEN })).status, 413);
    assert.equal((await postJson(`${app.base}/api/chat`, { persona: "igor", message: " ", token: TOKEN })).status, 400);
    assert.equal((await postJson(`${app.base}/api/chat`, { persona: "bob", message: "hi", token: TOKEN })).status, 400);
    assert.equal((await postJson(`${app.base}/api/chat`, { persona: "igor", message: "hi", token: "short" })).status, 400);
    assert.equal((await postJson(`${app.base}/api/chat`, { persona: "igor", message: "hi" })).status, 400);
    const big = await fetch(`${app.base}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad json" });
    assert.equal(big.status, 400);
  } finally { await app.close(); }
});

test("HTTP: max 20 user turns per session", async () => {
  const { client } = fakeClient(() => ({ text: "תשובה" }));
  const app = await startApp({ createClient: () => client, chatLimiter: unlimited() });
  try {
    let sessionId: string | undefined;
    for (let i = 1; i <= 20; i++) {
      const r = await postJson(`${app.base}/api/chat`, { persona: "shimshon", message: `שאלה ${i}`, token: TOKEN, sessionId });
      assert.equal(r.status, 200, `turn ${i}`);
      const done = parseSse(await r.text()).find((e) => e.event === "done");
      assert.ok(done, `turn ${i} done`);
      assert.equal(done.data.turnsLeft, 20 - i);
      sessionId = done.data.sessionId;
    }
    const r = await postJson(`${app.base}/api/chat`, { persona: "shimshon", message: "עוד אחת", token: TOKEN, sessionId });
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /מספר ההודעות המרבי/);
  } finally { await app.close(); }
});

test("HTTP: CORS – allowed origin gets headers, foreign origin is refused", async () => {
  const app = await startApp({ config: testConfig({ chatSwitchOn: false }) });
  try {
    const good = "https://triplesolar.co.il";
    const pre = await fetch(`${app.base}/api/chat`, { method: "OPTIONS", headers: { Origin: good, "Access-Control-Request-Method": "POST" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), good);
    const r = await postJson(`${app.base}/api/chat`, {}, { Origin: good });
    assert.equal(r.headers.get("access-control-allow-origin"), good);

    const evil = "https://evil.example.com";
    const pre2 = await fetch(`${app.base}/api/chat`, { method: "OPTIONS", headers: { Origin: evil, "Access-Control-Request-Method": "POST" } });
    assert.equal(pre2.status, 403);
    assert.equal(pre2.headers.get("access-control-allow-origin"), null);
    const r2 = await postJson(`${app.base}/api/leads`, {}, { Origin: evil });
    assert.equal(r2.status, 403);
    assert.equal(r2.headers.get("access-control-allow-origin"), null);
    // health stays readable (no CORS header for foreign origins)
    const h = await fetch(`${app.base}/health`, { headers: { Origin: evil } });
    assert.equal(h.status, 200);
    assert.equal(h.headers.get("access-control-allow-origin"), null);
  } finally { await app.close(); }
});
