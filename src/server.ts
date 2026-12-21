import { createApp } from "./app.js";
import { chatEnabled, loadConfig } from "./config.js";

const config = loadConfig();
if (!config.ipHashSalt) console.warn("IP_HASH_SALT is not set; using a random per-process salt.");
if (!config.openaiApiKey) console.warn("OPENAI_API_KEY is not set; /api/chat returns 503 until it is configured.");

const server = createApp({ config }).listen(config.port, "0.0.0.0", () => {
  console.log(`triples-site-chat listening on :${config.port} (chatEnabled=${chatEnabled(config)}, model=${config.openaiModel}, dataDir=${config.dataDir})`);
});

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
