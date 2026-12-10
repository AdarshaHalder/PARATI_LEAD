import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import { env } from "../config/env";
import { getZynthProfile } from "../config/zynthProfile";
import type { Lead, ResolvedQuery } from "../domain/types";

const EXEC = /\b(founder|co-?founder|owner|ceo|coo|cto|cio|cfo|cro|chief|president|vp|vice president|head|director|partner|managing)\b/i;

const lc = (s?: string) => (s ?? "").toLowerCase();

/**
 * Deterministic 0–100 fit score, used when no OpenAI key is set or the model call fails.
 * Every point is explained in `reasons`, so the number is never a black box.
 */
export function keywordScore(lead: Lead, q: ResolvedQuery): { score: number; reasons: string[] } {
  let score = 20;
  const reasons: string[] = [];
  const title = lc(lead.title);

  if (lead.kind === "person") {
    const titleHit = q.targetTitles.find((t) => title.includes(t.toLowerCase()));
    if (titleHit) {
      score += 25;
      reasons.push(`Target buyer title (${titleHit})`);
    } else if (EXEC.test(title)) {
      score += 15;
      reasons.push("Senior decision-maker");
    }
  }

  const haystack = [lead.title, lead.description, lead.industry, ...lead.signals.map((s) => s.text)].map(lc).join(" ");
  const intentHits = q.intentKeywords.filter((k) => haystack.includes(k));
  if (intentHits.length) {
    score += Math.min(24, intentHits.length * 8);
    reasons.push(`Mentions ${intentHits.slice(0, 3).join(", ")}`);
  }
  const marketHits = q.marketKeywords.filter((k) => haystack.includes(k) || lc(lead.company).includes(k));
  if (marketHits.length) {
    score += 6;
    reasons.push(`In ${q.sectorLabel ?? q.industryLabel}`);
  }

  if (lead.signals.some((s) => s.type === "hiring")) {
    score += 15;
    reasons.push("Hiring for intent-related roles");
  }
  if (lead.signals.some((s) => s.type === "advertising")) {
    score += 8;
    reasons.push("Actively advertising (has budget)");
  }
  if (lead.employees !== undefined) {
    if (lead.employees >= 10 && lead.employees <= 1000) {
      score += 8;
      reasons.push(`${lead.employees} employees (ideal size)`);
    } else if (lead.employees < 5) {
      score -= 10;
      reasons.push("Very small company");
    }
  }
  if (lead.email) {
    score += 8;
    reasons.push("Email available");
  }
  if (lead.sources.length > 1) {
    score += 5 * (lead.sources.length - 1);
    reasons.push(`Found in ${lead.sources.length} sources`);
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

const ScoreSchema = z.object({
  scores: z.array(
    z.object({
      id: z.string(),
      score: z.number().describe("0-100 fit for the seller and the chosen intent"),
      reasons: z.array(z.string()).describe("1-3 short reasons citing facts from the lead"),
    }),
  ),
});

let client: OpenAI | null = null;
export function getOpenAI(): OpenAI | null {
  if (client) return client;
  if (!env.OPENAI_API_KEY) return null;
  client ??= new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 45_000, maxRetries: 2 });
  return client;
}
/** Test hook. */
export function setOpenAI(c: OpenAI | null): void {
  client = c;
}

function systemPrompt(q: ResolvedQuery): string {
  const p = getZynthProfile();
  return `You qualify B2B sales leads for ${p.company}.
What ${p.company} sells: ${p.offering}
Ideal customer: ${p.idealCustomer}
Typical buyers: ${p.buyerTitles.join(", ")}
Pain points it solves: ${p.painPoints.join("; ")}
Not a fit: ${p.disqualifiers.join("; ")}

Target market for this search: ${q.sectorLabel ? `${q.sectorLabel} (${q.industryLabel})` : q.industryLabel}.
${q.intentKeywords.length ? `Buying intent to look for: ${q.intentKeywords.join(", ")}.` : "No specific intent was chosen; judge general fit."}

Score each lead 0-100 for how likely it is to become a ${p.company} customer soon:
90+ decision-maker at an ideal-size company with clear evidence of the intent; 70-89 strong fit, some evidence;
40-69 plausible fit, little evidence; below 40 wrong role, wrong market, too small/large, or a disqualifier.
Use only the facts given; never invent facts. Return one entry per lead id.`;
}

function leadForPrompt(l: Lead) {
  return {
    id: l.id,
    kind: l.kind,
    name: l.name,
    title: l.title,
    company: l.company,
    industry: l.industry,
    employees: l.employees,
    location: l.location,
    has_email: Boolean(l.email || l.emailAvailable),
    about: l.description?.slice(0, 300),
    signals: l.signals.slice(0, 4).map((s) => s.text.slice(0, 200)),
    sources: l.sources,
  };
}

async function aiScoreBatch(ai: OpenAI, batch: Lead[], q: ResolvedQuery): Promise<Map<string, { score: number; reasons: string[] }>> {
  const res = await ai.chat.completions.parse({
    model: env.AI_MODEL,
    temperature: 0,
    max_completion_tokens: 4000,
    response_format: zodResponseFormat(ScoreSchema, "lead_scores"),
    messages: [
      { role: "system", content: systemPrompt(q) },
      { role: "user", content: JSON.stringify(batch.map(leadForPrompt)) },
    ],
  });
  const parsed = res.choices[0]?.message.parsed;
  if (!parsed) throw new Error(`Unparseable scores (finish_reason=${res.choices[0]?.finish_reason})`);
  return new Map(parsed.scores.map((s) => [s.id, { score: Math.max(0, Math.min(100, Math.round(s.score))), reasons: s.reasons.slice(0, 3) }]));
}

const BATCH = 20;
const MAX_AI_LEADS = 200;

/**
 * Scores every lead in place. With an OpenAI key, leads go to the model in batches of 20
 * (3 at a time); any lead the model skipped, or any failed batch, gets the keyword score.
 */
export async function scoreLeads(leads: Lead[], q: ResolvedQuery, useAi = true): Promise<"ai" | "keywords" | "mixed"> {
  const ai = useAi ? getOpenAI() : null;
  const aiScores = new Map<string, { score: number; reasons: string[] }>();
  if (ai) {
    const batches: Lead[][] = [];
    for (let i = 0; i < Math.min(leads.length, MAX_AI_LEADS); i += BATCH) batches.push(leads.slice(i, i + BATCH));
    for (let i = 0; i < batches.length; i += 3) {
      const results = await Promise.allSettled(batches.slice(i, i + 3).map((b) => aiScoreBatch(ai, b, q)));
      for (const r of results) {
        if (r.status === "fulfilled") r.value.forEach((v, k) => aiScores.set(k, v));
        else console.warn("[score] AI batch failed, using keyword scores:", (r.reason as Error).message);
      }
    }
  }
  for (const lead of leads) {
    const s = aiScores.get(lead.id);
    const k = s ?? keywordScore(lead, q);
    lead.score = k.score;
    lead.scoreReasons = k.reasons;
    lead.scoredBy = s ? "ai" : "keywords";
  }
  if (!aiScores.size) return "keywords";
  return aiScores.size === leads.length ? "ai" : "mixed";
}
