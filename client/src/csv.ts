import type { Lead } from "./types";

const COLUMNS: Array<[string, (l: Lead) => unknown]> = [
  ["Score", (l) => l.score],
  ["Type", (l) => l.kind],
  ["Name", (l) => l.name],
  ["Title", (l) => l.title],
  ["Company", (l) => l.company],
  ["Domain", (l) => l.domain],
  ["Email", (l) => l.email],
  ["Email confidence", (l) => l.emailConfidence],
  ["LinkedIn", (l) => l.linkedinUrl ?? l.companyLinkedinUrl],
  ["Phone", (l) => l.phone],
  ["Address", (l) => l.address],
  ["Location", (l) => l.location],
  ["Industry", (l) => l.industry],
  ["Employees", (l) => l.employees],
  ["Signals", (l) => l.signals.map((s) => s.text).join(" | ")],
  ["Why", (l) => l.scoreReasons?.join("; ")],
  ["Sources", (l) => l.sources.join(", ")],
];

function cell(v: unknown): string {
  if (v === undefined || v === null) return "";
  let s = String(v);
  // Neutralise spreadsheet formula injection from third-party text.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(leads: Lead[]): string {
  return [COLUMNS.map(([h]) => h).join(","), ...leads.map((l) => COLUMNS.map(([, f]) => cell(f(l))).join(","))].join("\n");
}

export function downloadCsv(leads: Lead[], name: string) {
  const blob = new Blob(["﻿" + toCsv(leads)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
