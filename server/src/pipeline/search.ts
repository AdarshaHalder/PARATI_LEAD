import { resolveQuery } from "../domain/taxonomy";
import type { Lead, ProviderResult, ResolvedQuery, SearchQuery } from "../domain/types";
import { SkipError } from "../lib/http";
import { getProvider } from "../providers";
import { enrichTopLeads } from "./enrich";
import { mergeLeads } from "./merge";
import { scoreLeads } from "./score";

export interface SearchResponse {
  query: ResolvedQuery;
  leads: Lead[];
  sources: Array<Omit<ProviderResult, "leads"> & { count: number }>;
  scoring: "ai" | "keywords" | "mixed" | "none";
  enriched: number;
  tookMs: number;
}

/**
 * The whole search: run every selected source in parallel (one failing source never fails the
 * search), merge duplicates, score against the Zynth.ai profile, optionally find emails for the
 * top people, and return leads best-first with a per-source status report.
 */
export async function runSearch(input: SearchQuery, opts: { useAi?: boolean } = {}): Promise<SearchResponse> {
  const started = Date.now();
  const q = resolveQuery(input);

  const results: ProviderResult[] = await Promise.all(
    q.sources.map(async (id): Promise<ProviderResult> => {
      const provider = getProvider(id);
      if (!provider.isConfigured()) return { source: id, status: "skipped", message: "Not configured: add its API key to server/.env", leads: [] };
      try {
        return { source: id, status: "ok", leads: await provider.search(q) };
      } catch (err) {
        if (err instanceof SkipError) return { source: id, status: "skipped", message: err.message, leads: [] };
        console.warn(`[search] ${id} failed:`, (err as Error).message);
        return { source: id, status: "error", message: (err as Error).message, leads: [] };
      }
    }),
  );

  const leads = mergeLeads(results.flatMap((r) => r.leads));
  const scoring = leads.length ? await scoreLeads(leads, q, opts.useAi ?? true) : "none";
  leads.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const enriched = q.enrichEmails ? await enrichTopLeads(leads) : 0;

  return {
    query: q,
    leads,
    sources: results.map(({ leads: l, ...rest }) => ({ ...rest, count: l.length })),
    scoring,
    enriched,
    tookMs: Date.now() - started,
  };
}
