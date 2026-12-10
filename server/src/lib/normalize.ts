import crypto from "crypto";
import type { Lead, SourceId } from "../domain/types";

export function cleanDomain(input?: string | null): string | undefined {
  if (!input) return undefined;
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  return d && d.includes(".") ? d : undefined;
}

/** Canonical LinkedIn URL (no locale subdomain, query string or trailing slash). */
export function cleanLinkedinUrl(input?: string | null): string | undefined {
  if (!input) return undefined;
  const m = input.trim().match(/linkedin\.com\/(in|company)\/([^/?#]+)/i);
  if (!m) return undefined;
  return `https://www.linkedin.com/${m[1].toLowerCase()}/${decodeURIComponent(m[2]).toLowerCase()}`;
}

export function normalizeName(input?: string | null): string {
  return (input ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\b(inc|llc|ltd|limited|pvt|private|corp|corporation|co|gmbh|plc|llp)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function joinLocation(...parts: Array<string | null | undefined>): string | undefined {
  const p = parts.map((x) => x?.trim()).filter(Boolean);
  return p.length ? [...new Set(p)].join(", ") : undefined;
}

type LeadInit = Omit<Lead, "id" | "sources" | "externalIds" | "signals"> &
  Partial<Pick<Lead, "externalIds" | "signals">> & { source: SourceId };

export function makeLead({ source, externalIds, signals, ...rest }: LeadInit): Lead {
  const lead: Lead = {
    id: crypto.randomUUID(),
    sources: [source],
    externalIds: externalIds ?? {},
    signals: signals ?? [],
    ...rest,
  };
  lead.domain = cleanDomain(lead.domain ?? lead.website);
  lead.linkedinUrl = cleanLinkedinUrl(lead.linkedinUrl);
  lead.companyLinkedinUrl = cleanLinkedinUrl(lead.companyLinkedinUrl);
  for (const k of Object.keys(lead) as Array<keyof Lead>) if (lead[k] === undefined || lead[k] === null) delete lead[k];
  return lead;
}
