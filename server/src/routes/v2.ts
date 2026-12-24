import { Router, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { QueryError, resolveQuery } from "../domain/taxonomy";
import type { Lead, ResolvedQuery } from "../domain/types";
import { ProviderError } from "../lib/http";
import { scoreLeads } from "../pipeline/score";
import { Budget, findCompanies, findPeople, findSignals } from "../v2/linkedin";

/** What a WhatsApp B2B offer looks like to the scorer; the UI lets the user edit it. */
export const DEFAULT_OFFERING =
  "Enterprise WhatsApp solution: official WhatsApp Business API, smart chat flows and AI chatbots, a shared support inbox, " +
  "appointment and order notifications, broadcast campaigns, and CRM integration, so businesses handle customer queries, " +
  "bookings and follow-ups on WhatsApp without adding support staff.";

const Base = z.object({
  industry: z.string().min(1),
  sector: z.string().optional(),
  intents: z.array(z.string()).default(["whatsapp"]),
  customIntent: z.string().max(120).optional(),
  locations: z.array(z.string().max(80)).max(5).default([]),
  employeeRanges: z.array(z.string().regex(/^\d+,\d+$/)).max(4).default([]),
  titles: z.array(z.string().max(80)).max(20).default([]),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offering: z.string().max(1000).optional(),
});

/** Leads the client got from an earlier step and sends back; only the identity fields are checked. */
const Leads = z.array(z.object({ id: z.string(), kind: z.enum(["person", "company"]), name: z.string() }).passthrough()).max(200);

const WithCompanies = Base.extend({ companies: Leads.min(1, "Pick at least one company"), deep: z.boolean().default(false) });

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown, res: Response): z.infer<T> | null {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
  return null;
}

function resolve(b: z.infer<typeof Base>): ResolvedQuery {
  return resolveQuery({ ...b, sources: ["linkedin_google"], adCountries: [], offering: b.offering?.trim() || DEFAULT_OFFERING });
}

async function scored(leads: Lead[], q: ResolvedQuery, budget: Budget, started: number) {
  const scoring = leads.length ? await scoreLeads(leads, q) : "none";
  leads.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return { leads, scoring, searchesUsed: budget.used, tookMs: Date.now() - started };
}

export const v2Router = Router();

v2Router.get("/defaults", (_req, res) => res.json({ offering: DEFAULT_OFFERING, configured: Boolean(env.SERPAPI_API_KEY) }));

v2Router.use((req, res, next) => {
  if (req.method === "POST" && !env.SERPAPI_API_KEY) return res.status(400).json({ error: "LinkedIn search needs SERPAPI_API_KEY in server/.env" });
  next();
});

const run =
  (handler: (body: any, res: Response) => Promise<unknown>) =>
  async (req: any, res: Response, next: (e: unknown) => void) => {
    try {
      await handler(req.body, res);
    } catch (err) {
      if (err instanceof QueryError) return res.status(400).json({ error: err.message });
      if (err instanceof ProviderError) return res.status(502).json({ error: `SerpAPI: ${err.message}` });
      next(err);
    }
  };

/** Step 1: companies. Up to 8 SerpAPI searches. */
v2Router.post(
  "/companies",
  run(async (body, res) => {
    const b = parse(Base, body, res);
    if (!b) return;
    const started = Date.now();
    const q = resolve(b);
    const budget = new Budget(8);
    res.json(await scored(await findCompanies(q, budget), q, budget, started));
  }),
);

/** Step 2: hiring and post signals for the market, plus one search per picked company when deep. */
v2Router.post(
  "/signals",
  run(async (body, res) => {
    const b = parse(WithCompanies, body, res);
    if (!b) return;
    const started = Date.now();
    const q = resolve(b);
    const budget = new Budget(4 + (b.deep ? Math.min(10, b.companies.length) : 0));
    res.json(await scored(await findSignals(q, b.companies as unknown as Lead[], budget, b.deep), q, budget, started));
  }),
);

/** Step 3: decision makers at the picked companies, one search each (max 15). */
v2Router.post(
  "/people",
  run(async (body, res) => {
    const b = parse(WithCompanies, body, res);
    if (!b) return;
    const started = Date.now();
    const q = resolve(b);
    const budget = new Budget(Math.min(15, b.companies.length));
    res.json(await scored(await findPeople(q, b.companies as unknown as Lead[], budget), q, budget, started));
  }),
);
