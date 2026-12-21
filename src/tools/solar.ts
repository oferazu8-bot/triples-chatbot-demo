import { z } from "zod";
import { regulatorDisclaimer } from "../disclaimer.js";

/** Same constants as TS_COMMERCIAL_CALC_CONFIG (hybrid-page-2026-12 fab/calc.html). No costs, IRR or ROI. */
export const SOLAR_CONFIG = {
  YIELD_KWH_PER_KWP: 1600,
  DEGRADATION: 0.005,
  PROJECT_YEARS: 25,
  INFLATION: 0,
  M2_PER_KWP: 6,
  DC_AC_RATIO: 1.5,
  /** Regulator tiers, agorot per kWh; upToKw is AC. The last tier is the low-voltage cap. */
  TIERS: [
    { upToKw: 15, rateAgorot: 48.0 },
    { upToKw: 100, rateAgorot: 37.31 },
    { upToKw: 300, rateAgorot: 34.37 },
    { upToKw: 560, rateAgorot: 28.44 },
  ],
  CAP_AC_KW: 560,
  CAP_KWP: 840,
  CAP_ROOF_M2: 5040,
  COMPETITIVE_BASE_AGOROT: 18.18,
  COMPETITIVE_FACTOR: 1.04,
  EXISTING_KW_DEFAULT: 0,
} as const;

export const OVER_CAP_MESSAGE =
  "המערכת חורגת מתקרת האסדרה במתח נמוך (560 kW AC, כ-840 kWp, כ-5,040 מ\"ר). מערכת כזו היא במתח גבוה ונבדקת בנפרד – נשמח לבדוק אותה מול צוות הפרויקטים של טריפל אס.";

export const solarInputSchema = z
  .object({
    roofAreaSqm: z.number().finite().positive().max(1_000_000).optional().describe("שטח גג או קרקע נטו במ\"ר"),
    systemKwp: z.number().finite().positive().max(1_000_000).optional().describe("הספק מערכת DC ב-kWp, אם ידוע"),
    track: z.enum(["tariff", "competitive"]).default("tariff").describe("tariff = מדרגות התעריף של רשות החשמל; competitive = הליך תחרותי"),
  })
  .refine((v) => v.roofAreaSqm != null || v.systemKwp != null, { message: "נדרש roofAreaSqm או systemKwp" });
export type SolarInput = z.input<typeof solarInputSchema>;

export interface SolarOverCap {
  overLowVoltageCap: true;
  roofAreaSqm: number;
  systemKwp: number;
  inverterAcKw: number;
  message: string;
  disclaimer: string;
}
export interface SolarResult {
  overLowVoltageCap: false;
  track: "tariff" | "competitive";
  roofAreaSqm: number;
  systemKwp: number;
  inverterAcKw: number;
  annualKwhYear1: number;
  annualRevenueIlsYear1: number;
  revenue25YearsIls: number;
  effectiveRateAgorot: number;
  disclaimer: string;
}
export interface SolarError { error: string; disclaimer: string }

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Blended tier rate in agorot for `newKw` AC added on top of `existingKw` (same as tieredTariffIls × 100). */
export function tieredRateAgorot(newKw: number, existingKw = 0): number {
  if (newKw <= 0) return 0;
  const top = existingKw + newKw;
  let sum = 0, prevTop = 0;
  for (const t of SOLAR_CONFIG.TIERS) {
    sum += Math.max(0, Math.min(top, t.upToKw) - Math.max(existingKw, prevTop)) * t.rateAgorot;
    prevTop = t.upToKw;
    if (top <= t.upToKw) break;
  }
  return sum / newKw;
}

export function competitiveRateAgorot(): number {
  return SOLAR_CONFIG.COMPETITIVE_BASE_AGOROT * SOLAR_CONFIG.COMPETITIVE_FACTOR;
}

/** Deterministic solar size / production / revenue estimate. Revenue is from selling electricity only. */
export function estimateSolarSystem(raw: unknown, now: Date = new Date()): SolarResult | SolarOverCap | SolarError {
  const disclaimer = regulatorDisclaimer(now);
  const parsed = solarInputSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join("; "), disclaimer };
  const C = SOLAR_CONFIG;
  const { roofAreaSqm, systemKwp, track } = parsed.data;

  const kwp = systemKwp ?? roofAreaSqm! / C.M2_PER_KWP;
  const acKw = kwp / C.DC_AC_RATIO;
  const roofM2 = roofAreaSqm ?? kwp * C.M2_PER_KWP;
  const EPS = 1e-9;
  if (acKw > C.CAP_AC_KW + EPS || kwp > C.CAP_KWP + EPS || roofM2 > C.CAP_ROOF_M2 + EPS) {
    return { overLowVoltageCap: true, roofAreaSqm: Math.round(roofM2), systemKwp: r1(kwp), inverterAcKw: r1(acKw), message: OVER_CAP_MESSAGE, disclaimer };
  }

  const rateAgorot = track === "competitive" ? competitiveRateAgorot() : tieredRateAgorot(acKw, C.EXISTING_KW_DEFAULT);
  const tariffIls = rateAgorot / 100;
  const annualY1 = kwp * C.YIELD_KWH_PER_KWP;
  let sum = 0;
  for (let y = 1; y <= C.PROJECT_YEARS; y++) {
    sum += annualY1 * Math.pow(1 - C.DEGRADATION, y - 1) * tariffIls * Math.pow(1 + C.INFLATION, y - 1);
  }
  return {
    overLowVoltageCap: false,
    track,
    roofAreaSqm: Math.round(roofM2),
    systemKwp: r1(kwp),
    inverterAcKw: r1(acKw),
    annualKwhYear1: Math.round(annualY1),
    annualRevenueIlsYear1: Math.round(annualY1 * tariffIls),
    revenue25YearsIls: Math.round(sum),
    effectiveRateAgorot: r2(rateAgorot),
    disclaimer,
  };
}
