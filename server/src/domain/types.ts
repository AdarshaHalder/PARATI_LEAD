export type SourceId = "apollo" | "hunter" | "linkedin_google" | "google_jobs" | "meta_ads" | "google_maps";

export type LeadKind = "person" | "company";

/** A buying-intent or fit signal attached to a lead, always with where it came from. */
export interface Signal {
  source: SourceId;
  type: "hiring" | "advertising" | "keyword" | "profile" | "listing" | "post";
  text: string;
  url?: string;
}

/** One normalized lead. Providers fill what they know; merge() combines duplicates. */
export interface Lead {
  id: string;
  kind: LeadKind;
  name: string;
  firstName?: string;
  lastName?: string;
  title?: string;
  seniority?: string;
  company?: string;
  domain?: string;
  website?: string;
  linkedinUrl?: string;
  companyLinkedinUrl?: string;
  email?: string;
  emailConfidence?: number;
  /** True when the provider says an email exists but did not reveal it (e.g. Apollo search). */
  emailAvailable?: boolean;
  phone?: string;
  /** Google Maps rating and number of reviews: a proxy for how busy a local business is. */
  rating?: number;
  reviewCount?: number;
  /** Full street address (Google Maps). */
  address?: string;
  location?: string;
  industry?: string;
  employees?: number;
  /** LinkedIn company-size band, e.g. "51-200 employees". */
  companySize?: string;
  /** LinkedIn followers of the company page. */
  followers?: number;
  description?: string;
  sources: SourceId[];
  /** Provider-side ids we may need for enrichment, keyed by source. */
  externalIds: Partial<Record<SourceId, string>>;
  signals: Signal[];
  score?: number;
  scoreReasons?: string[];
  scoredBy?: "ai" | "keywords";
  /** Quality from the score: hot ≥ 70, warm 45–69, cold below. */
  tier?: "hot" | "warm" | "cold";
  /** Deal value from company size (employees, size band, followers or reviews). */
  value?: "high" | "medium" | "low" | "unknown";
}

export interface SearchQuery {
  industry: string;
  sector?: string;
  intents: string[];
  customIntent?: string;
  locations: string[];
  /** Apollo-style ranges, e.g. "11,50". */
  employeeRanges: string[];
  titles: string[];
  sources: SourceId[];
  limit: number;
  /** What the seller offers, for scoring; defaults to the Zynth.ai profile's offering. */
  offering?: string;
  /** For Meta Ad Library: ISO country codes; commercial ads are only returned for EU countries. */
  adCountries: string[];
}

/** Everything a provider needs, derived from the query and the taxonomy. */
export interface ResolvedQuery extends SearchQuery {
  industryLabel: string;
  sectorLabel?: string;
  /** Industry/sector keywords used for keyword-tag style filters. */
  marketKeywords: string[];
  /** Intent phrases used in searches and scoring. */
  intentKeywords: string[];
  /** Job titles that signal the intent when a company is hiring for them. */
  intentHiringTitles: string[];
  /** Target buyer titles (query titles, else intent titles, else the Zynth profile defaults). */
  targetTitles: string[];
}

export interface ProviderResult {
  source: SourceId;
  status: "ok" | "skipped" | "error";
  message?: string;
  leads: Lead[];
}

export interface Provider {
  id: SourceId;
  label: string;
  description: string;
  isConfigured(): boolean;
  search(q: ResolvedQuery): Promise<Lead[]>;
}
