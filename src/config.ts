import path from "node:path";

export type Persona = "igor" | "shimshon";
export const PERSONAS: readonly Persona[] = ["igor", "shimshon"] as const;

export const SERVICE_NAME = "triples-site-chat";
export const TIME_ZONE = "Asia/Jerusalem";
export const COMPANY_PHONE = "074-710-74-31";

export const CHAT_UNAVAILABLE_ERROR =
  "שירות הצ'אט האוטומטי אינו זמין כרגע. אפשר להשאיר פרטים ונציג יחזור אליכם, או להתקשר 074-710-74-31.";

export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  "https://triples-storage-staging-production.up.railway.app",
  "https://triples-storage.co.il",
  "https://www.triples-storage.co.il",
  "https://triplesolar.co.il",
  "https://www.triplesolar.co.il",
  "https://triplesolar-staging-production.up.railway.app",
  "https://primary-production-0c93.up.railway.app",
  "https://solar-light-dark-accents-preview-production.up.railway.app",
  "http://127.0.0.1:8127",
  "http://localhost:8127",
  "http://localhost:8080",
];

export const DEFAULT_SERVICE_CHAT_URL = "https://app.triplesolar.co.il/service-chat";

/** SERVICE_CHAT_URL → absolute http(s) URL without credentials or fragment. Empty / unsafe → the default. */
export function parseServiceChatUrl(raw: string | undefined): string {
  const v = (raw ?? "").trim();
  if (!v) return DEFAULT_SERVICE_CHAT_URL;
  let u: URL;
  try { u = new URL(v); } catch { return DEFAULT_SERVICE_CHAT_URL; }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname || u.username || u.password) return DEFAULT_SERVICE_CHAT_URL;
  u.hash = "";
  return u.href;
}

export const LIMITS = {
  chatPerMinute: 10,
  chatPerDay: 100,
  leadsPerMinute: 5,
  leadsPerDay: 20,
  messageMaxChars: 2000,
  maxUserTurns: 20,
  maxToolSteps: 5,
  forwardTimeoutMs: 8000,
} as const;

export interface Config {
  port: number;
  dataDir: string;
  openaiApiKey: string;
  openaiModel: string;
  chatSwitchOn: boolean;
  ipHashSalt: string;
  allowedOrigins: ReadonlySet<string>;
  benIntakeUrl: string;
  benIntakeKey: string;
  wpWebhookStorage: string;
  wpWebhookSolar: string;
  /** Service page in the בן system (opened in a new tab). Always a safe absolute http(s) URL. */
  serviceChatUrl: string;
}

/** `CHAT_ENABLED` is on unless explicitly false / 0 / off (case-insensitive). */
export function switchOn(raw: string | undefined): boolean {
  if (raw == null) return true;
  return !["false", "0", "off"].includes(raw.trim().toLowerCase());
}

export function parseOrigins(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT) || 8080,
    dataDir: path.resolve(env.DATA_DIR || "./data"),
    openaiApiKey: (env.OPENAI_API_KEY ?? "").trim(),
    openaiModel: (env.OPENAI_MODEL ?? "").trim() || "gpt-4.1",
    chatSwitchOn: switchOn(env.CHAT_ENABLED),
    ipHashSalt: env.IP_HASH_SALT ?? "",
    allowedOrigins: new Set([...DEFAULT_ALLOWED_ORIGINS, ...parseOrigins(env.ALLOWED_ORIGINS)]),
    benIntakeUrl: (env.BEN_INTAKE_URL ?? "").trim(),
    benIntakeKey: (env.BEN_INTAKE_KEY ?? "").trim(),
    wpWebhookStorage: (env.WP_LEAD_WEBHOOK_STORAGE ?? "").trim(),
    wpWebhookSolar: (env.WP_LEAD_WEBHOOK_SOLAR ?? "").trim(),
    serviceChatUrl: parseServiceChatUrl(env.SERVICE_CHAT_URL),
  };
}

/** Chat works only when the kill switch is on AND an OpenAI key is configured. */
export function chatEnabled(c: Config): boolean {
  return c.chatSwitchOn && c.openaiApiKey.length > 0;
}
