import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { getZynthProfile } from "../config/zynthProfile";
import { EMPLOYEE_RANGES, INDUSTRIES, INTENTS, QueryError } from "../domain/taxonomy";
import { isSheetConfigured, pushToSheet } from "../integrations/googleSheet";
import { ProviderError } from "../lib/http";
import { runSearch } from "../pipeline/search";
import { getScorers } from "../pipeline/score";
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
  adCountries: z.array(z.string().regex(/^[A-Z]{2}$/)).default([]),
});

const opt = z.string().max(2000).optional();
const SheetSchema = z.object({
  search: z.string().max(200).default(""),
  leads: z
    .array(
      z.object({
        kind: z.enum(["person", "company"]),
        name: z.string().max(300),
        firstName: opt, lastName: opt, title: opt, company: opt, domain: opt, website: opt,
        linkedinUrl: opt, companyLinkedinUrl: opt, phone: opt, address: opt, location: opt, industry: opt,
        employees: z.number().optional(),
        companySize: opt, followers: z.number().optional(),
        tier: z.enum(["hot", "warm", "cold"]).optional(), value: z.enum(["high", "medium", "low", "unknown"]).optional(),
        score: z.number().optional(),
        scoreReasons: z.array(z.string().max(500)).max(20).optional(),
        sources: z.array(z.string().max(40)).max(10).default([]),
        signals: z.array(z.object({ text: z.string().max(500) })).max(20).default([]),
      }),
    )
    .min(1, "No leads to add")
    .max(2000),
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
    ai: (() => {
      const s = getScorers();
      return { configured: s.length > 0, model: s.map((x) => x.model).join(" → ") };
    })(),
    sheet: { configured: isSheetConfigured(), url: env.GOOGLE_SHEET_URL },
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

/** Appends leads to the Google Sheet that Clay enriches; leads already in the sheet are skipped. */
apiRouter.post("/sheet", async (req, res, next) => {
  const parsed = SheetSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
  }
  try {
    res.json(await pushToSheet(parsed.data.leads, parsed.data.search));
  } catch (err) {
    if (err instanceof ProviderError) return res.status(502).json({ error: err.message });
    next(err);
  }
});
