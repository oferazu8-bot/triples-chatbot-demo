import { TIME_ZONE } from "./config.js";

function parts(d: Date): Record<string, string> {
  const out: Record<string, string> = {};
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZoneName: "longOffset",
  });
  for (const p of f.formatToParts(d)) out[p.type] = p.value;
  return out;
}

/** Calendar date in Israel, `YYYY-MM-DD`. */
export function israelDate(d: Date = new Date()): string {
  const p = parts(d);
  return `${p.year}-${p.month}-${p.day}`;
}

/** ISO-8601 timestamp in Israel local time with its UTC offset, e.g. `2026-12-21T22:31:05+02:00`. */
export function israelIsoTime(d: Date = new Date()): string {
  const p = parts(d);
  const off = (p.timeZoneName ?? "GMT").replace("GMT", "") || "+00:00";
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${off}`;
}
