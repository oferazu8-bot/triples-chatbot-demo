import { test } from "node:test";
import assert from "node:assert/strict";
import { DISCLAIMER_FROM_2027, DISCLAIMER_UNTIL_2026, disclaimerInstruction, needsDisclaimer, regulatorDisclaimer } from "../src/disclaimer.js";
import { israelDate, israelIsoTime } from "../src/time.js";

test("exact wording", () => {
  assert.equal(DISCLAIMER_UNTIL_2026, "החישוב לפי אמות המידה והתעריפים של רשות החשמל עד 2026. ט.ל.ח.");
  assert.equal(DISCLAIMER_FROM_2027, "החישוב לפי החלטות רשות החשמל 75705 ו-75704 (2027–2031). ט.ל.ח.");
});

test("2026-12-30 (Israel) → until-2026 wording", () => {
  assert.equal(regulatorDisclaimer(new Date("2026-12-30T12:00:00+02:00")), DISCLAIMER_UNTIL_2026);
  assert.equal(regulatorDisclaimer(new Date("2026-12-30T23:59:59+02:00")), DISCLAIMER_UNTIL_2026);
});

test("2026-12-31 (Israel) onward → 75705 / 75704 wording", () => {
  assert.equal(regulatorDisclaimer(new Date("2026-12-31T00:00:00+02:00")), DISCLAIMER_FROM_2027);
  assert.equal(regulatorDisclaimer(new Date("2027-06-01T12:00:00+03:00")), DISCLAIMER_FROM_2027);
});

test("switch is on Israel time, not UTC", () => {
  // 22:30 UTC on 30.12 is already 00:30 on 31.12 in Israel.
  const t = new Date("2026-12-30T22:30:00Z");
  assert.equal(israelDate(t), "2026-12-31");
  assert.equal(regulatorDisclaimer(t), DISCLAIMER_FROM_2027);
  assert.equal(israelIsoTime(t), "2026-12-31T00:30:00+02:00");
});

test("needed when the reply has a digit or a calculator ran", () => {
  assert.equal(needsDisclaimer("שלום, במה אפשר לעזור?", false), false);
  assert.equal(needsDisclaimer("מערכת של 10 kWp", false), true);
  assert.equal(needsDisclaimer("ראו את התוצאה", true), true);
  assert.match(disclaimerInstruction(new Date("2026-12-31T10:00:00+02:00")), /75705 ו-75704/);
});
