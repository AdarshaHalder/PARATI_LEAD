import type { Provider, SourceId } from "../domain/types";
import { apolloProvider } from "./apollo";
import { googleMapsProvider } from "./googleMaps";
import { hunterProvider } from "./hunter";
import { metaAdsProvider } from "./metaAds";
import { googleJobsProvider, linkedinGoogleProvider } from "./serpapi";

export const PROVIDERS: Provider[] = [apolloProvider, googleMapsProvider, linkedinGoogleProvider, hunterProvider, googleJobsProvider, metaAdsProvider];

export const SOURCE_IDS = PROVIDERS.map((p) => p.id) as [SourceId, ...SourceId[]];

export function getProvider(id: SourceId): Provider {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown source ${id}`);
  return p;
}
