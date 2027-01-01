import crypto from "node:crypto";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import OpenAI from "openai";
import { z } from "zod";
import { CHAT_UNAVAILABLE_ERROR, LIMITS, PERSONAS, SERVICE_NAME, chatEnabled, type Config, type Persona } from "./config.js";
import { runChat, type ChatClient } from "./chat.js";
import { RateLimiter, chatLimiter, checkMessage, hashIp, leadLimiter, originAllowed, turnsExceeded } from "./guard.js";
import { forwardLead, leadSchema, maskPhone, newLeadId, type FetchFn, type LeadRecord } from "./leads.js";
import { PERSONA_SPECS } from "./personas.js";
import { SERVICE_BUTTON_LABEL, SERVICE_NAME_HE, publicServiceConfig, resolveHandoff } from "./service.js";
import { SESSION_ID_RE, Store, TOKEN_RE } from "./store.js";
import { israelIsoTime } from "./time.js";

export interface AppDeps {
  config: Config;
  now?: () => Date;
  createClient?: (apiKey: string) => ChatClient;
  fetch?: FetchFn;
  chatLimiter?: RateLimiter;
  leadLimiter?: RateLimiter;
  /** Receives background promises (non-blocking webhook forwards); tests can await them. */
  background?: (p: Promise<unknown>) => void;
  publicDir?: string;
  integrationsDir?: string;
}

const ERR = {
  invalid: "הבקשה אינה תקינה.",
  empty: "ההודעה ריקה.",
  tooLong: `ההודעה ארוכה מדי (עד ${LIMITS.messageMaxChars} תווים).`,
  tooManyTurns: `הגעתם למספר ההודעות המרבי בשיחה (${LIMITS.maxUserTurns}). אפשר להשאיר פרטים ונציג יחזור אליכם, או להתקשר 074-710-74-31.`,
  rateLimited: "יותר מדי בקשות. נסו שוב בעוד דקה.",
  notFound: "השיחה לא נמצאה.",
  busy: "התשובה הקודמת עדיין נכתבת.",
  origin: "origin not allowed",
  streamFailed: "אירעה תקלה בשירות. נסו שוב, או השאירו פרטים ונציג יחזור אליכם.",
  lead: "פרטי הפנייה אינם תקינים. נדרשים שם (2–120 תווים) ומספר טלפון ישראלי תקין.",
} as const;

const chatBody = z.object({
  persona: z.enum(PERSONAS as [Persona, ...Persona[]]),
  message: z.unknown(),
  sessionId: z.string().regex(SESSION_ID_RE).optional(),
  token: z.string().regex(TOKEN_RE),
});

