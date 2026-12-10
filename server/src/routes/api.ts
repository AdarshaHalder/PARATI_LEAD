import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { getZynthProfile } from "../config/zynthProfile";
import { EMPLOYEE_RANGES, INDUSTRIES, INTENTS, QueryError } from "../domain/taxonomy";
import { runSearch } from "../pipeline/search";
import { getOpenAI } from "../pipeline/score";
import { PROVIDERS, SOURCE_IDS } from "../providers";

const SearchSchema = z.object({
  industry: z.string().min(1),
  sector: z.string().optional(),
  intents: z.array(z.string()).default([]),
  customIntent: z.string().max(120).optional(),
  locations: z.array(z.string().max(80)).max(10).default([]),
  employeeRanges: z.array(z.string().regex(/^\d+,\d+$/)).default([]),
  titles: z.array(z.string().max(80)).max(20).default([]),
  sources: z.array(z.enum(SOURCE_IDS)).min(1, "Choose at least one source"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  enrichEmails: z.boolean().default(false),
  adCountries: z.array(z.string().regex(/^[A-Z]{2}$/)).default([]),
});

export const apiRouter = Router();

apiRouter.get("/health", (_req, res) => res.json({ ok: true }));

/** Everything the search form needs: taxonomy, which sources have keys, and the scoring setup. */
apiRouter.get("/options", (_req, res) => {
  res.json({
    industries: INDUSTRIES.map(({ id, label, sectors }) => ({ id, label, sectors: sectors.map(({ id: sid, label: sl }) => ({ id: sid, label: sl })) })),
    intents: INTENTS.map(({ id, label }) => ({ id, label })),
    employeeRanges: EMPLOYEE_RANGES,
    sources: PROVIDERS.map((p) => ({ id: p.id, label: p.label, description: p.description, configured: p.isConfigured() })),
    ai: { configured: Boolean(getOpenAI()), model: env.AI_MODEL },
    profile: getZynthProfile(),
  });
});

apiRouter.post("/search", async (req, res, next) => {
  const parsed = SearchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
  }
  try {
    res.json(await runSearch(parsed.data));
  } catch (err) {
    if (err instanceof QueryError) return res.status(400).json({ error: err.message });
    next(err);
  }
});
