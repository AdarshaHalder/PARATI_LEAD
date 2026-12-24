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

/**
 * Hunter Discover finds companies from a natural-language description (free on plans that
 * include it). Contacts and emails are left to Clay enrichment downstream.
 */
export const hunterProvider: Provider = {
  id: "hunter",
  label: "Hunter.io",
  description: "Companies matching a plain-English description (Discover).",
  isConfigured: () => Boolean(env.HUNTER_API_KEY),
  async search(q: ResolvedQuery) {
    const data = await requestJson(`${BASE}/discover`, {
      method: "POST",
      query: { api_key: env.HUNTER_API_KEY },
      body: { query: discoverQuery(q) },
    });
    return (data.data ?? []).filter((c: any) => c.domain).map(mapDiscoverCompany).slice(0, q.limit);
  },
};
