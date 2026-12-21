import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { benPayload, leadSchema, maskPhone, normalizeIsraeliPhone } from "../src/leads.js";
import { postJson, startApp, testConfig } from "./helpers.js";

test("Israeli phone normalization", () => {
  const ok: [string, string][] = [
    ["050-123-4567", "0501234567"],
    ["0501234567", "0501234567"],
    ["+972 50 123 4567", "0501234567"],
    ["972-52-1234567", "0521234567"],
    ["00972 54 765 4321", "0547654321"],
    ["(03) 123-4567", "031234567"],
    ["02-6543210", "026543210"],
    ["04 8123456", "048123456"],
    ["08-9123456", "089123456"],
    ["09.7654321", "097654321"],
    ["074-710-74-31", "0747107431"],
    ["+972 77 1234567", "0771234567"],
  ];
  for (const [raw, want] of ok) assert.equal(normalizeIsraeliPhone(raw), want, raw);
});

test("Israeli phone rejection", () => {
  for (const bad of ["", "12345", "0501234", "05012345678", "01-2345678", "06-1234567", "1-800-123-456", "+1 212 555 0100", "abc0501234567", "050-123-456a", "0000000000"]) {
    assert.equal(normalizeIsraeliPhone(bad), null, bad);
  }
  assert.equal(normalizeIsraeliPhone(501234567 as unknown as string), null);
  assert.equal(maskPhone("0501234567"), "•••567");
});

test("lead schema: name 2..120, persona enum, optional fields", () => {
  const base = { persona: "igor", name: "ישראל ישראלי", phone: "050-1234567" };
  const ok = leadSchema.safeParse(base);
  assert.ok(ok.success);
  assert.equal(ok.data!.phone, "0501234567");
  for (const bad of [
    { ...base, name: "א" }, { ...base, name: "א".repeat(121) }, { ...base, name: "  א  " },
    { ...base, persona: "bob" }, { ...base, phone: "123" }, { ...base, email: "not-an-email" },
    { ...base, pageUrl: "javascript:alert(1)" }, { ...base, sessionId: "nope" },
  ]) assert.equal(leadSchema.safeParse(bad).success, false, JSON.stringify(bad));
  assert.ok(leadSchema.safeParse({ ...base, name: "א".repeat(120), email: "a@b.co", pageUrl: "https://triples-storage.co.il/x", city: "חיפה" }).success);
});

test("POST /api/leads persists to leads.jsonl, no forwarding when unconfigured", async () => {
  const config = testConfig();
  let fetched = 0;
  const app = await startApp({ config, fetch: (async () => { fetched++; return new Response("{}"); }) as typeof fetch });
  try {
    const r = await postJson(`${app.base}/api/leads`, { persona: "shimshon", name: "דנה כהן", phone: "+972-52-1234567", city: "ראשון לציון", notes: "גג רעפים" });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.match(j.id, /^L-/);
    assert.deepEqual(j.forwarded, { ben: false, wp: false });
    assert.equal(fetched, 0);
    const lines = fs.readFileSync(path.join(config.dataDir, "leads.jsonl"), "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
    const saved = JSON.parse(lines[0]!);
    assert.equal(saved.id, j.id);
    assert.equal(saved.phone, "0521234567", "full phone stored");
    assert.equal(saved.persona, "shimshon");
    assert.match(saved.ipHash, /^[0-9a-f]{24}$/);

    const bad = await postJson(`${app.base}/api/leads`, { persona: "shimshon", name: "ד", phone: "123" });
    assert.equal(bad.status, 400);
    assert.deepEqual((await bad.json()).fields.sort(), ["name", "phone"]);
  } finally { await app.close(); }
});

test("forwards to Ben (header + body) and the persona's WordPress webhook", async () => {
  const config = testConfig({
    benIntakeUrl: "https://ben.example/api/ben/intake/storage",
    benIntakeKey: "k".repeat(32),
    wpWebhookStorage: "https://wp.example/storage-hook",
    wpWebhookSolar: "https://wp.example/solar-hook",
  });
  const seen: { url: string; headers: Headers; body: any }[] = [];
  const bg: Promise<unknown>[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  const app = await startApp({ config, fetch: fakeFetch, background: (p) => bg.push(p) });
  try {
    const r = await postJson(`${app.base}/api/leads`, {
      persona: "igor", name: "משה לוי", phone: "054-7654321", email: "m@example.com", city: "חדרה", interest: "אגירה",
      notes: "מפעל", pageUrl: "https://triples-storage.co.il/", summary: "שאל על BTM",
    });
    const j = await r.json();
    await Promise.all(bg);
    assert.deepEqual(j.forwarded, { ben: true, wp: true });
    const ben = seen.find((s) => s.url === config.benIntakeUrl)!;
    assert.equal(ben.headers.get("x-ben-intake-key"), "k".repeat(32));
    assert.deepEqual(ben.body, {
      name: "משה לוי", phone: "0547654321", email: "m@example.com", city: "חדרה", interest: "אגירה",
      message: "מפעל\n\nסיכום שיחה: שאל על BTM", formName: "צ'אט אתר האגירה – איגור", pageUrl: "https://triples-storage.co.il/", source: "אתר",
    });
    const wp = seen.find((s) => s.url.startsWith("https://wp.example"))!;
    assert.equal(wp.url, "https://wp.example/storage-hook", "igor → storage webhook");
    assert.equal(wp.body.leadId, j.id);
    assert.equal(seen.length, 2);
  } finally { await app.close(); }
});

test("Ben failure does not fail the lead", async () => {
  const config = testConfig({ benIntakeUrl: "https://ben.example/x", benIntakeKey: "secret-secret-secret" });
  const app = await startApp({ config, fetch: (async () => { throw new Error("down"); }) as typeof fetch });
  try {
    const r = await postJson(`${app.base}/api/leads`, { persona: "shimshon", name: "רון", phone: "03-1234567" });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).forwarded, { ben: false, wp: false });
  } finally { await app.close(); }
});

test("benPayload for shimshon", () => {
  const p = benPayload({ id: "L-1", createdAt: "", ipHash: "", persona: "shimshon", name: "א ב", phone: "0501234567" });
  assert.equal(p.formName, "צ'אט האתר הסולארי – שמשון");
  assert.equal(p.message, "");
  assert.equal(p.source, "אתר");
});
