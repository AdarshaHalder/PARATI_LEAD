import { env } from "../config/env";
import type { Lead, Provider, ResolvedQuery } from "../domain/types";
import { requestJson } from "../lib/http";
import { joinLocation, makeLead } from "../lib/normalize";

const BASE = "https://api.apollo.io/api/v1";

const headers = () => ({ "X-Api-Key": env.APOLLO_API_KEY ?? "", "Cache-Control": "no-cache" });

/** Apollo puts a placeholder in `email` until the contact is unlocked. */
const realEmail = (e?: string | null) => (e && e.includes("@") && !e.startsWith("email_not_unlocked") ? e : undefined);

export function mapApolloPerson(p: any): Lead {
  const org = p.organization ?? {};
  const lastName = p.last_name ?? p.last_name_obfuscated ?? undefined;
  const name = p.name ?? [p.first_name, lastName].filter(Boolean).join(" ");
  return makeLead({
    source: "apollo",
    kind: "person",
    name: name || "(name hidden)",
    firstName: p.first_name ?? undefined,
    lastName,
    title: p.title ?? undefined,
    seniority: p.seniority ?? undefined,
    company: org.name ?? p.organization_name ?? undefined,
    website: org.website_url ?? undefined,
    domain: org.primary_domain ?? undefined,
    companyLinkedinUrl: org.linkedin_url ?? undefined,
    linkedinUrl: p.linkedin_url ?? undefined,
    email: realEmail(p.email),
    emailAvailable: p.has_email ?? undefined,
    location: joinLocation(p.city, p.state, p.country),
    industry: org.industry ?? undefined,
    employees: org.estimated_num_employees ?? undefined,
    description: org.short_description ?? undefined,
    externalIds: p.id ? { apollo: String(p.id) } : {},
  });
}

/**
 * Apollo People API Search (`mixed_people/api_search`): filters people by title, location and
 * their company's keyword tags and headcount. It costs no credits but hides emails and may
 * obfuscate last names; `enrichApolloPerson` reveals them (one credit per person).
 * Requires a master API key.
 */
export const apolloProvider: Provider = {
  id: "apollo",
  label: "Apollo.io",
  description: "People at companies matching the industry/sector, filtered by title, location and size.",
  isConfigured: () => Boolean(env.APOLLO_API_KEY),
  async search(q: ResolvedQuery) {
    const perPage = Math.min(100, q.limit);
    const pages = Math.min(3, Math.ceil(q.limit / perPage));
    const leads: Lead[] = [];
    for (let page = 1; page <= pages; page++) {
      const data = await requestJson(`${BASE}/mixed_people/api_search`, {
        method: "POST",
        headers: headers(),
        bracketArrays: true,
        query: {
          person_titles: q.targetTitles,
          include_similar_titles: true,
          q_organization_keyword_tags: q.marketKeywords,
          organization_locations: q.locations,
          organization_num_employees_ranges: q.employeeRanges,
          page,
          per_page: perPage,
        },
      });
      const people: any[] = data.people ?? data.contacts ?? [];
      leads.push(...people.map(mapApolloPerson));
      if (people.length < perPage) break;
    }
    return leads.slice(0, q.limit);
  },
};

/** People Enrichment: reveals email, full name and LinkedIn URL for an Apollo person id. */
export async function enrichApolloPerson(apolloId: string): Promise<Partial<Lead>> {
  const data = await requestJson(`${BASE}/people/match`, {
    method: "POST",
    headers: headers(),
    query: { id: apolloId, reveal_personal_emails: false },
  });
  const p = data.person ?? {};
  return {
    email: realEmail(p.email),
    lastName: p.last_name ?? undefined,
    name: p.name ?? undefined,
    linkedinUrl: p.linkedin_url ?? undefined,
  };
}
