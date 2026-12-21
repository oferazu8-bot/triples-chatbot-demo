import crypto from "node:crypto";
import { LIMITS } from "./config.js";

export interface Window { windowMs: number; max: number }

/** In-memory sliding-window limiter keyed by an opaque string (hashed IP + scope). */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private readonly longest: number;
  constructor(private readonly windows: Window[], private readonly clock: () => number = Date.now) {
    this.longest = Math.max(...windows.map((w) => w.windowMs));
  }

  /** Records a hit and returns true if it is within every window. Rejected hits are not counted. */
  hit(key: string): boolean {
    const t = this.clock();
    const arr = (this.hits.get(key) ?? []).filter((x) => t - x < this.longest);
    const ok = this.windows.every((w) => arr.filter((x) => t - x < w.windowMs).length < w.max);
    if (ok) arr.push(t);
    this.hits.set(key, arr);
    if (this.hits.size > 10_000) this.sweep(t);
    return ok;
  }

  private sweep(t: number) {
    for (const [k, v] of this.hits) if (!v.length || t - v[v.length - 1]! >= this.longest) this.hits.delete(k);
  }
}

const MIN = 60_000, DAY = 24 * 60 * MIN;
export const chatLimiter = (clock?: () => number) =>
  new RateLimiter([{ windowMs: MIN, max: LIMITS.chatPerMinute }, { windowMs: DAY, max: LIMITS.chatPerDay }], clock);
export const leadLimiter = (clock?: () => number) =>
  new RateLimiter([{ windowMs: MIN, max: LIMITS.leadsPerMinute }, { windowMs: DAY, max: LIMITS.leadsPerDay }], clock);

export function hashIp(ip: string, salt: string): string {
  return crypto.createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 24);
}

export type MessageCheck = { ok: true; text: string } | { ok: false; error: "empty" | "tooLong" | "invalid" };

/** User message: string, 1..2000 characters after trimming. */
export function checkMessage(raw: unknown): MessageCheck {
  if (typeof raw !== "string") return { ok: false, error: "invalid" };
  const text = raw.replace(/\u0000/g, "").trim();
  if (!text) return { ok: false, error: "empty" };
  if ([...text].length > LIMITS.messageMaxChars) return { ok: false, error: "tooLong" };
  return { ok: true, text };
}

export function turnsExceeded(userTurnsSoFar: number): boolean {
  return userTurnsSoFar >= LIMITS.maxUserTurns;
}

/** Exact-match CORS allowlist (scheme + host + port). */
export function originAllowed(origin: string | undefined, allow: ReadonlySet<string>): boolean {
  return !!origin && allow.has(origin.replace(/\/+$/, ""));
}
