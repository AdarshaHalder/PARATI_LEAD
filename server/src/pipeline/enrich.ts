import type { Lead } from "../domain/types";
import { apolloProvider, enrichApolloPerson } from "../providers/apollo";
import { hunterEmailFinder, hunterProvider } from "../providers/hunter";

export const MAX_ENRICH = 15;

/**
 * Finds emails for the best-scoring people that don't have one yet: Apollo enrichment for
 * Apollo people, otherwise Hunter Email Finder when the name and company domain are known.
 * Runs after scoring so paid credits go to the strongest leads only.
 */
export async function enrichTopLeads(sorted: Lead[]): Promise<number> {
  let enriched = 0;
  const candidates = sorted.filter((l) => l.kind === "person" && !l.email).slice(0, MAX_ENRICH);
  for (const lead of candidates) {
    try {
      if (lead.externalIds.apollo && apolloProvider.isConfigured() && lead.emailAvailable !== false) {
        const found = await enrichApolloPerson(lead.externalIds.apollo);
        for (const [k, v] of Object.entries(found)) if (v) (lead as any)[k] = v;
      } else if (lead.domain && lead.firstName && lead.lastName && !lead.lastName.includes("*") && hunterProvider.isConfigured()) {
        const found = await hunterEmailFinder(lead.domain, lead.firstName, lead.lastName);
        if (found.email) {
          lead.email = found.email;
          lead.emailConfidence = found.confidence;
        }
      } else if (lead.domain && hunterProvider.isConfigured() && lead.name.split(" ").length >= 2 && !lead.name.includes("*")) {
        const [first, ...rest] = lead.name.split(" ");
        const found = await hunterEmailFinder(lead.domain, first, rest.join(" "));
        if (found.email) {
          lead.email = found.email;
          lead.emailConfidence = found.confidence;
        }
      }
      if (lead.email) enriched++;
    } catch (err) {
      console.warn(`[enrich] ${lead.name}:`, (err as Error).message);
    }
  }
  return enriched;
}
