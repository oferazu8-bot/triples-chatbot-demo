import { israelDate } from "./time.js";

export const DISCLAIMER_UNTIL_2026 = "החישוב לפי אמות המידה והתעריפים של רשות החשמל עד 2026. ט.ל.ח.";
export const DISCLAIMER_FROM_2027 = "החישוב לפי החלטות רשות החשמל 75705 ו-75704 (2027–2031). ט.ל.ח.";
/** First Israel calendar day on which the 2027–2031 wording applies. */
export const DISCLAIMER_SWITCH_DATE = "2026-12-31";

/** Date-aware regulator disclaimer, evaluated on the Israel (Asia/Jerusalem) calendar date. */
export function regulatorDisclaimer(now: Date = new Date()): string {
  return israelDate(now) >= DISCLAIMER_SWITCH_DATE ? DISCLAIMER_FROM_2027 : DISCLAIMER_UNTIL_2026;
}

/** The disclaimer is attached when the reply contains any digit or a calculator tool ran. */
export function needsDisclaimer(replyText: string, usedCalculator: boolean): boolean {
  return usedCalculator || /\d/.test(replyText);
}

export function disclaimerInstruction(now: Date = new Date()): string {
  return `כל תשובה שמכילה מספר כלשהו, או שהתבססה על כלי חישוב, מסתיימת בשורה נפרדת בדיוק בנוסח: "${regulatorDisclaimer(now)}"`;
}
