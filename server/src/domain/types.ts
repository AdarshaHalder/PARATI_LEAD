export type SourceId = "apollo" | "hunter" | "linkedin_google" | "google_jobs" | "meta_ads";

export type LeadKind = "person" | "company";

/** A buying-intent or fit signal attached to a lead, always with where it came from. */
export interface Signal {
  source: SourceId;
  type: "hiring" | "advertising" | "keyword" | "profile";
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
  location?: string;
  industry?: string;
  employees?: number;
  description?: string;
  sources: SourceId[];
  /** Provider-side ids we may need for enrichment, keyed by source. */
  externalIds: Partial<Record<SourceId, string>>;
  signals: Signal[];
  score?: number;
  scoreReasons?: string[];
  scoredBy?: "ai" | "keywords";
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
  /** Reveal emails with Apollo enrichment (spends Apollo credits) / Hunter domain search. */
  enrichEmails: boolean;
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
