import { getScorers } from "./pipeline/score";
import { env } from "./config/env";
import { createApp } from "./app";
import { PROVIDERS } from "./providers";

if (env.NODE_ENV === "production" && !env.APP_PASSWORD) {
  console.error("APP_PASSWORD is not set: refusing to start a public lead finder that anyone could use to spend your API credit.");
  process.exit(1);
}

createApp().listen(env.PORT, () => {
  const configured = PROVIDERS.filter((p) => p.isConfigured()).map((p) => p.label);
  console.log(`Zynth.ai lead finder on http://localhost:${env.PORT}`);
  console.log(`Sources configured: ${configured.length ? configured.join(", ") : "none (add API keys to server/.env)"}`);
  const scorers = getScorers();
  console.log(`Scoring: ${scorers.length ? `AI (${scorers.map((s) => `${s.name} ${s.model}`).join(" → ")}), keyword rules last` : "keyword rules (add OPENAI_API_KEY or DEEPSEEK_API_KEY for AI scoring)"}`);
});
