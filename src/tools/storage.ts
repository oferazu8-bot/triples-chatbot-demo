import { z } from "zod";
import { regulatorDisclaimer } from "../disclaimer.js";

/** Same constants and thresholds as tsBackup (calculators.js) + calc-backup.php on triples-storage.co.il. */
export const STORAGE_CONFIG = {
  DOD: 0.9,
  INV_EFF: 0.95,
  MIN_BATTERY_KWH: 5,
  PEAK_MARGIN: 1.3,
  SIMULTANEITY: 0.8,
  MIN_INVERTER_KW: 3,
  ROUND_BATTERY_KWH: 0.5,
  ROUND_INVERTER_KW: 0.5,
  /** [upper kWh (inclusive), text] per תקנה 22ג, תמ"א 1 and Fire & Rescue 10/2026 (NFPA 855, 2026 edition). */
  SAFETY: [
    [10, 'עד 10 קוט"ש: אין חובת דיווח לפי תקנה 22ג.'],
    [20, "מעל 10 קוט\"ש: טופס ב' לרשות הרישוי תוך 45 יום מההקמה."],
    [100, "מעל 20 קוט\"ש: טופס א' 15 ימי עבודה לפני ההתקנה, אישור מהנדס בטיחות, וטופס ב' גם לכבאות. מתקן ליתיום-יון נדרש לעמוד ב-NFPA 855 (מהדורת 2026)."],
    [600, "מעל 100 קוט\"ש: נוסף על כך נדרש אישור כבאות והצלה. פטור מהיתר רק אם הגובה עד 3 מ' והשטח עד 5 מ\"ר."],
    [1e9, 'מעל 600 קוט"ש: מתקן בינוני ומעלה. מחוץ למבנה נדרש היתר; בתוך מבנה אין צורך בהיתר לפי עמדת מינהל התכנון. נדרש אישור כבאות.'],
  ] as ReadonlyArray<readonly [number, string]>,
} as const;

export const STORAGE_NOTE = "הערכה בלבד. הגודל הסופי נקבע בסקר באתר לפי עומסי התנעה, סוג המערכת ודרישות הרישוי.";

const num = z.number().finite();
export const storageInputSchema = z
  .object({
    appliances: z
      .array(
        z.object({
          name: z.string().max(80),
          watts: num.min(0).max(100_000),
          hours: num.min(0).max(24),
          qty: num.min(0).max(1000),
        }),
      )
      .max(50)
      .optional()
      .describe("רשימת מכשירים לגיבוי: הספק בוואט, שעות פעולה ביממה וכמות"),
    dailyKwh: num.positive().max(1_000_000).optional().describe("אנרגיה נדרשת ביממה בקוט\"ש, כשאין רשימת מכשירים"),
    peakKw: num.positive().max(100_000).optional().describe("עומס שיא בקילוואט, יחד עם dailyKwh"),
    targetKwh: num.positive().max(1_000_000).optional().describe("קיבולת אגירה מתוכננת בקוט\"ש לבדיקת ספי רישוי ובטיחות בלבד"),
  })
  .refine(
    (v) => (v.appliances && v.appliances.length > 0) || (v.dailyKwh != null && v.peakKw != null) || v.targetKwh != null,
    { message: "נדרשת רשימת מכשירים, או dailyKwh + peakKw, או targetKwh" },
  );
export type StorageInput = z.infer<typeof storageInputSchema>;

export interface StorageResult {
  energyKwh: number | null;
  peakKw: number | null;
  recommendedBatteryKwh: number | null;
  recommendedInverterKw: number | null;
  safetyAndLicensingNote: string;
  note: string;
  disclaimer: string;
}
export interface StorageError { error: string; disclaimer: string }

const ceilTo = (x: number, step: number) => Math.ceil(x / step - 1e-9) * step;
const r2 = (x: number) => Math.round(x * 100) / 100;

export function safetyNote(batteryKwh: number): string {
  for (const [upTo, text] of STORAGE_CONFIG.SAFETY) if (batteryKwh <= upTo) return text;
  return STORAGE_CONFIG.SAFETY[STORAGE_CONFIG.SAFETY.length - 1]![1];
}

function sizeFrom(energyKwh: number, peakKw: number) {
  const C = STORAGE_CONFIG;
  return {
    battery: Math.max(C.MIN_BATTERY_KWH, ceilTo(energyKwh / (C.DOD * C.INV_EFF), C.ROUND_BATTERY_KWH)),
    inverter: Math.max(C.MIN_INVERTER_KW, ceilTo(peakKw * C.PEAK_MARGIN, C.ROUND_INVERTER_KW)),
  };
}

/** Deterministic backup / storage sizing (tsBackup). Never invents prices or returns. */
export function estimateStorageSystem(raw: unknown, now: Date = new Date()): StorageResult | StorageError {
  const disclaimer = regulatorDisclaimer(now);
  const parsed = storageInputSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join("; "), disclaimer };
  const input = parsed.data;
  const C = STORAGE_CONFIG;

  if (input.appliances && input.appliances.length > 0) {
    let E = 0, S = 0, M = 0;
    for (const it of input.appliances) {
      const w = Math.max(0, it.watts);
      const q = Math.max(0, Math.floor(it.qty));
      const h = Math.min(24, Math.max(0, it.hours));
      if (!q || !w) continue;
      E += w * q * h; S += w * q; M = Math.max(M, w);
    }
    E /= 1000; S /= 1000; M /= 1000;
    if (E <= 0) return { error: "חסרים נתונים – נדרש לפחות מכשיר אחד עם הספק, שעות וכמות.", disclaimer };
    const peak = Math.max(M, S * C.SIMULTANEITY);
    const { battery, inverter } = sizeFrom(E, peak);
    return { energyKwh: r2(E), peakKw: r2(peak), recommendedBatteryKwh: battery, recommendedInverterKw: inverter, safetyAndLicensingNote: safetyNote(battery), note: STORAGE_NOTE, disclaimer };
  }

  if (input.dailyKwh != null && input.peakKw != null) {
    const { battery, inverter } = sizeFrom(input.dailyKwh, input.peakKw);
    return { energyKwh: r2(input.dailyKwh), peakKw: r2(input.peakKw), recommendedBatteryKwh: battery, recommendedInverterKw: inverter, safetyAndLicensingNote: safetyNote(battery), note: STORAGE_NOTE, disclaimer };
  }

  // targetKwh only: licensing / safety classification of a planned capacity, no sizing.
  const target = input.targetKwh!;
  return { energyKwh: null, peakKw: null, recommendedBatteryKwh: r2(target), recommendedInverterKw: null, safetyAndLicensingNote: safetyNote(target), note: STORAGE_NOTE, disclaimer };
}
