import { env } from "../config/env";
import type { Lead } from "../domain/types";
import { ProviderError, requestJson } from "../lib/http";
import { normalizeName } from "../lib/normalize";

/**
 * Sends leads to a Google Sheet through the Apps Script web app in
 * integrations/google-sheet/Code.gs. The sheet is the hand-off to Clay, which does the email
 * enrichment, so the columns are the ones Clay maps: first/last name, company domain, LinkedIn URL.
 */
export const SHEET_COLUMNS = [
  "Lead Key",
  "Added At",
  "Search",
  "Score",
  "Quality",
  "Value",
  "Type",
  "First Name",
  "Last Name",
  "Full Name",
  "Title",
  "Company",
  "Company Domain",
  "Website",
  "LinkedIn URL",
  "Company LinkedIn URL",
  "Phone",
  "Address",
  "Location",
  "Industry",
  "Employees",
  "Signals",
  "Why",
  "Sources",
] as const;

export type SheetLead = Pick<Lead, "kind" | "name"> & { sources: string[]; signals: Array<{ text: string }> } &
  Partial<Pick<Lead, "firstName" | "lastName" | "title" | "company" | "domain" | "website" | "linkedinUrl" | "companyLinkedinUrl" | "phone" | "address" | "location" | "industry" | "employees" | "score" | "scoreReasons" | "tier" | "value" | "companySize" | "followers">>;

export const isSheetConfigured = () => Boolean(env.GOOGLE_SHEET_WEBHOOK_URL);

/**
 * Stable key so the same lead found in a later search is not added twice:
 * the LinkedIn URL when there is one, else type + name + company.
 */
export function leadKey(l: SheetLead): string {
  const li = l.kind === "person" ? l.linkedinUrl : l.companyLinkedinUrl ?? l.linkedinUrl;
  if (li) return li.toLowerCase();
  const where = l.domain ?? normalizeName(l.company);
  return `${l.kind}:${normalizeName(l.name)}@${where}`;
}

function splitName(l: SheetLead): [string, string] {
  if (l.kind !== "person") return ["", ""];
  if (l.firstName || l.lastName) return [l.firstName ?? "", l.lastName ?? ""];
  const parts = l.name.trim().split(/\s+/);
  return [parts[0] ?? "", parts.slice(1).join(" ")];
}

/** Sheets runs anything starting with "=" as a formula: neutralise third-party text. */
function cell(v: unknown): string | number {
  if (v === undefined || v === null) return "";
  if (typeof v === "number") return v;
  const s = String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function toSheetRows(leads: SheetLead[], search: string, addedAt = new Date()): Array<Array<string | number>> {
  const at = addedAt.toISOString();
  return leads.map((l) => {
    const [first, last] = splitName(l);
    return [
      leadKey(l),
      at,
      search,
      l.score,
      l.tier,
      l.value,
      l.kind,
      first,
      last,
      l.kind === "person" ? l.name : "",
      l.title,
      l.company ?? (l.kind === "company" ? l.name : undefined),
      l.domain,
      l.website ?? (l.domain ? `https://${l.domain}` : undefined),
      l.linkedinUrl,
      l.companyLinkedinUrl,
      l.phone,
      l.address,
      l.location,
      l.industry,
      l.employees ?? l.companySize,
      l.signals.map((s) => s.text).join(" | "),
      l.scoreReasons?.join("; "),
      l.sources.join(", "),
    ].map(cell);
  });
}

export interface SheetResult {
  added: number;
  skipped: number;
  sheetUrl?: string;
}

export async function pushToSheet(leads: SheetLead[], search: string): Promise<SheetResult> {
  if (!env.GOOGLE_SHEET_WEBHOOK_URL) throw new ProviderError("Google Sheet is not configured: set GOOGLE_SHEET_WEBHOOK_URL in server/.env");
  const data = await requestJson(env.GOOGLE_SHEET_WEBHOOK_URL, {
    method: "POST",
    body: { token: env.GOOGLE_SHEET_TOKEN ?? "", columns: SHEET_COLUMNS, rows: toSheetRows(leads, search) },
  });
  if (!data?.ok) throw new ProviderError(`Google Sheet: ${data?.error ?? "unexpected response"}`);
  return { added: Number(data.added) || 0, skipped: Number(data.skipped) || 0, sheetUrl: env.GOOGLE_SHEET_URL ?? data.sheetUrl };
}
