export type SourceId = "apollo" | "hunter" | "linkedin_google" | "google_jobs" | "meta_ads";

export interface Option { id: string; label: string }
export interface Options {
  industries: Array<Option & { sectors: Option[] }>;
  intents: Option[];
  employeeRanges: Array<{ value: string; label: string }>;
  sources: Array<{ id: SourceId; label: string; description: string; configured: boolean }>;
  ai: { configured: boolean; model: string };
  profile: { company: string; buyerTitles: string[] };
}

export interface Signal { source: SourceId; type: string; text: string; url?: string }
export interface Lead {
  id: string;
  kind: "person" | "company";
  name: string;
  title?: string;
  company?: string;
  domain?: string;
  website?: string;
  linkedinUrl?: string;
  companyLinkedinUrl?: string;
  email?: string;
  emailConfidence?: number;
  emailAvailable?: boolean;
  location?: string;
  industry?: string;
  employees?: number;
  sources: SourceId[];
  signals: Signal[];
  score?: number;
  scoreReasons?: string[];
  scoredBy?: "ai" | "keywords";
}

export interface SearchResponse {
  leads: Lead[];
  sources: Array<{ source: SourceId; status: "ok" | "skipped" | "error"; message?: string; count: number }>;
  scoring: "ai" | "keywords" | "mixed" | "none";
  enriched: number;
  tookMs: number;
  query: { targetTitles: string[]; intentKeywords: string[]; industryLabel: string; sectorLabel?: string };
}
