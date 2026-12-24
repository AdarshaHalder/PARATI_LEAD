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
  const post = lead.signals.find((s) => s.type === "post");
  if (post) {
    const postHits = q.intentKeywords.filter((k) => post.text.toLowerCase().includes(k));
    score += postHits.length ? 12 : 5;
    reasons.push(postHits.length ? `LinkedIn post about ${postHits.slice(0, 2).join(", ")}` : "Active on LinkedIn");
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
  if (lead.reviewCount !== undefined) {
    if (lead.reviewCount >= 500) {
      score += 14;
      reasons.push(`Busy business (${lead.reviewCount} Google reviews)`);
    } else if (lead.reviewCount >= 100) {
      score += 9;
      reasons.push(`Established (${lead.reviewCount} Google reviews)`);
    } else if (lead.reviewCount < 20) {
      score -= 5;
      reasons.push(`Few Google reviews (${lead.reviewCount})`);
    }
  }
  if (lead.kind === "company" && lead.domain) {
    score += 5;
    reasons.push("Own website (Clay can find contacts)");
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

type Scores = Map<string, { score: number; reasons: string[] }>;

/** One AI model that can score a batch. Scorers are tried in order; keyword rules come last. */
export interface Scorer {
  name: string;
  model: string;
  score(batch: Lead[], q: ResolvedQuery): Promise<Scores>;
}

let openaiClient: OpenAI | null | undefined;
let deepseekClient: OpenAI | null | undefined;

export function getOpenAI(): OpenAI | null {
  if (openaiClient === undefined) {
    openaiClient = env.OPENAI_API_KEY ? new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 45_000, maxRetries: 1 }) : null;
  }
  return openaiClient;
}

/** DeepSeek speaks the OpenAI API, so the same SDK works with its base URL. */
export function getDeepSeek(): OpenAI | null {
  if (deepseekClient === undefined) {
    deepseekClient = env.DEEPSEEK_API_KEY
      ? new OpenAI({ apiKey: env.DEEPSEEK_API_KEY, baseURL: env.DEEPSEEK_BASE_URL, timeout: 90_000, maxRetries: 1 })
      : null;
  }
  return deepseekClient;
}

/** Test hooks. */
export function setOpenAI(c: OpenAI | null): void {
  openaiClient = c;
}
export function setDeepSeek(c: OpenAI | null): void {
  deepseekClient = c;
}

export function getScorers(): Scorer[] {
  const out: Scorer[] = [];
  const openai = getOpenAI();
  if (openai) out.push({ name: "OpenAI", model: env.AI_MODEL, score: (b, q) => openaiScoreBatch(openai, b, q) });
  const deepseek = getDeepSeek();
  if (deepseek) out.push({ name: "DeepSeek", model: env.DEEPSEEK_MODEL, score: (b, q) => deepseekScoreBatch(deepseek, b, q) });
  return out;
}

