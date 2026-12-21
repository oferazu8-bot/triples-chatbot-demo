import { test } from "node:test";
import assert from "node:assert/strict";
import { SOLAR_CONFIG, estimateSolarSystem, tieredRateAgorot, type SolarOverCap, type SolarResult } from "../src/tools/solar.js";
import { DISCLAIMER_FROM_2027, DISCLAIMER_UNTIL_2026 } from "../src/disclaimer.js";

const NOW = new Date("2026-12-21T10:00:00Z");
const ok = (r: ReturnType<typeof estimateSolarSystem>) => {
  assert.ok(!("error" in r) && r.overLowVoltageCap === false, JSON.stringify(r));
  return r as SolarResult;
};
const over = (r: ReturnType<typeof estimateSolarSystem>) => {
  assert.ok(!("error" in r) && r.overLowVoltageCap === true, JSON.stringify(r));
  return r as SolarOverCap;
};
const sum25 = (y1: number) => { let s = 0; for (let y = 0; y < 25; y++) s += y1 * 0.995 ** y; return s; };

test("constants match TS_COMMERCIAL_CALC_CONFIG", () => {
  assert.equal(SOLAR_CONFIG.YIELD_KWH_PER_KWP, 1600);
  assert.equal(SOLAR_CONFIG.DEGRADATION, 0.005);
  assert.equal(SOLAR_CONFIG.PROJECT_YEARS, 25);
  assert.equal(SOLAR_CONFIG.M2_PER_KWP, 6);
  assert.equal(SOLAR_CONFIG.DC_AC_RATIO, 1.5);
  assert.equal(SOLAR_CONFIG.CAP_AC_KW, 560);
  assert.equal(SOLAR_CONFIG.CAP_KWP, 840);
  assert.equal(SOLAR_CONFIG.CAP_ROOF_M2, 5040);
  assert.deepEqual(SOLAR_CONFIG.TIERS.map((t) => [t.upToKw, t.rateAgorot]), [[15, 48], [100, 37.31], [300, 34.37], [560, 28.44]]);
});

test("residential roof (60 m²) – first tier 48.00 ag", () => {
  const r = ok(estimateSolarSystem({ roofAreaSqm: 60 }, NOW));
  assert.equal(r.systemKwp, 10);
  assert.equal(r.inverterAcKw, 6.7);
  assert.equal(r.roofAreaSqm, 60);
  assert.equal(r.annualKwhYear1, 16000);
  assert.equal(r.effectiveRateAgorot, 48);
  assert.equal(r.annualRevenueIlsYear1, 7680);
  assert.equal(r.revenue25YearsIls, Math.round(sum25(7680)));
  assert.equal(r.track, "tariff");
  assert.equal(r.disclaimer, DISCLAIMER_UNTIL_2026);
});

test("commercial 300 kWp (200 kW AC) – blended tiers", () => {
  const r = ok(estimateSolarSystem({ systemKwp: 300 }, NOW));
  const blended = (15 * 48 + 85 * 37.31 + 100 * 34.37) / 200; // 36.64175
  assert.equal(r.inverterAcKw, 200);
  assert.equal(r.roofAreaSqm, 1800);
  assert.equal(r.annualKwhYear1, 480000);
  assert.equal(r.effectiveRateAgorot, 36.64);
  assert.equal(r.annualRevenueIlsYear1, Math.round(480000 * blended / 100));
  assert.equal(r.revenue25YearsIls, Math.round(sum25(480000 * blended / 100)));
});

test("tier boundaries: 15 kW AC is all first tier, 100 kW AC blends two tiers", () => {
  assert.equal(tieredRateAgorot(15), 48);
  assert.ok(Math.abs(tieredRateAgorot(100) - (15 * 48 + 85 * 37.31) / 100) < 1e-9);
  assert.equal(ok(estimateSolarSystem({ systemKwp: 22.5 }, NOW)).effectiveRateAgorot, 48);
});

test("exactly at the cap (5,040 m² = 840 kWp = 560 kW AC) is still calculated", () => {
  const r = ok(estimateSolarSystem({ roofAreaSqm: 5040 }, NOW));
  assert.equal(r.systemKwp, 840);
  assert.equal(r.inverterAcKw, 560);
  assert.equal(r.effectiveRateAgorot, Math.round((15 * 48 + 85 * 37.31 + 200 * 34.37 + 260 * 28.44) / 560 * 100) / 100);
});

test("over the 560 kW AC low-voltage cap → high-voltage message, no revenue", () => {
  for (const input of [{ roofAreaSqm: 5041 }, { systemKwp: 841 }, { systemKwp: 800, roofAreaSqm: 6000 }]) {
    const r = over(estimateSolarSystem(input, NOW));
    assert.match(r.message, /מתח גבוה/);
    assert.equal(r.disclaimer, DISCLAIMER_UNTIL_2026);
    assert.ok(!("annualRevenueIlsYear1" in r));
  }
});

test("competitive track uses 18.18 × 1.04", () => {
  const r = ok(estimateSolarSystem({ systemKwp: 100, track: "competitive" }, NOW));
  assert.equal(r.effectiveRateAgorot, 18.91);
  assert.equal(r.annualRevenueIlsYear1, Math.round(160000 * 0.189072));
});

test("disclaimer follows the date; invalid input is an error", () => {
  assert.equal(ok(estimateSolarSystem({ systemKwp: 10 }, new Date("2027-01-05T10:00:00Z"))).disclaimer, DISCLAIMER_FROM_2027);
  assert.ok("error" in estimateSolarSystem({}, NOW));
  assert.ok("error" in estimateSolarSystem({ roofAreaSqm: -5 }, NOW));
  assert.ok("error" in estimateSolarSystem({ systemKwp: 10, track: "bot" }, NOW));
});
