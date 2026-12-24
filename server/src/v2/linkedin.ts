import { env } from "../config/env";
import type { Lead, ResolvedQuery } from "../domain/types";
import { requestJson } from "../lib/http";
import { cleanLinkedinUrl, makeLead, normalizeName } from "../lib/normalize";
import { mergeLeads } from "../pipeline/merge";
import { mapLinkedinResult } from "../providers/serpapi";

/**
 * LinkedIn lead finding, v2. LinkedIn has no lead-search API and scraping it breaks its terms,
 * so everything here reads Google's index of public LinkedIn pages through SerpAPI:
 *   1. companies   site:linkedin.com/company pages for the sector, location and size band
 *   2. signals     LinkedIn job posts (hiring for support/front-desk roles) and posts that talk
 *                  about the pain (WhatsApp, customer queries), plus an optional per-company check
 *   3. people      decision makers at the companies the user picked (site:linkedin.com/in)
 * Every Google page costs one SerpAPI search; each step reports how many it used.
 */

const SERP = "https://serpapi.com/search.json";

export class Budget {
  used = 0;
  constructor(readonly max: number) {}
  get left() {
    return this.max - this.used;
  }
}

async function google(query: string, budget: Budget, start = 0): Promise<any[]> {
  if (budget.left <= 0) return [];
  budget.used++;
  const params = { query: { engine: "google", q: query, start, num: 10, api_key: env.SERPAPI_API_KEY } };
  let data: any;
  try {
    data = await requestJson(SERP, params);
  } catch (err) {
    // SerpAPI is sometimes slow on a fresh Google search; a retry is usually served quickly.
    if (!/timed out/i.test((err as Error).message)) throw err;
    console.warn(`[v2] SerpAPI timed out, retrying once: ${query.slice(0, 80)}`);
    data = await requestJson(SERP, params);
  }
  return data.organic_results ?? [];
}

/** Several Google pages for one query, stopping early when a page comes back short. */
async function googlePages(query: string, pages: number, budget: Budget): Promise<any[]> {
  const out: any[] = [];
  for (let p = 0; p < pages; p++) {
    const page = await google(query, budget, p * 10);
    out.push(...page);
    if (page.length < 8) break;
  }
  return out;
}

const quote = (s: string) => `"${s.replace(/"/g, "")}"`;
const orGroup = (xs: string[]) => (xs.length ? `(${xs.map(quote).join(" OR ")})` : "");
const join = (...parts: string[]) => parts.filter(Boolean).join(" ");

/** LinkedIn's own size wording, which appears on every company page Google indexes. */
export const SIZE_TEXT: Record<string, string[]> = {
  "1,10": ["2-10 employees", "0-1 employees"],
  "11,50": ["11-50 employees"],
  "51,200": ["51-200 employees"],
  "201,500": ["201-500 employees"],
  "501,1000": ["501-1,000 employees"],
  "1001,5000": ["1,001-5,000 employees"],
  "5001,1000000": ["5,001-10,000 employees", "10,001+ employees"],
};

/** "16.1K+ followers" → 16100. */
export function parseFollowers(text?: string): number | undefined {
  const m = text?.match(/([\d.,]+)\s*([KkMm])?\+?\s*followers/);
  if (!m) return undefined;
  const n = parseFloat(m[1].replace(/,/g, ""));
  const mult = m[2]?.toLowerCase() === "m" ? 1_000_000 : m[2]?.toLowerCase() === "k" ? 1_000 : 1;
  return Math.round(n * mult);
}

function placeIn(text: string, places: string[]): string | undefined {
  const t = text.toLowerCase();
  return places.find((p) => t.includes(p.toLowerCase()));
}

