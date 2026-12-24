import { env } from "../config/env";
import type { Lead, Provider, ResolvedQuery } from "../domain/types";
import { ProviderError, requestJson } from "../lib/http";
import { joinLocation, makeLead } from "../lib/normalize";

const SERP = "https://serpapi.com/search.json";
const EXECUTE = "https://backend.composio.dev/api/v3/tools/execute/GOOGLE_MAPS_TEXT_SEARCH";

/** Places fields we ask for; anything else costs more and isn't used. */
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.addressComponents",
  "places.websiteUri",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.rating",
  "places.userRatingCount",
  "places.primaryTypeDisplayName",
  "places.googleMapsUri",
  "places.businessStatus",
].join(",");

/** Google returns at most 20 places per text search. */
const PER_QUERY = 20;

/**
 * One text search per sector keyword × location, e.g. "dental clinic in Kolkata".
 * Without a location the keyword alone is searched (Google then biases to the caller's region).
 */
export function mapsQueries(q: ResolvedQuery): string[] {
  const keywords = q.marketKeywords.slice(0, 3);
  const places = q.locations.length ? q.locations.slice(0, 3) : [""];
  const out: string[] = [];
  for (const place of places) for (const kw of keywords) out.push(place ? `${kw} in ${place}` : kw);
  return out;
}

/** Hosts that are not the business's own domain, so useless for Clay's domain-based enrichment. */
const NOT_OWN_DOMAIN = /(^|\.)(sites\.google\.com|business\.site|facebook\.com|instagram\.com|linktr\.ee|wa\.me|whatsapp\.com|justdial\.com|practo\.com|wixsite\.com|blogspot\.com|linkedin\.com|youtube\.com|twitter\.com|x\.com)$/i;

export function ownDomain(url?: string | null): string | undefined {
  if (!url) return undefined;
  const host = url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  return host && !NOT_OWN_DOMAIN.test(host) ? url : undefined;
}

/** makeLead derives a domain from the website; drop it when the website is not the business's own. */
function withOwnDomain(lead: Lead): Lead {
  if (!ownDomain(lead.website)) delete lead.domain;
  return lead;
}

function component(p: any, type: string): string | undefined {
  return p.addressComponents?.find((c: any) => c.types?.includes(type))?.longText ?? undefined;
}

/** A SerpAPI google_maps "local_results" entry, mapped like a Places result. */
export function mapSerpPlace(r: any, searched: string, place?: string): Lead | null {
  if (!r?.title || /permanently closed/i.test(r.open_state ?? "")) return null;
  const rating = typeof r.rating === "number" ? `${r.rating}★ from ${r.reviews ?? 0} Google reviews` : "Listed on Google Maps";
  return withOwnDomain(makeLead({
    source: "google_maps",
    kind: "company",
    name: r.title,
    company: r.title,
    website: r.website ?? undefined,
    domain: ownDomain(r.website),
    phone: r.phone ?? undefined,
    rating: typeof r.rating === "number" ? r.rating : undefined,
    reviewCount: typeof r.reviews === "number" ? r.reviews : undefined,
    address: r.address ?? undefined,
    location: place || r.address || undefined,
    industry: r.type ?? undefined,
    externalIds: r.place_id ? { google_maps: r.place_id } : {},
    signals: [{ source: "google_maps", type: "listing", text: `${rating} · found for "${searched}"`,
      url: r.place_id ? `https://www.google.com/maps/place/?q=place_id:${r.place_id}` : undefined }],
  }));
}

