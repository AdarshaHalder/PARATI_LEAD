import "dotenv/config";
import { z } from "zod";

/**
 * Runtime configuration, read once and validated. Every provider key is optional: a source
 * without a key is shown as "not configured" in the UI and skipped, so the tool runs with any
 * subset of providers. Keys never leave the server process.
 */
const optionalKey = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4100),
  CORS_ORIGIN: z.string().default("http://localhost:5174"),
  /** Password for the whole app (HTTP Basic auth). Required in production. */
  APP_PASSWORD: optionalKey,

  APOLLO_API_KEY: optionalKey,
  HUNTER_API_KEY: optionalKey,
  SERPAPI_API_KEY: optionalKey,
  META_ACCESS_TOKEN: optionalKey,
  META_GRAPH_VERSION: z.string().default("v23.0"),

  /** Google Sheet hand-off for Clay: the Apps Script web app URL and its shared token. */
  GOOGLE_SHEET_WEBHOOK_URL: optionalKey,
  GOOGLE_SHEET_TOKEN: optionalKey,
  /** Optional link to the sheet itself, shown in the UI after leads are added. */
  GOOGLE_SHEET_URL: optionalKey,

  /** Composio: powers the Google Maps source through its managed Google Maps connection. */
  COMPOSIO_API_KEY: optionalKey,
  /** Composio user the Google Maps connection belongs to. */
  COMPOSIO_USER_ID: z.string().default("zynth-leadfinder"),

  OPENAI_API_KEY: optionalKey,
  AI_MODEL: z.string().default("gpt-4o-mini"),
  /** DeepSeek: AI scoring fallback when OpenAI fails (e.g. out of credit). */
  DEEPSEEK_API_KEY: optionalKey,
  DEEPSEEK_MODEL: z.string().default("deepseek-chat"),
  DEEPSEEK_BASE_URL: z.string().default("https://api.deepseek.com"),

  /** Per-request timeout for every outbound provider call. */
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(45_000),
  /** Optional path to a JSON file overriding the default Zynth.ai profile used for scoring. */
  ZYNTH_PROFILE_PATH: z.string().optional(),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.issues);
  process.exit(1);
}

export const env = parsed.data;
