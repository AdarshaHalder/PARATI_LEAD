import { env } from "./config/env";
import { createApp } from "./app";
import { PROVIDERS } from "./providers";

createApp().listen(env.PORT, () => {
  const configured = PROVIDERS.filter((p) => p.isConfigured()).map((p) => p.label);
  console.log(`Zynth.ai lead finder on http://localhost:${env.PORT}`);
  console.log(`Sources configured: ${configured.length ? configured.join(", ") : "none (add API keys to server/.env)"}`);
  console.log(`Scoring: ${env.OPENAI_API_KEY ? `AI (${env.AI_MODEL})` : "keyword rules (add OPENAI_API_KEY for AI scoring)"}`);
});
