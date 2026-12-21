import crypto from "node:crypto";
import { z } from "zod";
import { LIMITS, PERSONAS, type Config, type Persona } from "./config.js";

/** Normalizes Israeli phone numbers to local digits: +972 / 00972 / 972 → 0, strips separators.
 *  Accepts mobile 05X-XXXXXXX, 07X-XXXXXXX (VoIP / 074 etc.) and landlines 02/03/04/08/09-XXXXXXX. Returns null otherwise. */
export function normalizeIsraeliPhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!/^[\d\s+()\-.]{7,25}$/.test(raw.trim())) return null;
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("972")) d = "0" + d.slice(3);
  if (d.startsWith("00")) return null;
  if (/^05\d{8}$/.test(d) || /^07\d{8}$/.test(d) || /^0[23489]\d{7}$/.test(d)) return d;
  return null;
}

export function maskPhone(p: string): string {
  return p ? `•••${p.slice(-3)}` : "";
}

const opt = (max: number) => z.string().trim().max(max).optional();
export const leadSchema = z.object({
  persona: z.enum(PERSONAS as [Persona, ...Persona[]]),
  name: z.string().trim().min(2).max(120),
  phone: z.string().transform((v, ctx) => {
    const p = normalizeIsraeliPhone(v);
    if (!p) { ctx.addIssue({ code: "custom", message: "invalid phone" }); return z.NEVER; }
    return p;
  }),
  email: z.union([z.literal(""), z.email().max(160)]).optional(),
  city: opt(80),
  interest: opt(120),
  notes: opt(LIMITS.messageMaxChars),
  pageUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(1000)]).optional(),
  sessionId: z.string().uuid().optional(),
  summary: opt(4000),
});
export type LeadInput = z.infer<typeof leadSchema>;

export interface LeadRecord extends LeadInput {
  id: string;
  createdAt: string;
  ipHash: string;
}

export const FORM_NAME: Record<Persona, string> = {
  igor: "צ'אט אתר האגירה – איגור",
  shimshon: "צ'אט האתר הסולארי – שמשון",
};

export function newLeadId(now = new Date()): string {
  return `L-${now.getTime().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
}

/** Body expected by ben-sales-intake.js (aliases: name, phone, email, city, interest, message, formName, pageUrl). */
export function benPayload(l: LeadRecord) {
  const message = [l.notes, l.summary ? `סיכום שיחה: ${l.summary}` : ""].filter(Boolean).join("\n\n");
  return {
    name: l.name,
    phone: l.phone,
    email: l.email ?? "",
    city: l.city ?? "",
    interest: l.interest ?? "",
    message,
    formName: FORM_NAME[l.persona],
    pageUrl: l.pageUrl ?? "",
    source: "אתר",
  };
}

export type FetchFn = typeof fetch;

async function post(fetchFn: FetchFn, url: string, body: unknown, headers: Record<string, string> = {}): Promise<boolean> {
  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(LIMITS.forwardTimeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function wpWebhookFor(c: Config, persona: Persona): string {
  return persona === "igor" ? c.wpWebhookStorage : c.wpWebhookSolar;
}

/** Ben is awaited (8s timeout) so the response reports whether Ben accepted the lead.
 *  The WordPress webhook is fire-and-forget (8s timeout); `wp` = dispatched. Failures never fail the lead. */
export async function forwardLead(c: Config, lead: LeadRecord, fetchFn: FetchFn, background: (p: Promise<unknown>) => void) {
  const forwarded = { ben: false, wp: false };
  const payload = benPayload(lead);
  const wpUrl = wpWebhookFor(c, lead.persona);
  if (wpUrl) {
    forwarded.wp = true;
    background(
      post(fetchFn, wpUrl, { ...payload, persona: lead.persona, leadId: lead.id, sessionId: lead.sessionId ?? "" }).then((ok) => {
        if (!ok) console.warn(`[lead ${lead.id}] WordPress webhook forward failed`);
      }),
    );
  }
  if (c.benIntakeUrl && c.benIntakeKey) {
    forwarded.ben = await post(fetchFn, c.benIntakeUrl, payload, { "X-Ben-Intake-Key": c.benIntakeKey });
    if (!forwarded.ben) console.warn(`[lead ${lead.id}] Ben intake forward failed`);
  }
  return forwarded;
}
