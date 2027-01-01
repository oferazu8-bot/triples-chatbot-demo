import { COMPANY_PHONE, DEFAULT_SERVICE_CHAT_URL, parseServiceChatUrl, type Persona } from "./config.js";
import { normalizeIsraeliPhone } from "./leads.js";

/** Customer-facing name of the single service page in the בן system. */
export const SERVICE_NAME_HE = "שירות טריפל אס";
export { DEFAULT_SERVICE_CHAT_URL, parseServiceChatUrl };
export const SERVICE_SUMMARY_MAX = 300;
/** Mid-conversation handoff button. */
export const SERVICE_BUTTON_LABEL = "פתיחת קריאת שירות";

/** Public widget config: the configured service page plus the ready opening-bubble link per persona. */
export function publicServiceConfig(baseUrl: string) {
  const personas = Object.fromEntries(
    (Object.keys(SERVICE_SOURCE) as Persona[]).map((p) => [p, { ...SERVICE_SOURCE[p], serviceUrl: buildServiceUrl(baseUrl, { persona: p }) }]),
  ) as Record<Persona, { sourceSite: string; botName: string; serviceUrl: string }>;
  return { serviceChatUrl: parseServiceChatUrl(baseUrl), serviceName: SERVICE_NAME_HE, buttonLabel: SERVICE_BUTTON_LABEL, personas };
}

/** Query-string identity of each bot on the service page. */
export const SERVICE_SOURCE: Record<Persona, { sourceSite: string; botName: string }> = {
  igor: { sourceSite: "triples-storage.co.il", botName: "איגור" },
  shimshon: { sourceSite: "triplesolar.co.il", botName: "שמשון" },
};

/** Company numbers (voice line, WhatsApp, office) that are never treated as a customer phone. */
const COMPANY_NUMBERS = new Set([COMPANY_PHONE, "054-895-8108", "04-633-4507"].map((p) => p.replace(/\D/g, "")));

export interface ServiceLinkParams {
  persona: Persona;
  summary?: string;
  ref?: string;
  phone?: string;
}

/** Builds the service-page link. Query params already in the base URL are kept; ours replace same-named ones. */
export function buildServiceUrl(base: string, p: ServiceLinkParams): string {
  const u = new URL(parseServiceChatUrl(base));
  const src = SERVICE_SOURCE[p.persona];
  const set = (k: string, v: string | undefined) => { u.searchParams.delete(k); if (v) u.searchParams.set(k, v); };
  set("source_site", src.sourceSite);
  set("bot_name", src.botName);
  // Only add optional keys when we have a value (a base-URL value for them is left alone otherwise).
  const summary = p.summary ? cleanSummary(p.summary) : "";
  if (summary) set("summary", summary);
  if (p.ref) set("ref", p.ref);
  const phone = p.phone ? normalizeIsraeliPhone(p.phone) : null;
  if (phone && !COMPANY_NUMBERS.has(phone)) set("phone", phone);
  return u.href;
}

