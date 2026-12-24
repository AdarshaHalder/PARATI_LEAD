import type { Lead } from "../domain/types";
import { normalizeName } from "../lib/normalize";

/** Identity keys: two leads sharing any key are the same lead. */
export function leadKeys(l: Lead): string[] {
  const keys: string[] = [];
  const company = normalizeName(l.company);
  if (l.kind === "person") {
    if (l.linkedinUrl) keys.push(`li:${l.linkedinUrl}`);
    if (l.email) keys.push(`email:${l.email.toLowerCase()}`);
    const name = normalizeName(l.name);
    // Obfuscated Apollo surnames ("D***") can't be matched by name.
    if (name && !l.name.includes("*") && (l.domain || company)) keys.push(`pn:${name}@${l.domain ?? company}`);
  } else {
    if (l.domain) keys.push(`dom:${l.domain}`);
    if (l.companyLinkedinUrl) keys.push(`cli:${l.companyLinkedinUrl}`);
    if (company) keys.push(`co:${company}`);
  }
  return keys;
}

function mergeInto(target: Lead, src: Lead): void {
  for (const [k, v] of Object.entries(src) as Array<[keyof Lead, unknown]>) {
    if (v === undefined || k === "id" || k === "sources" || k === "signals" || k === "externalIds") continue;
    // Prefer real values over obfuscated ones.
    if (target[k] === undefined || (typeof target[k] === "string" && (target[k] as string).includes("*"))) {
      (target as any)[k] = v;
    }
  }
  target.sources = [...new Set([...target.sources, ...src.sources])];
  target.externalIds = { ...src.externalIds, ...target.externalIds };
  const seen = new Set(target.signals.map((s) => s.text));
  for (const s of src.signals) if (!seen.has(s.text)) target.signals.push(s);
}

/**
 * Collapses duplicates across sources (same LinkedIn URL, email, domain, or name at company),
 * then shares company-level signals (hiring, ads) with the people who work there.
 */
export function mergeLeads(leads: Lead[]): Lead[] {
  const out: Lead[] = [];
  const index = new Map<string, Lead>();
  for (const lead of leads) {
    const keys = leadKeys(lead);
    const match = keys.map((k) => index.get(k)).find(Boolean);
    if (match) {
      mergeInto(match, lead);
      for (const k of leadKeys(match)) index.set(k, match);
    } else {
      const copy: Lead = { ...lead, sources: [...lead.sources], signals: [...lead.signals], externalIds: { ...lead.externalIds } };
      out.push(copy);
      for (const k of keys) index.set(k, copy);
    }
  }

  const companies = out.filter((l) => l.kind === "company");
  for (const person of out.filter((l) => l.kind === "person")) {
    const co = normalizeName(person.company);
    const employer = companies.find((c) => (person.domain && c.domain === person.domain) || (co && normalizeName(c.company) === co));
    if (!employer) continue;
    const seen = new Set(person.signals.map((s) => s.text));
    for (const s of employer.signals) if (s.type !== "profile" && !seen.has(s.text)) person.signals.push({ ...s, text: `${employer.name}: ${s.text}` });
    person.domain ??= employer.domain;
    person.employees ??= employer.employees;
    person.companySize ??= employer.companySize;
    person.followers ??= employer.followers;
    person.industry ??= employer.industry;
  }
  return out;
}
