import { env } from "../config/env";
import type { Lead, Provider, ResolvedQuery } from "../domain/types";
import { requestJson } from "../lib/http";
import { makeLead } from "../lib/normalize";

/** Meta only returns commercial (non-political) ads that reached the EU, so default to EU markets. */
export const DEFAULT_AD_COUNTRIES = ["DE", "FR", "NL", "IE", "ES", "IT"];

export function mapAdsToCompanies(ads: any[]): Lead[] {
  const byPage = new Map<string, Lead>();
  for (const ad of ads) {
    if (!ad?.page_id || !ad.page_name) continue;
    const body: string | undefined = ad.ad_creative_bodies?.[0];
    const signal = {
      source: "meta_ads" as const,
      type: "advertising" as const,
      text: `Running Meta ads${ad.ad_delivery_start_time ? ` since ${String(ad.ad_delivery_start_time).slice(0, 10)}` : ""}${body ? `: "${body.slice(0, 140)}"` : ""}`,
      url: ad.ad_snapshot_url,
    };
    const existing = byPage.get(ad.page_id);
    if (existing) {
      if (existing.signals.length < 3) existing.signals.push(signal);
      continue;
    }
    byPage.set(
      ad.page_id,
      makeLead({
        source: "meta_ads",
        kind: "company",
        name: ad.page_name,
        company: ad.page_name,
        externalIds: { meta_ads: String(ad.page_id) },
        signals: [signal],
      }),
    );
  }
  return [...byPage.values()];
}

/**
 * Meta Ad Library: businesses actively advertising on Facebook/Instagram with sector or intent
 * terms in their ads. Spending on ads signals growth and budget. Needs a Meta access token from
 * an account that has passed Ad Library API identity confirmation.
 */
export const metaAdsProvider: Provider = {
  id: "meta_ads",
  label: "Meta Ad Library",
  description: "Businesses running Facebook/Instagram ads in the sector (EU-reached ads only for commercial ads).",
  isConfigured: () => Boolean(env.META_ACCESS_TOKEN),
  async search(q: ResolvedQuery) {
    const terms = [q.marketKeywords[0], q.intentKeywords[0]].filter(Boolean).join(" ");
    const countries = q.adCountries.length ? q.adCountries : DEFAULT_AD_COUNTRIES;
    const data = await requestJson(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/ads_archive`, {
      query: {
        access_token: env.META_ACCESS_TOKEN,
        search_terms: terms,
        ad_reached_countries: JSON.stringify(countries),
        ad_type: "ALL",
        ad_active_status: "ACTIVE",
        fields: "page_id,page_name,ad_creative_bodies,ad_delivery_start_time,ad_snapshot_url",
        limit: Math.min(200, q.limit * 4),
      },
    });
    return mapAdsToCompanies(data.data ?? []).slice(0, q.limit);
  },
};
