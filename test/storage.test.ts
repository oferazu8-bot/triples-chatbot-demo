import { test } from "node:test";
import assert from "node:assert/strict";
import { STORAGE_CONFIG, estimateStorageSystem, safetyNote, type StorageResult } from "../src/tools/storage.js";
import { DISCLAIMER_UNTIL_2026 } from "../src/disclaimer.js";

const NOW = new Date("2026-12-21T10:00:00Z");
const ok = (r: ReturnType<typeof estimateStorageSystem>) => { assert.ok(!("error" in r), JSON.stringify(r)); return r as StorageResult; };

test("constants match calc-backup.php", () => {
  assert.equal(STORAGE_CONFIG.DOD, 0.9);
  assert.equal(STORAGE_CONFIG.INV_EFF, 0.95);
  assert.equal(STORAGE_CONFIG.MIN_BATTERY_KWH, 5);
  assert.equal(STORAGE_CONFIG.PEAK_MARGIN, 1.3);
  assert.equal(STORAGE_CONFIG.SIMULTANEITY, 0.8);
  assert.equal(STORAGE_CONFIG.MIN_INVERTER_KW, 3);
  assert.equal(STORAGE_CONFIG.ROUND_BATTERY_KWH, 0.5);
  assert.equal(STORAGE_CONFIG.ROUND_INVERTER_KW, 0.5);
  assert.deepEqual(STORAGE_CONFIG.SAFETY.map((s) => s[0]), [10, 20, 100, 600, 1e9]);
});

test("small appliance list hits the battery and inverter minimums", () => {
  const r = ok(estimateStorageSystem({ appliances: [
    { name: "מקרר", watts: 150, hours: 24, qty: 1 },
    { name: "תאורה LED", watts: 100, hours: 6, qty: 1 },
  ] }, NOW));
  assert.equal(r.energyKwh, 4.2);
  assert.equal(r.peakKw, 0.2); // max(0.15, 0.25 × 0.8)
  assert.equal(r.recommendedBatteryKwh, 5); // ceil(4.2 / 0.855) = 4.91 → 5 (also the minimum)
  assert.equal(r.recommendedInverterKw, 3); // 0.26 → 0.5 → minimum 3
  assert.equal(r.disclaimer, DISCLAIMER_UNTIL_2026);
  assert.match(r.safetyAndLicensingNote, /^עד 10 קוט"ש/);
});

test("appliance list: simultaneity, rounding to 0.5, qty floor, hours clamp, zero rows ignored", () => {
  const r = ok(estimateStorageSystem({ appliances: [
    { name: "מזגן", watts: 900, hours: 6, qty: 2.7 }, // qty floors to 2
    { name: "מקרר", watts: 150, hours: 24, qty: 1 },
    { name: "כבוי", watts: 0, hours: 5, qty: 3 },
  ] }, NOW));
  assert.equal(r.energyKwh, 14.4);
  assert.equal(r.peakKw, 1.56); // max(0.9, 1.95 × 0.8)
  assert.equal(r.recommendedBatteryKwh, 17); // 14.4 / 0.855 = 16.84 → 17.0
  assert.equal(r.recommendedInverterKw, 3); // 2.028 → 2.5 → min 3
  assert.match(r.safetyAndLicensingNote, /^מעל 10 קוט"ש/);
});

test("direct dailyKwh + peakKw", () => {
  const r = ok(estimateStorageSystem({ dailyKwh: 40, peakKw: 8 }, NOW));
  assert.equal(r.recommendedBatteryKwh, 47); // 46.78 → 47
  assert.equal(r.recommendedInverterKw, 10.5); // 10.4 → 10.5
  assert.match(r.safetyAndLicensingNote, /^מעל 20 קוט"ש.*NFPA 855/);
});

test("all 5 safety / licensing thresholds (inclusive upper bounds)", () => {
  const cases: [number, RegExp][] = [
    [10, /^עד 10 קוט"ש: אין חובת דיווח לפי תקנה 22ג\./],
    [10.5, /^מעל 10 קוט"ש: טופס ב'/],
    [20, /^מעל 10 קוט"ש/],
    [20.5, /^מעל 20 קוט"ש: .*NFPA 855 \(מהדורת 2026\)/],
    [100, /^מעל 20 קוט"ש/],
    [100.5, /^מעל 100 קוט"ש: .*אישור כבאות והצלה/],
    [600, /^מעל 100 קוט"ש/],
    [601, /^מעל 600 קוט"ש: מתקן בינוני ומעלה/],
    [50_000, /^מעל 600 קוט"ש/],
  ];
  for (const [kwh, re] of cases) {
    assert.match(safetyNote(kwh), re, `safetyNote(${kwh})`);
    const r = ok(estimateStorageSystem({ targetKwh: kwh }, NOW));
    assert.match(r.safetyAndLicensingNote, re, `targetKwh ${kwh}`);
    assert.equal(r.recommendedBatteryKwh, kwh);
    assert.equal(r.recommendedInverterKw, null);
  }
});

test("invalid input returns an error, never a guessed number", () => {
  for (const bad of [{}, { dailyKwh: 10 }, { appliances: [] }, { targetKwh: -1 }, { appliances: [{ name: "x", watts: 0, hours: 1, qty: 1 }] }]) {
    const r = estimateStorageSystem(bad, NOW);
    assert.ok("error" in r, JSON.stringify(bad));
    assert.equal(r.disclaimer, DISCLAIMER_UNTIL_2026);
  }
});
