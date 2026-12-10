import { env } from "../config/env";
import type { Lead, Provider, ResolvedQuery } from "../domain/types";
import { requestJson } from "../lib/http";
import { joinLocation, makeLead } from "../lib/normalize";

const BASE = "https://api.hunter.io/v2";

/** Natural-language Discover query, e.g. "Dental clinics in India with 11-50 employees interested in automation". */
export function discoverQuery(q: ResolvedQuery): string {
  const what = q.sectorLabel ? `${q.sectorLabel} companies` : `${q.industryLabel} companies`;
  const where = q.locations.length ? ` in ${q.locations.join(" or ")}` : "";
  const size = q.employeeRanges.length ? ` with ${q.employeeRanges.map((r) => r.replace(",", "-")).join(" or ")} employees` : "";
  const intent = q.intentKeywords.length ? ` interested in ${q.intentKeywords.slice(0, 3).join(", ")}` : "";
  return `${what}${where}${size}${intent}`;
}

export function mapDiscoverCompany(c: any): Lead {
  return makeLead({
    source: "hunter",
    kind: "company",
    name: c.organization ?? c.name ?? c.domain,
    company: c.organization ?? c.name ?? c.domain,
    domain: c.domain,
    industry: c.industry ?? undefined,
    employees: typeof c.headcount === "number" ? c.headcount : undefined,
    location: joinLocation(c.city, c.country),
  });
}

export function mapDomainSearchEmails(data: any): Lead[] {
  const org = data.organization ?? data.domain;
  return (data.emails ?? [])
    .filter((e: any) => e.value && (e.first_name || e.last_name))
    .map((e: any) =>
      makeLead({
        source: "hunter",
        kind: "person",
        name: [e.first_name, e.last_name].filter(Boolean).join(" "),
        firstName: e.first_name ?? undefined,
        lastName: e.last_name ?? undefined,
        title: e.position ?? undefined,
        seniority: e.seniority ?? undefined,
        company: org ?? undefined,
        domain: data.domain,
        email: e.value,
        emailConfidence: e.confidence ?? undefined,
        linkedinUrl: e.linkedin ?? undefined,
        industry: data.industry ?? undefined,
        location: joinLocation(data.city, data.country),
      }),
    );
}

/** Domain Search: named contacts at one company (one Hunter credit per call). */
export async function hunterDomainSearch(domain: string, limit = 5): Promise<Lead[]> {
  const data = await requestJson(`${BASE}/domain-search`, {
    query: { domain, limit, type: "personal", seniority: "senior,executive", api_key: env.HUNTER_API_KEY },
  });
  return mapDomainSearchEmails(data.data ?? {});
}

/** Email Finder: the most likely email for a named person at a domain. */
export async function hunterEmailFinder(domain: string, firstName: string, lastName: string) {
  const data = await requestJson(`${BASE}/email-finder`, {
    query: { domain, first_name: firstName, last_name: lastName, api_key: env.HUNTER_API_KEY },
  });
  return { email: data.data?.email as string | undefined, confidence: data.data?.score as number | undefined };
}

/**
 * Hunter Discover finds companies from a natural-language description (free on plans that
 * include it). With "find emails" on, the top companies also get a Domain Search for contacts.
 */
export const hunterProvider: Provider = {
  id: "hunter",
  label: "Hunter.io",
  description: "Companies matching the description (Discover), plus verified contacts when email finding is on.",
  isConfigured: () => Boolean(env.HUNTER_API_KEY),
  async search(q: ResolvedQuery) {
    const data = await requestJson(`${BASE}/discover`, {
      method: "POST",
      query: { api_key: env.HUNTER_API_KEY },
      body: { query: discoverQuery(q) },
    });
    const companies: Lead[] = (data.data ?? []).filter((c: any) => c.domain).map(mapDiscoverCompany).slice(0, q.limit);
    if (!q.enrichEmails) return companies;

    const contacts: Lead[] = [];
    for (const c of companies.slice(0, 5)) {
      try {
        contacts.push(...(await hunterDomainSearch(c.domain!, 3)));
      } catch (err) {
        console.warn(`[hunter] domain search failed for ${c.domain}:`, (err as Error).message);
      }
    }
    return [...companies, ...contacts];
  },
};