/** A Google result for a LinkedIn company page → company lead. Sub-pages (jobs, posts) are skipped. */
export function mapCompanyResult(r: any, q: ResolvedQuery, sizeBand?: string): Lead | null {
  if (!/linkedin\.com\/company\/[^/?#]+\/?(\?.*)?$/i.test(r?.link ?? "")) return null;
  const name = String(r.title ?? "")
    .replace(/\s*[|·-]\s*LinkedIn.*$/i, "")
    .trim();
  if (!name) return null;
  const snippet: string = r.snippet ?? "";
  return makeLead({
    source: "linkedin_google",
    kind: "company",
    name,
    company: name,
    companyLinkedinUrl: r.link,
    industry: q.sectorLabel ?? q.industryLabel,
    companySize: sizeBand,
    followers: parseFollowers(r.displayed_link) ?? parseFollowers(snippet),
    location: placeIn(`${name} ${snippet}`, q.locations),
    description: snippet || undefined,
  });
}

/** Step 1: company pages for the sector and location, one query per chosen size band. */
export async function findCompanies(q: ResolvedQuery, budget: Budget): Promise<Lead[]> {
  const bands = q.employeeRanges.length ? q.employeeRanges.slice(0, 4) : [undefined];
  const pagesEach = Math.max(1, Math.min(3, Math.ceil(q.limit / 10 / bands.length)));
  const leads: Lead[] = [];
  for (const band of bands) {
    const sizeTexts = band ? SIZE_TEXT[band] ?? [] : [];
    const query = join("site:linkedin.com/company", orGroup(q.marketKeywords.slice(0, 3)), orGroup(q.locations.slice(0, 3)), orGroup(sizeTexts));
    for (const r of await googlePages(query, pagesEach, budget)) {
      const lead = mapCompanyResult(r, q, sizeTexts.length === 1 ? sizeTexts[0] : undefined);
      if (lead) leads.push(lead);
    }
  }
  return mergeLeads(leads).slice(0, q.limit);
}

/** "Dental Receptionist at Flawless Arch Dental Clinic" (+ snippet "… in Delhi, India") → job. */
export function parseLinkedinJob(r: any): { role: string; company: string; location?: string } | null {
  if (!/linkedin\.com\/jobs\/view\//i.test(r?.link ?? "")) return null;
  const title = String(r.title ?? "").replace(/\s*[|·-]\s*LinkedIn.*$/i, "").trim();
  const snippet: string = r.snippet ?? "";
  let role: string | undefined;
  let company: string | undefined;
  const at = title.lastIndexOf(" at ");
  if (at > 0) {
    role = title.slice(0, at).trim();
    company = title.slice(at + 4).trim();
  }
  const fromSnippet = snippet.match(/Apply for (.+?) at (.+?) in ([^.…]+)/i);
  role ??= fromSnippet?.[1]?.trim() ?? title;
  company ??= fromSnippet?.[2]?.trim();
  if (!company || company.length > 80 || /\.\.\.|…/.test(company)) return null;
  return { role, company, location: fromSnippet?.[3]?.trim() };
}

/** Author of a LinkedIn post from its URL: /posts/{slug}_{text}-activity-… */
export function postAuthor(link: string): { name: string; kind: "person" | "company"; url: string } | null {
  const m = link.match(/linkedin\.com\/posts\/([^_/?#]+)_/i);
  if (!m) return null;
  const slug = decodeURIComponent(m[1]).toLowerCase();
  // Member profiles end in an id with digits ("jane-doe-9ba84514a"); company slugs usually don't.
  const person = /-[a-z0-9]*\d[a-z0-9]*$/.test(slug) && slug.includes("-");
  const words = (person ? slug.replace(/-[a-z0-9]*\d[a-z0-9]*$/, "") : slug).split("-").filter(Boolean);
  const name = words.map((w) => (w.length <= 3 && /^(dr|mr|ms|mrs)$/.test(w) ? `${w[0].toUpperCase()}${w.slice(1)}.` : w[0].toUpperCase() + w.slice(1))).join(" ");
  if (!name) return null;
  return person
    ? { name, kind: "person", url: `https://www.linkedin.com/in/${slug}` }
    : { name, kind: "company", url: `https://www.linkedin.com/company/${slug}` };
}

function jobLead(r: any): Lead | null {
  const job = parseLinkedinJob(r);
  if (!job) return null;
  return makeLead({
    source: "linkedin_google",
    kind: "company",
    name: job.company,
    company: job.company,
    location: job.location,
    signals: [{ source: "linkedin_google", type: "hiring", text: `Hiring: ${job.role} (LinkedIn job)`, url: r.link }],
  });
}

function postLead(r: any): Lead | null {
  const author = postAuthor(r?.link ?? "");
  if (!author) return null;
  const text = String(r.snippet ?? r.title ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  return makeLead({
    source: "linkedin_google",
    kind: author.kind,
    name: author.name,
    company: author.kind === "company" ? author.name : undefined,
    linkedinUrl: author.kind === "person" ? author.url : undefined,
    companyLinkedinUrl: author.kind === "company" ? author.url : undefined,
    description: r.title ?? undefined,
    signals: [{ source: "linkedin_google", type: "post", text: `Posted: "${text}"`, url: r.link }],
  });
}

const mentions = (r: any, company: string) => {
  const n = normalizeName(company);
  return Boolean(n) && normalizeName(`${r.title ?? ""} ${r.snippet ?? ""}`).includes(n);
};

/**
 * Step 2: buying signals. Sector-wide LinkedIn job posts and posts (cheap: a few searches for the
 * whole market), merged onto the step-1 companies, plus, when `deep`, one search per picked
 * company for anything it posted or advertised about the intent.
 */
export async function findSignals(q: ResolvedQuery, companies: Lead[], budget: Budget, deep: boolean): Promise<Lead[]> {
  const found: Lead[] = [];
  const hiring = q.intentHiringTitles.length ? q.intentHiringTitles : ["customer support executive", "front desk executive", "telecaller"];
  const topics = q.intentKeywords.length ? q.intentKeywords : ["whatsapp", "customer support"];

  const jobsQuery = join("site:linkedin.com/jobs/view", orGroup(q.marketKeywords.slice(0, 3)), orGroup(hiring.slice(0, 5)), orGroup(q.locations.slice(0, 3)));
  for (const r of await googlePages(jobsQuery, 2, budget)) {
    const l = jobLead(r);
    if (l) found.push(l);
  }

  const postsQuery = join("site:linkedin.com/posts", orGroup(q.marketKeywords.slice(0, 3)), orGroup(topics.slice(0, 5)), orGroup(q.locations.slice(0, 3)));
  for (const r of await googlePages(postsQuery, 2, budget)) {
    const l = postLead(r);
    if (l) found.push(l);
  }

  if (deep) {
    for (const c of companies.slice(0, 10)) {
      const query = join("site:linkedin.com", quote(c.name), orGroup([...topics.slice(0, 4), ...hiring.slice(0, 2)]));
      for (const r of await google(query, budget)) {
        if (!mentions(r, c.name)) continue;
        const kind = /\/jobs\/view\//.test(r.link) ? "hiring" : /\/posts\//.test(r.link) ? "post" : null;
        if (!kind) continue;
        const text = String(r.title ?? "").replace(/\s*[|·-]\s*LinkedIn.*$/i, "").trim();
        found.push({
          ...c,
          sources: ["linkedin_google"],
          signals: [{ source: "linkedin_google", type: kind, text: kind === "hiring" ? `Hiring: ${text} (LinkedIn job)` : `Posted: "${text}"`, url: r.link }],
        });
      }
    }
  }

  return mergeLeads([...companies, ...found]);
}

/** Step 3: decision makers at the picked companies, one search each; only people the result ties to the company. */
export async function findPeople(q: ResolvedQuery, companies: Lead[], budget: Budget): Promise<Lead[]> {
  const people: Lead[] = [];
  for (const c of companies.slice(0, 15)) {
    const query = join("site:linkedin.com/in", quote(c.name), orGroup(q.targetTitles.slice(0, 6)), orGroup(q.locations.slice(0, 2)));
    for (const r of await google(query, budget)) {
      if (!mentions(r, c.name)) continue;
      const p = mapLinkedinResult(r);
      if (!p) continue;
      p.company = c.name;
      if (c.domain) p.domain = c.domain;
      p.linkedinUrl = cleanLinkedinUrl(p.linkedinUrl);
      people.push(p);
    }
  }
  // Merging with the companies copies their hiring/post signals onto the people who work there.
  return mergeLeads([...companies, ...people]).filter((l) => l.kind === "person");
}
