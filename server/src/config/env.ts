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

  APOLLO_API_KEY: optionalKey,
  HUNTER_API_KEY: optionalKey,
  SERPAPI_API_KEY: optionalKey,
  META_ACCESS_TOKEN: optionalKey,
  META_GRAPH_VERSION: z.string().default("v23.0"),

  OPENAI_API_KEY: optionalKey,
  AI_MODEL: z.string().default("gpt-4o-mini"),

  /** Per-request timeout for every outbound provider call. */
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  /** Optional path to a JSON file overriding the default Zynth.ai profile used for scoring. */
  ZYNTH_PROFILE_PATH: z.string().optional(),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.issues);
  process.exit(1);
}

export const env = parsed.data;
