import { env } from "../config/env";
import type { Lead, Provider, ResolvedQuery } from "../domain/types";
import { requestJson, SkipError } from "../lib/http";
import { makeLead } from "../lib/normalize";

const SERP = "https://serpapi.com/search.json";

const orGroup = (xs: string[]) => (xs.length ? `(${xs.map((x) => `"${x}"`).join(" OR ")})` : "");

/** Google query for public LinkedIn profiles, e.g. site:linkedin.com/in ("COO" OR …) ("dental clinic") ("automation"). */
export function linkedinXrayQuery(q: ResolvedQuery): string {
  return [
    "site:linkedin.com/in",
    orGroup(q.targetTitles.slice(0, 6)),
    orGroup(q.marketKeywords.slice(0, 4)),
    orGroup(q.intentKeywords.slice(0, 3)),
    orGroup(q.locations.slice(0, 3)),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Parses a Google result title for a LinkedIn profile. Titles look like
 * "Jane Doe - Head of Operations - Acme Corp | LinkedIn" or "Jane Doe – Acme Corp | LinkedIn".
 */
export function parseLinkedinTitle(title: string): { name: string; title?: string; company?: string } | null {
  const clean = title.replace(/\s*[|·]\s*LinkedIn.*$/i, "").trim();
  const parts = clean.split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts[0].length > 60) return null;
  if (parts.length === 1) return { name: parts[0] };
  if (parts.length === 2) return { name: parts[0], title: parts[1].includes(" at ") ? parts[1] : undefined, company: parts[1].includes(" at ") ? parts[1].split(" at ").pop() : parts[1] };
  return { name: parts[0], title: parts[1], company: parts.slice(2).join(" - ") };
}

export function mapLinkedinResult(r: any): Lead | null {
  if (!r?.link || !/linkedin\.com\/in\//i.test(r.link)) return null;
  const parsed = parseLinkedinTitle(r.title ?? "");
  if (!parsed) return null;
  return makeLead({
    source: "linkedin_google",
    kind: "person",
    name: parsed.name,
    title: parsed.title,
    company: parsed.company,
    linkedinUrl: r.link,
    description: r.snippet ?? undefined,
    signals: r.snippet ? [{ source: "linkedin_google", type: "profile", text: r.snippet, url: r.link }] : [],
  });
}

/**
 * Public LinkedIn profiles found through Google (via SerpAPI), not by scraping LinkedIn.
 * Returns name, headline and profile URL; no emails. Each page of 10 costs one SerpAPI search.
 */
export const linkedinGoogleProvider: Provider = {
  id: "linkedin_google",
  label: "LinkedIn (via Google)",
  description: "Public LinkedIn profiles matching titles, sector and intent, found through Google search.",
  isConfigured: () => Boolean(env.SERPAPI_API_KEY),
  async search(q: ResolvedQuery) {
    const query = linkedinXrayQuery(q);
    const pages = Math.min(3, Math.ceil(q.limit / 10));
    const leads: Lead[] = [];
    for (let page = 0; page < pages; page++) {
      const data = await requestJson(SERP, { query: { engine: "google", q: query, start: page * 10, api_key: env.SERPAPI_API_KEY } });
      const results: any[] = data.organic_results ?? [];
      leads.push(...results.map(mapLinkedinResult).filter((l): l is Lead => l !== null));
      if (results.length < 10) break;
    }
    return leads.slice(0, q.limit);
  },
};

export function mapJob(job: any, searched: string): Lead | null {
  if (!job?.company_name) return null;
  const url = job.share_link ?? job.apply_options?.[0]?.link ?? undefined;
  return makeLead({
    source: "google_jobs",
    kind: "company",
    name: job.company_name,
    company: job.company_name,
    location: job.location ?? undefined,
    signals: [
      {
        source: "google_jobs",
        type: "hiring",
        text: `Hiring: ${job.title}${job.via ? ` (${job.via})` : ""}${job.detected_extensions?.posted_at ? `, posted ${job.detected_extensions.posted_at}` : ""}`,
        url,
      },
    ],
    description: `Open role matched "${searched}"`,
  });
}

/**
 * Buying intent from hiring: companies in the sector with open roles for the intent
 * (e.g. "automation engineer" at logistics companies). Needs at least one intent.
 */
export const googleJobsProvider: Provider = {
  id: "google_jobs",
  label: "Google Jobs (hiring intent)",
  description: "Companies in the sector currently hiring for roles that signal the chosen intent.",
  isConfigured: () => Boolean(env.SERPAPI_API_KEY),
  async search(q: ResolvedQuery) {
    const titles = q.intentHiringTitles.length ? q.intentHiringTitles : q.customIntent ? [q.customIntent] : [];
    if (!titles.length) throw new SkipError("Pick an intent to search for hiring signals.");
    const leads: Lead[] = [];
    for (const title of titles.slice(0, 3)) {
      const searched = `${title} ${q.marketKeywords[0]}`;
      const data = await requestJson(SERP, {
        query: { engine: "google_jobs", q: searched, location: q.locations[0], api_key: env.SERPAPI_API_KEY },
      });
      leads.push(...(data.jobs_results ?? []).map((j: any) => mapJob(j, searched)).filter((l: Lead | null): l is Lead => l !== null));
    }
    return leads;
  },
};
