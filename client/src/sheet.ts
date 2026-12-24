import type { Lead } from "./types";

export interface SheetMessage {
  ok: boolean;
  text: string;
  url?: string;
}

/** Appends leads to the Google Sheet (leads already there are skipped by the sheet script). */
export async function sendToSheet(leads: Lead[], search: string): Promise<SheetMessage> {
  try {
    const res = await fetch("/api/sheet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ search, leads }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
    const dupes = body.skipped ? `, ${body.skipped} already there` : "";
    return { ok: true, text: `Added ${body.added} lead${body.added === 1 ? "" : "s"} to the sheet${dupes}.`, url: body.sheetUrl };
  } catch (err) {
    return { ok: false, text: (err as Error).message };
  }
}