export function mapPlace(p: any, searched: string): Lead | null {
  const name = p?.displayName?.text;
  if (!name || p.businessStatus === "CLOSED_PERMANENTLY") return null;
  const rating =
    typeof p.rating === "number" ? `${p.rating}★ from ${p.userRatingCount ?? 0} Google reviews` : "Listed on Google Maps";
  return withOwnDomain(makeLead({
    source: "google_maps",
    kind: "company",
    name,
    company: name,
    website: p.websiteUri ?? undefined,
    domain: ownDomain(p.websiteUri),
    phone: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? undefined,
    rating: typeof p.rating === "number" ? p.rating : undefined,
    reviewCount: typeof p.userRatingCount === "number" ? p.userRatingCount : undefined,
    address: p.formattedAddress ?? undefined,
    location: joinLocation(component(p, "locality"), component(p, "country")) ?? p.formattedAddress ?? undefined,
    industry: p.primaryTypeDisplayName?.text ?? undefined,
    externalIds: p.id ? { google_maps: p.id } : {},
    signals: [{ source: "google_maps", type: "listing", text: `${rating} · found for "${searched}"`, url: p.googleMapsUri ?? undefined }],
  }));
}

async function textSearch(textQuery: string, max: number): Promise<any[]> {
  const res = await requestJson(EXECUTE, {
    method: "POST",
    headers: { "x-api-key": env.COMPOSIO_API_KEY ?? "" },
    body: {
      user_id: env.COMPOSIO_USER_ID,
      arguments: { textQuery, maxResultCount: Math.min(PER_QUERY, Math.max(1, max)), fieldMask: FIELD_MASK },
    },
  });
  if (res?.successful === false) throw new ProviderError(`Composio: ${readableError(res.error)}`);
  return res?.data?.places ?? [];
}

/** Composio passes Google's JSON error through as a string: keep only its message. */
function readableError(e: unknown): string {
  if (typeof e !== "string") return "Google Maps search failed";
  try {
    const msg = JSON.parse(e)?.error?.message;
    if (typeof msg === "string") return /quota exceeded/i.test(msg) ? "Composio's shared Google Maps quota is used up for today" : msg;
  } catch {
    /* not JSON */
  }
  return e.slice(0, 200);
}

async function serpMaps(query: string, max: number): Promise<any[]> {
  const out: any[] = [];
  for (let start = 0; out.length < max && start < 60; start += 20) {
    const data = await requestJson(SERP, { query: { engine: "google_maps", type: "search", q: query, start, api_key: env.SERPAPI_API_KEY } });
    const page: any[] = data.local_results ?? [];
    out.push(...page);
    if (page.length < 20) break;
  }
  return out.slice(0, max);
}

/**
 * Local businesses from Google Maps: website, phone and address, companies only (Clay finds the
 * people later). Uses Composio's Google Maps connection first; Composio shares one Google quota
 * across all its customers, so when that fails and a SerpAPI key is set, the rest of the search
 * runs through SerpAPI's Google Maps engine instead (one SerpAPI search per 20 places).
 */
export const googleMapsProvider: Provider = {
  id: "google_maps",
  label: "Google Maps",
  description: "Local businesses in the sector and location: website, phone and address. Via Composio, falling back to SerpAPI.",
  isConfigured: () => Boolean(env.COMPOSIO_API_KEY || env.SERPAPI_API_KEY),
  async search(q: ResolvedQuery) {
    const seen = new Set<string>();
    const leads: Lead[] = [];
    const add = (key: string | undefined, lead: Lead | null) => {
      if (!key || !lead || seen.has(key)) return;
      seen.add(key);
      leads.push(lead);
    };
    let useComposio = Boolean(env.COMPOSIO_API_KEY);
    const places = q.locations.length ? q.locations.slice(0, 3) : [""];
    for (const query of mapsQueries(q)) {
      if (leads.length >= q.limit) break;
      const place = places.find((pl) => pl && query.endsWith(` in ${pl}`));
      const want = q.limit - leads.length;
      if (useComposio) {
        try {
          for (const p of await textSearch(query, want)) add(p.id ?? p.displayName?.text, mapPlace(p, query));
          continue;
        } catch (err) {
          if (!env.SERPAPI_API_KEY) throw err;
          console.warn(`[google_maps] ${(err as Error).message}; using SerpAPI instead`);
          useComposio = false;
        }
      }
      for (const r of await serpMaps(query, want)) add(r.place_id ?? r.title, mapSerpPlace(r, query, place));
    }
    return leads.slice(0, q.limit);
  },
};
