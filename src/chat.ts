import type { ChatCompletionChunk, ChatCompletionCreateParamsStreaming, ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { LIMITS } from "./config.js";
import { needsDisclaimer, regulatorDisclaimer } from "./disclaimer.js";
import type { PersonaSpec } from "./personas.js";
import type { StoredMessage } from "./store.js";

/** The subset of the OpenAI SDK client we use (lets tests inject a fake). */
export interface ChatClient {
  chat: {
    completions: {
      create(body: ChatCompletionCreateParamsStreaming, opts?: { signal?: AbortSignal }): Promise<AsyncIterable<ChatCompletionChunk>>;
    };
  };
}

export type ChatEvent =
  | { type: "delta"; text: string }
  | { type: "tool"; name: string };

/** What the model asked for via the handoff tool (raw; the server cleans and validates it). */
export interface HandoffRequest { summary: string; customerPhone?: string }

/** `toolsUsed` lists calculator tools only. */
export interface ChatOutcome { text: string; toolsUsed: string[]; disclaimer?: string; handoff?: HandoffRequest }

interface PendingCall { id: string; name: string; args: string }

/** Streams one assistant reply. Tool-calling loop: up to LIMITS.maxToolSteps tool rounds, then a final answer without tools. */
export async function runChat(opts: {
  client: ChatClient;
  model: string;
  persona: PersonaSpec;
  history: StoredMessage[];
  userText: string;
  now: Date;
  signal?: AbortSignal;
  emit: (e: ChatEvent) => void;
}): Promise<ChatOutcome> {
  const { client, model, persona, now, signal, emit } = opts;
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: persona.systemPrompt(now) },
    ...opts.history.map((m) => ({ role: m.role, content: m.content }) as ChatCompletionMessageParam),
    { role: "user", content: opts.userText },
  ];
  const tools = Object.values(persona.tools).map((t) => t.definition);
  const toolsUsed: string[] = [];
  let handoff: HandoffRequest | undefined;
  let text = "";

  for (let step = 0; step <= LIMITS.maxToolSteps; step++) {
    const finalStep = step === LIMITS.maxToolSteps;
    const stream = await client.chat.completions.create(
      { model, messages, stream: true, tools, tool_choice: finalStep ? "none" : "auto", temperature: 0.3 },
      { signal },
    );
    const calls: PendingCall[] = [];
    let stepText = "";
    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) { stepText += delta.content; emit({ type: "delta", text: delta.content }); }
      for (const tc of delta.tool_calls ?? []) {
        const c = (calls[tc.index] ??= { id: "", name: "", args: "" });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name) c.name += tc.function.name;
        if (tc.function?.arguments) c.args += tc.function.arguments;
      }
    }
    text += stepText;
    const pending = calls.filter(Boolean);
    if (!pending.length || finalStep) break;

    messages.push({
      role: "assistant",
      content: stepText || null,
      tool_calls: pending.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.args } })),
    });
    for (const c of pending) {
      const tool = persona.tools[c.name];
      let result: unknown;
      if (!tool) result = { error: `unknown tool ${c.name}` };
      else if (tool.kind === "handoff") {
        // Not a calculator: no `tool` event (site widgets render those as calculator cards), no disclaimer trigger.
        let args: unknown = null;
        try { args = c.args ? JSON.parse(c.args) : {}; } catch { /* invalid JSON → rejected below */ }
        result = tool.run(args, now);
        const a = args as { summary?: unknown; customerPhone?: unknown } | null;
        if ((result as { ok?: boolean }).ok && a && typeof a.summary === "string") {
          handoff = { summary: a.summary, ...(typeof a.customerPhone === "string" ? { customerPhone: a.customerPhone } : {}) };
        }
      } else {
        emit({ type: "tool", name: c.name });
        toolsUsed.push(c.name);
        try { result = tool.run(c.args ? JSON.parse(c.args) : {}, now); }
        catch { result = { error: "invalid tool arguments" }; }
      }
      messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(result) });
    }
  }

  const out: ChatOutcome = { text, toolsUsed };
  if (needsDisclaimer(text, toolsUsed.length > 0)) out.disclaimer = regulatorDisclaimer(now);
  if (handoff) out.handoff = handoff;
  return out;
}