/** Israeli-phone-looking runs: optional +972/00972, then digits with spaces, dashes, dots or parentheses. */
const PHONE_CANDIDATE_RE = /(?:\+|00)?(?:972[\s\-.]?)?\(?0?\d(?:[\s\-.()]?\d){6,11}/g;

/** Customer phone numbers found in the given (user-written) texts, normalized, company numbers excluded. */
export function findCustomerPhones(texts: string[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    for (const m of t.match(PHONE_CANDIDATE_RE) ?? []) {
      const p = normalizeIsraeliPhone(m.trim());
      if (p && !COMPANY_NUMBERS.has(p) && !out.includes(p)) out.push(p);
    }
  }
  return out;
}

function stripPhones(text: string): string {
  return text.replace(PHONE_CANDIDATE_RE, (m) => (normalizeIsraeliPhone(m.trim()) ? "" : m));
}

/** Plain single-line text, phone numbers removed, at most SERVICE_SUMMARY_MAX characters (code points). */
export function cleanSummary(raw: string): string {
  let s = stripPhones(String(raw))
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\*\*/g, "")
    .replace(/\s*(?:טלפון|טל['׳]?|מספר(?: טלפון)?|נייד)\s*[:：-]?\s*(?=[,.;]|$)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/[,;:\s]+$/, "")
    .trim();
  const chars = [...s];
  if (chars.length > SERVICE_SUMMARY_MAX) s = chars.slice(0, SERVICE_SUMMARY_MAX - 1).join("").trimEnd() + "…";
  return s;
}

/* ---------- Fallback detection (used only when the model did not call the handoff tool) ---------- */

// Phrases that on their own describe a fault or a service need with an existing system.
const STRONG = [
  /קריאת\s*שירות/, /(?:צריך|צריכים|לשלוח|להזמין|שיגיע|שיבוא)\s+טכנאי/, /טכנאי\s+שירות/,
  /(?:הפסיק|הפסיקה|הפסיקו)\s+(?:לעבוד|לייצר|להיטען|לפרוק)/,
  /קוד\s+(?:שגיאה|תקלה)/, /הודעת\s+(?:שגיאה|תקלה)/, /(?:מציג|מציגה|מראה|מהבהב|מהבהבת|הופיעה|קפצה)\s+(?:\S+\s+)?(?:תקלה|שגיאה|התראה|error|fault|alarm)/i,
  /נורה\s+אדומה/, /(?:התקלקל|התקלקלה|נשרף|נשרפה|מעלה\s+עשן|ריח\s+שרוף)/, /(?:המפסק|הפחת|הממסר)\s+(?:קופץ|קפץ|נופל|נפל)/,
];
// Symptoms that count only for the customer's own equipment and outside hypothetical questions.
const SYMPTOM = [
  /לא\s+(?:מייצר|מייצרת|מייצרים|עובד|עובדת|עובדים|נטען|נטענת|נטענות|פורק|פורקת|מתחבר|מתחברת|מגיב|מגיבה|נדלק|נדלקת)/,
  /אין\s+ייצור/, /ירידה\s+(?:חדה\s+)?ב(?:ייצור|תפוקה)/,
];
// Generic fault words count only next to a piece of equipment ("בעיה עם הממיר", not "בעיה להבין את ההצעה").
const FAULT_WORD = /(?:תקלה|תקלות|שגיאה|בעיה|בעיות|fault|error|alarm)/i;
const MINE = /(?:יש\s+לי|יש\s+לנו|אצלי|אצלנו|שלי|שלנו|שהתקנתם|התקנתם\s+לי)/;
const EQUIPMENT = /(?:המהפך|הממיר|האינוורטר|הסוללה|הסוללות|הפאנלים|הפנלים|המערכת|המונה|האפליקציה|המצבר)/;
const HYPOTHETICAL = /(?:^|\s)(?:אם|האם|במקרה\s+ש|מה\s+קורה|מה\s+יקרה|כמה\s+זמן|איך)\s/;

/** Conservative keyword check for a clear fault / service message (Hebrew + common English inverter words). */
export function looksLikeServiceIssue(text: string): boolean {
  const t = ` ${text.replace(/\s+/g, " ")} `;
  if (STRONG.some((re) => re.test(t))) return true;
  if (HYPOTHETICAL.test(t)) return false;
  if (SYMPTOM.some((re) => re.test(t)) && (EQUIPMENT.test(t) || MINE.test(t))) return true;
  return FAULT_WORD.test(t) && EQUIPMENT.test(t);
}

export interface ResolvedHandoff { url: string; summary: string; phone?: string }

/** Final handoff for a reply: the model's tool request (cleaned), else the keyword fallback; null when neither applies.
 *  The phone comes only from numbers the customer typed; a model-supplied phone is used only if the customer wrote it. */
export function resolveHandoff(opts: {
  baseUrl: string;
  persona: Persona;
  request?: { summary: string; customerPhone?: string };
  userText: string;
  priorUserTexts: string[];
  ref?: string;
}): ResolvedHandoff | null {
  let summary = opts.request ? cleanSummary(opts.request.summary) : "";
  if (!summary) {
    if (!opts.request && !looksLikeServiceIssue(opts.userText)) return null;
    summary = fallbackSummary(opts.persona, opts.userText);
  }
  const typed = findCustomerPhones([...opts.priorUserTexts, opts.userText]);
  const asked = opts.request?.customerPhone ? normalizeIsraeliPhone(opts.request.customerPhone) : null;
  const phone = asked && typed.includes(asked) ? asked : typed.at(-1);
  const url = buildServiceUrl(opts.baseUrl, { persona: opts.persona, summary, ...(opts.ref ? { ref: opts.ref } : {}), ...(phone ? { phone } : {}) });
  return { url, summary, ...(phone ? { phone } : {}) };
}

/** Summary used when the model did not supply one: the customer's own words, tidied and capped. */
export function fallbackSummary(persona: Persona, userText: string): string {
  const who = persona === "igor" ? "מערכת אגירה" : "מערכת סולארית";
  return cleanSummary(`פנייה בנושא תקלה / שירות (${who}): ${userText}`);
}
