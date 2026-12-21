import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { ChatCompletionChunk, ChatCompletionCreateParamsStreaming } from "openai/resources/chat/completions";
import { createApp, type AppDeps } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";
import type { ChatClient } from "../src/chat.js";
import { RateLimiter } from "../src/guard.js";

export const TOKEN = "a".repeat(48);

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tss-chat-test-"));
}

export function testConfig(over: Partial<Config> = {}, env: NodeJS.ProcessEnv = {}): Config {
  return { ...loadConfig({ OPENAI_API_KEY: "sk-test", IP_HASH_SALT: "salt", DATA_DIR: tempDir(), ...env }), ...over };
}

export const unlimited = () => new RateLimiter([{ windowMs: 1, max: Number.MAX_SAFE_INTEGER }]);

export type Step = { text?: string; toolCalls?: { name: string; args: unknown }[] };

/** Fake OpenAI streaming client: replays scripted steps, records every request body. */
export function fakeClient(steps: Step[] | ((i: number) => Step)) {
  const calls: ChatCompletionCreateParamsStreaming[] = [];
  const client: ChatClient = {
    chat: {
      completions: {
        async create(body) {
          calls.push(structuredClone(body));
          const i = calls.length - 1;
          const step = typeof steps === "function" ? steps(i) : steps[i] ?? { text: "" };
          const chunks: ChatCompletionChunk[] = [];
          const mk = (delta: ChatCompletionChunk["choices"][number]["delta"]): ChatCompletionChunk =>
            ({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: null }] });
          if (step.text) for (const part of step.text.match(/.{1,5}/gsu) ?? []) chunks.push(mk({ content: part }));
          (step.toolCalls ?? []).forEach((tc, idx) => {
            const a = JSON.stringify(tc.args);
            chunks.push(mk({ tool_calls: [{ index: idx, id: `call_${i}_${idx}`, type: "function", function: { name: tc.name, arguments: a.slice(0, 4) } }] }));
            chunks.push(mk({ tool_calls: [{ index: idx, function: { arguments: a.slice(4) } }] }));
          });
          return (async function* () { yield* chunks; })();
        },
      },
    },
  };
  return { client, calls };
}

export async function startApp(deps: Partial<AppDeps> & { config?: Config } = {}) {
  const app = createApp({ config: deps.config ?? testConfig(), ...deps });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
}

export interface SseEvent { event: string; data: any }
export function parseSse(text: string): SseEvent[] {
  return text.split("\n\n").filter((b) => b.trim()).map((b) => {
    let event = "message", data = "";
    for (const line of b.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    return { event, data: data ? JSON.parse(data) : null };
  });
}