export function createApp(deps: AppDeps) {
  const { config } = deps;
  const now = deps.now ?? (() => new Date());
  const store = new Store(config.dataDir);
  const chatRl = deps.chatLimiter ?? chatLimiter();
  const leadRl = deps.leadLimiter ?? leadLimiter();
  const fetchFn = deps.fetch ?? fetch;
  const background = deps.background ?? ((p) => void p.catch(() => undefined));
  const salt = config.ipHashSalt || crypto.randomBytes(16).toString("hex");
  const createClient = deps.createClient ?? ((apiKey: string): ChatClient => {
    const sdk = new OpenAI({ apiKey, maxRetries: 1, timeout: 60_000 });
    return { chat: { completions: { create: (body, opts) => sdk.chat.completions.create(body, opts) } } };
  });
  let client: ChatClient | null = null;
  const busy = new Set<string>();

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // Railway edge proxy

  // Strict CORS allowlist. Requests without Origin (curl, server-to-server) pass; a foreign Origin is refused on /api.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    // Same-origin pages (demo + /preview/ pages served by this service) are always allowed.
    const ok = originAllowed(origin, config.allowedOrigins) || (!!origin && origin === `${req.protocol}://${req.get("host")}`);
    if (origin) res.vary("Origin");
    if (ok) {
      res.setHeader("Access-Control-Allow-Origin", origin!);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") { res.status(ok ? 204 : 403).end(); return; }
    if (origin && !ok && req.path.startsWith("/api/")) { res.status(403).json({ error: ERR.origin }); return; }
    next();
  });

  app.use(express.json({ limit: "32kb" }));

  const ipKey = (req: Request) => hashIp(req.ip ?? req.socket.remoteAddress ?? "", salt);

  app.get("/health", (_req, res) => {
    res.set("Cache-Control", "no-store").json({
      ok: true,
      service: SERVICE_NAME,
      chatEnabled: chatEnabled(config),
      openaiConfigured: config.openaiApiKey.length > 0,
      model: config.openaiModel,
      personas: [...PERSONAS],
      time: israelIsoTime(now()),
    });
  });

  // Public widget config (no secrets): where «תקלה / שירות» and «פתיחת קריאת שירות» point.
  const publicConfig = publicServiceConfig(config.serviceChatUrl);
  app.get("/api/config", (_req, res) => {
    res.set("Cache-Control", "public, max-age=300").json(publicConfig);
  });

  app.post("/api/chat", async (req, res) => {
    if (!chatRl.hit(`chat:${ipKey(req)}`)) { res.status(429).json({ error: ERR.rateLimited }); return; }
    if (!chatEnabled(config)) { res.status(503).json({ error: CHAT_UNAVAILABLE_ERROR }); return; }

    const body = chatBody.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: ERR.invalid }); return; }
    const msg = checkMessage(body.data.message);
    if (!msg.ok) { res.status(msg.error === "tooLong" ? 413 : 400).json({ error: ERR[msg.error] }); return; }
    const { persona, sessionId, token } = body.data;

    // History comes only from server storage, owned via SHA-256(token). Client-sent history is ignored.
    const session = sessionId ? await store.loadSession(sessionId, token) : store.newSession(persona, token, now());
    if (!session) { res.status(404).json({ error: ERR.notFound }); return; }
    if (session.persona !== persona) { res.status(400).json({ error: ERR.invalid }); return; }
    const userTurns = session.messages.filter((m) => m.role === "user").length;
    if (turnsExceeded(userTurns)) { res.status(429).json({ error: ERR.tooManyTurns }); return; }
    if (busy.has(session.id)) { res.status(409).json({ error: ERR.busy }); return; }
    busy.add(session.id);

    const ac = new AbortController();
    res.on("close", () => { if (!res.writableFinished) ac.abort(); });
    res.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    const send = (event: string, data: unknown) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    send("session", { sessionId: session.id, persona });

    try {
      client ??= createClient(config.openaiApiKey);
      const t = now();
      const outcome = await runChat({
        client, model: config.openaiModel, persona: PERSONA_SPECS[persona], history: session.messages,
        userText: msg.text, now: t, signal: ac.signal,
        emit: (e) => (e.type === "delta" ? send("delta", { text: e.text }) : send("tool", { name: e.name })),
      });
      const handoff = resolveHandoff({
        baseUrl: config.serviceChatUrl,
        persona,
        ...(outcome.handoff ? { request: outcome.handoff } : {}),
        userText: msg.text,
        priorUserTexts: session.messages.filter((m) => m.role === "user").map((m) => m.content),
        ref: session.id,
      });
      const at = t.toISOString();
      session.messages.push(
        { role: "user", content: msg.text, at },
        { role: "assistant", content: outcome.text, at: now().toISOString(), ...(handoff ? { handoff: { summary: handoff.summary } } : {}) },
      );
      session.updatedAt = now().toISOString();
      await store.saveSession(session);
      send("done", {
        sessionId: session.id,
        turnsLeft: LIMITS.maxUserTurns - (userTurns + 1),
        ...(outcome.toolsUsed.length ? { tools: outcome.toolsUsed } : {}),
        ...(outcome.disclaimer ? { disclaimer: outcome.disclaimer } : {}),
        ...(handoff ? { handoff: { url: handoff.url, label: SERVICE_BUTTON_LABEL, serviceName: SERVICE_NAME_HE } } : {}),
      });
    } catch (err) {
      if (!ac.signal.aborted) {
        console.error(`[chat ${session.id}] failed:`, err instanceof Error ? err.message : "unknown error");
        send("error", { error: ERR.streamFailed });
      }
    } finally {
      busy.delete(session.id);
      res.end();
    }
  });

  app.post("/api/leads", async (req, res) => {
    const ipHash = ipKey(req);
    if (!leadRl.hit(`lead:${ipHash}`)) { res.status(429).json({ error: ERR.rateLimited }); return; }
    const parsed = leadSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: ERR.lead, fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "")))] }); return; }
    const t = now();
    const lead: LeadRecord = { id: newLeadId(t), createdAt: t.toISOString(), ipHash, ...parsed.data };
    try {
      await store.appendLead(lead);
    } catch (err) {
      console.error("[lead] persist failed:", err instanceof Error ? err.message : "unknown error");
      res.status(500).json({ error: ERR.streamFailed });
      return;
    }
    console.log(`[lead ${lead.id}] persona=${lead.persona} phone=${maskPhone(lead.phone)}`);
    const forwarded = await forwardLead(config, lead, fetchFn, background);
    res.json({ ok: true, id: lead.id, forwarded });
  });

  const publicDir = deps.publicDir ?? path.resolve(import.meta.dirname, "../../public");
  // Staging previews load the ready-to-copy WordPress widgets straight from integrations/ (single source).
  const integrationsDir = deps.integrationsDir ?? path.resolve(import.meta.dirname, "../../integrations");
  app.use("/preview/wp", express.static(integrationsDir, { maxAge: "5m", index: false, extensions: [], dotfiles: "ignore" }));
  app.use(express.static(publicDir, { maxAge: "5m", index: "index.html" }));

  app.use((_req, res) => { res.status(404).json({ error: "not found" }); });
  // Body-parser errors (bad JSON, too large) → JSON, never a stack trace.
  app.use((err: { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status === 413 ? 413 : err.status && err.status < 500 ? 400 : 500;
    if (status === 500) console.error("[http] unhandled error");
    res.status(status).json({ error: status === 413 ? ERR.tooLong : status === 400 ? ERR.invalid : ERR.streamFailed });
  });

  return app;
}