function systemPrompt(q: ResolvedQuery): string {
  const p = getZynthProfile();
  return `You qualify B2B sales leads for ${p.company}.
What ${p.company} sells: ${q.offering?.trim() || p.offering}
Ideal customer: ${p.idealCustomer}
Typical buyers: ${p.buyerTitles.join(", ")}
Pain points it solves: ${p.painPoints.join("; ")}
Not a fit: ${p.disqualifiers.join("; ")}

Target market for this search: ${q.sectorLabel ? `${q.sectorLabel} (${q.industryLabel})` : q.industryLabel}.
${q.intentKeywords.length ? `Buying intent to look for: ${q.intentKeywords.join(", ")}.` : "No specific intent was chosen; judge general fit."}

Score each lead 0-100 for how likely it is to become a ${p.company} customer soon:
90+ decision-maker at an ideal-size company with clear evidence of the intent; 70-89 strong fit, some evidence;
40-69 plausible fit, little evidence; below 40 wrong role, wrong market, too small/large, or a disqualifier.
A lead that itself sells a competing product (software, agency or consultancy offering the same thing) is not a buyer: score it below 30.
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
    signals: l.signals.slice(0, 5).map((s) => `[${s.type}] ${s.text.slice(0, 220)}`),
    sources: l.sources,
    company_size: l.companySize,
    linkedin_followers: l.followers,
    google_rating: l.rating,
    google_reviews: l.reviewCount,
    has_own_website: l.kind === "company" ? Boolean(l.domain) : undefined,
  };
}

async function openaiScoreBatch(ai: OpenAI, batch: Lead[], q: ResolvedQuery): Promise<Scores> {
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
  return toScores(parsed);
}

function toScores(parsed: z.infer<typeof ScoreSchema>): Scores {
  return new Map(parsed.scores.map((s) => [s.id, { score: Math.max(0, Math.min(100, Math.round(s.score))), reasons: s.reasons.slice(0, 3) }]));
}

/** DeepSeek has JSON mode but not JSON-schema outputs: describe the shape and validate it here. */
async function deepseekScoreBatch(ai: OpenAI, batch: Lead[], q: ResolvedQuery): Promise<Scores> {
  const res = await ai.chat.completions.create({
    model: env.DEEPSEEK_MODEL,
    temperature: 0,
    max_tokens: 4000,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `${systemPrompt(q)}\nReply with JSON only, in this shape: {"scores":[{"id":"<lead id>","score":<0-100>,"reasons":["<short reason>"]}]}`,
      },
      { role: "user", content: JSON.stringify(batch.map(leadForPrompt)) },
    ],
  });
  const text = res.choices[0]?.message?.content ?? "";
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`DeepSeek returned non-JSON (finish_reason=${res.choices[0]?.finish_reason})`);
  }
  const parsed = ScoreSchema.safeParse(json);
  if (!parsed.success) throw new Error("DeepSeek returned scores in the wrong shape");
  return toScores(parsed.data);
}

/** Out of credit, bad key or rate-limited: no point retrying this provider for the rest of the search. */
function isFatal(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 401 || status === 402 || status === 403 || status === 429;
}

const BATCH = 20;
const MAX_AI_LEADS = 200;

/**
 * Scores every lead in place. Leads go to the AI in batches of 20 (3 at a time): OpenAI first,
 * then DeepSeek when OpenAI fails; a provider that is out of credit or rejects its key is skipped
 * for the rest of the search. Any lead no model scored gets the keyword score.
 */
export async function scoreLeads(leads: Lead[], q: ResolvedQuery, useAi = true): Promise<"ai" | "keywords" | "mixed"> {
  const scorers = useAi ? getScorers() : [];
  const dead = new Set<string>();
  const aiScores: Scores = new Map();

  const scoreBatch = async (batch: Lead[]): Promise<Scores | null> => {
    for (const s of scorers) {
      if (dead.has(s.name)) continue;
      try {
        return await s.score(batch, q);
      } catch (err) {
        if (isFatal(err)) dead.add(s.name);
        console.warn(`[score] ${s.name} failed${isFatal(err) ? " (skipping it for this search)" : ""}:`, (err as Error).message);
      }
    }
    return null;
  };

  if (scorers.length) {
    const batches: Lead[][] = [];
    for (let i = 0; i < Math.min(leads.length, MAX_AI_LEADS); i += BATCH) batches.push(leads.slice(i, i + BATCH));
    // The first batch runs alone so a dead provider is found once, not by three batches at once.
    const first = batches.length ? await scoreBatch(batches[0]) : null;
    first?.forEach((v, k) => aiScores.set(k, v));
    for (let i = 1; i < batches.length; i += 3) {
      const results = await Promise.all(batches.slice(i, i + 3).map(scoreBatch));
      for (const r of results) r?.forEach((v, k) => aiScores.set(k, v));
    }
  }
  for (const lead of leads) {
    const s = aiScores.get(lead.id);
    const k = s ?? keywordScore(lead, q);
    lead.score = k.score;
    lead.scoreReasons = k.reasons;
    lead.scoredBy = s ? "ai" : "keywords";
    lead.tier = lead.score >= 70 ? "hot" : lead.score >= 45 ? "warm" : "cold";
    lead.value = estimateValue(lead);
  }
  if (!aiScores.size) return "keywords";
  return aiScores.size === leads.length ? "ai" : "mixed";
}

/** Lower bound of a LinkedIn size band such as "51-200 employees" or "10,001+ employees". */
export function sizeFloor(band?: string): number | undefined {
  const m = band?.replace(/,/g, "").match(/(\d+)/);
  return m ? Number(m[1]) : undefined;
}

/** Rough deal value from whatever size evidence the lead has. */
export function estimateValue(l: Lead): Lead["value"] {
  const people = l.employees ?? sizeFloor(l.companySize);
  if (people !== undefined) return people >= 201 ? "high" : people >= 51 ? "medium" : "low";
  if (l.followers !== undefined) return l.followers >= 5000 ? "high" : l.followers >= 1000 ? "medium" : "low";
  if (l.reviewCount !== undefined) return l.reviewCount >= 1000 ? "high" : l.reviewCount >= 300 ? "medium" : "low";
  return "unknown";
}
