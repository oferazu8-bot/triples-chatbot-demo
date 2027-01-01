import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Persona } from "./config.js";

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
  at: string;
  /** Assistant turns that offered the «פתיחת קריאת שירות» button (summary only; never the token). */
  handoff?: { summary: string };
}
export interface Session {
  id: string;
  persona: Persona;
  tokenHash: string;
  createdAt: string;
  updatedAt: string;
  messages: StoredMessage[];
}

export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export const sha256Hex = (v: string) => crypto.createHash("sha256").update(v).digest("hex");

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex"), y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

async function atomicWrite(file: string, data: string) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tmp, data, { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, file);
}

/** File-backed store in DATA_DIR: one JSON file per session (atomic rename) + append-only leads.jsonl. */
export class Store {
  readonly sessionsDir: string;
  readonly leadsFile: string;
  private ready: Promise<void> | null = null;

  constructor(readonly dataDir: string) {
    this.sessionsDir = path.join(dataDir, "sessions");
    this.leadsFile = path.join(dataDir, "leads.jsonl");
  }

  private init() {
    this.ready ??= fs.mkdir(this.sessionsDir, { recursive: true }).then(() => undefined);
    return this.ready;
  }

  private file(id: string) {
    if (!SESSION_ID_RE.test(id)) throw new Error("bad session id");
    return path.join(this.sessionsDir, `${id}.json`);
  }

  /** New in-memory session; it is written to disk only after the first successful reply. */
  newSession(persona: Persona, token: string, now = new Date()): Session {
    return { id: crypto.randomUUID(), persona, tokenHash: sha256Hex(token), createdAt: now.toISOString(), updatedAt: now.toISOString(), messages: [] };
  }

  /** Returns the session only if it exists and the token's SHA-256 matches the stored hash. */
  async loadSession(id: string, token: string): Promise<Session | null> {
    if (!SESSION_ID_RE.test(id) || !TOKEN_RE.test(token)) return null;
    let raw: string;
    try { raw = await fs.readFile(this.file(id), "utf8"); } catch { return null; }
    const s = JSON.parse(raw) as Session;
    return sameHash(s.tokenHash, sha256Hex(token)) ? s : null;
  }

  async saveSession(s: Session) {
    await this.init();
    await atomicWrite(this.file(s.id), JSON.stringify(s));
  }

  async appendLead(lead: object) {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.appendFile(this.leadsFile, JSON.stringify(lead) + "\n", { encoding: "utf8", mode: 0o600 });
  }
}
