import { useEffect, useMemo, useState } from "react";
import { LeadRow } from "./App";
import { downloadCsv } from "./csv";
import { sendToSheet, type SheetMessage } from "./sheet";
import type { Lead, Options } from "./types";

/**
 * v2: LinkedIn-first lead finding for the WhatsApp B2B offer.
 *   1. Companies: LinkedIn company pages for industry, sector, size and location.
 *   2. Signals: LinkedIn job posts and posts that show the need (support hiring, WhatsApp load).
 *   3. People: decision makers at the companies you pick.
 * Every step says how many SerpAPI searches it will use before you run it.
 */

interface StepResult {
  leads: Lead[];
  scoring: string;
  searchesUsed: number;
  tookMs: number;
}

const splitList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

async function post(path: string, body: unknown): Promise<StepResult> {
  const res = await fetch(`/api/v2/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

type Tier = "all" | "hot" | "warm" | "cold";

export function LinkedInFinder({ nav }: { nav?: React.ReactNode }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [serpReady, setSerpReady] = useState(true);

  const [industry, setIndustry] = useState("");
  const [sector, setSector] = useState("");
  const [sizes, setSizes] = useState<string[]>([]);
  const [locations, setLocations] = useState("");
  const [intents, setIntents] = useState<string[]>(["whatsapp"]);
  const [customIntent, setCustomIntent] = useState("");
  const [titles, setTitles] = useState("");
  const [offering, setOffering] = useState("");
  const [limit, setLimit] = useState(30);

  const [busy, setBusy] = useState<null | "companies" | "signals" | "people">(null);
  const [error, setError] = useState<string | null>(null);
  const [companies, setCompanies] = useState<Lead[]>([]);
  const [people, setPeople] = useState<Lead[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [deep, setDeep] = useState(false);
  const [signalsDone, setSignalsDone] = useState(false);
  const [searches, setSearches] = useState(0);
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [tier, setTier] = useState<Tier>("all");
  const [sheetMsg, setSheetMsg] = useState<SheetMessage | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);

  useEffect(() => {
    fetch("/api/options")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setOptions)
      .catch((e) => setLoadError(`Could not reach the server: ${e.message}`));
    fetch("/api/v2/defaults")
      .then((r) => r.json())
      .then((d) => {
        setOffering(d.offering);
        setSerpReady(d.configured);
      })
      .catch(() => undefined);
  }, []);

  const sectors = options?.industries.find((i) => i.id === industry)?.sectors ?? [];
  const query = () => ({
    industry,
    sector: sector || undefined,
    employeeRanges: sizes,
    locations: splitList(locations),
    intents,
    customIntent: customIntent.trim() || undefined,
    titles: splitList(titles),
    offering,
    limit,
  });
  const pickedCompanies = companies.filter((c) => picked.has(c.id));
  const searchLabel = () => {
    const ind = options?.industries.find((i) => i.id === industry);
    const sec = ind?.sectors.find((s) => s.id === sector);
    return ["LinkedIn", sec?.label ?? ind?.label, splitList(locations).join("/")].filter(Boolean).join(" / ");
  };

  async function step<T>(name: NonNullable<typeof busy>, fn: () => Promise<T>) {
    setBusy(name);
    setError(null);
    setSheetMsg(null);
    try {
      return await fn();
    } catch (err) {
      setError((err as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }

  const findCompanies = (e: React.FormEvent) => {
    e.preventDefault();
    step("companies", async () => {
      const r = await post("companies", query());
      setCompanies(r.leads);
      setPeople([]);
      setPicked(new Set(r.leads.slice(0, 10).map((l) => l.id)));
      setSignalsDone(false);
      setSearches((n) => n + r.searchesUsed);
      setLastRun(`${r.leads.length} companies · ${r.searchesUsed} searches · scored by ${r.scoring} · ${(r.tookMs / 1000).toFixed(1)}s`);
    });
  };

  const findSignals = () =>
    step("signals", async () => {
      const r = await post("signals", { ...query(), companies: deep ? pickedCompanies : companies, deep });
      const before = new Set(companies.map((c) => c.id));
      const all = deep ? [...r.leads, ...companies.filter((c) => !picked.has(c.id))] : r.leads;
      const byId = new Map(all.map((l) => [l.id, l]));
      setCompanies([...byId.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)));
      setSignalsDone(true);
      setSearches((n) => n + r.searchesUsed);
      const added = r.leads.filter((l) => !before.has(l.id)).length;
      const withSignals = r.leads.filter((l) => l.signals.some((s) => s.type === "hiring" || s.type === "post")).length;
      setLastRun(`${withSignals} leads with hiring or post signals · ${added} new from jobs and posts · ${r.searchesUsed} searches`);
    });

  const findPeople = () =>
    step("people", async () => {
      const r = await post("people", { ...query(), companies: pickedCompanies.filter((c) => c.kind === "company") });
      setPeople(r.leads);
      setSearches((n) => n + r.searchesUsed);
      setLastRun(`${r.leads.length} decision makers at ${pickedCompanies.length} companies · ${r.searchesUsed} searches`);
    });

  const visible = useMemo(() => companies.filter((l) => tier === "all" || l.tier === tier), [companies, tier]);
  const counts = useMemo(() => {
    const c = { hot: 0, warm: 0, cold: 0 };
    for (const l of companies) if (l.tier) c[l.tier]++;
    return c;
  }, [companies]);

  async function toSheet(leads: Lead[]) {
    setSheetBusy(true);
    setSheetMsg(await sendToSheet(leads, searchLabel()));
    setSheetBusy(false);
  }

  if (loadError) return <div className="center error">{loadError}</div>;
  if (!options) return <div className="center muted">Loading…</div>;

  const pickedCompanyCount = pickedCompanies.filter((c) => c.kind === "company").length;
  const fileDate = new Date().toISOString().slice(0, 10);
  const sheetReady = options.sheet.configured;

  const exportBar = (leads: Lead[], label: string) => (
    <>
      <button type="button" onClick={() => toSheet(leads)} disabled={!leads.length || sheetBusy || !sheetReady}
        title={sheetReady ? "Append to the Google Sheet for Clay" : "Set GOOGLE_SHEET_WEBHOOK_URL in server/.env"}>
        {sheetBusy ? "Adding…" : `Add ${label} to sheet (${leads.length})`}
      </button>
      <button type="button" onClick={() => downloadCsv(leads, `linkedin-${label}-${industry}-${fileDate}.csv`)} disabled={!leads.length}>
        CSV
      </button>
    </>
  );

  return (
    <div className="layout">
      <header className="topbar">
        <h1>
          <span className="brand">{options.profile.company}</span> LinkedIn Lead Finder <span className="muted small">v2</span>
        </h1>
        {nav}
        <span className="muted small">
          SerpAPI searches this session: <strong>{searches}</strong> · Scoring: {options.ai.configured ? `AI (${options.ai.model})` : "keyword rules"}
        </span>
      </header>

      <form className="panel filters" onSubmit={findCompanies}>
        <label>
          Industry *
          <select required value={industry} onChange={(e) => { setIndustry(e.target.value); setSector(""); }}>
            <option value="">Choose an industry…</option>
            {options.industries.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </select>
        </label>
        <label>
          Sector
          <select value={sector} onChange={(e) => setSector(e.target.value)} disabled={!industry}>
            <option value="">All sectors</option>
            {sectors.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <fieldset>
          <legend>Company size <span className="muted">(LinkedIn bands, max 4)</span></legend>
          <div className="chips">
            {options.employeeRanges.map((r) => (
              <button type="button" key={r.value} className={`chip ${sizes.includes(r.value) ? "on" : ""}`}
                onClick={() => setSizes(sizes.includes(r.value) || sizes.length < 4 ? toggle(sizes, r.value) : sizes)}>
                {r.label}
              </button>
            ))}
          </div>
        </fieldset>
        <label>
          Locations <span className="muted">(comma-separated, max 3)</span>
          <input placeholder="Kolkata, Mumbai" value={locations} onChange={(e) => setLocations(e.target.value)} />
        </label>
        <fieldset>
          <legend>Buying signals to look for</legend>
          <div className="chips">
            {options.intents.map((i) => (
              <button type="button" key={i.id} className={`chip ${intents.includes(i.id) ? "on" : ""}`} onClick={() => setIntents(toggle(intents, i.id))}>
                {i.label}
              </button>
            ))}
          </div>
          <input placeholder="Custom signal, e.g. appointment reminders" value={customIntent} onChange={(e) => setCustomIntent(e.target.value)} />
        </fieldset>
        <label>
          Decision-maker titles <span className="muted">(blank = from signals)</span>
          <input placeholder="Founder, Owner, Head of Customer Support" value={titles} onChange={(e) => setTitles(e.target.value)} />
        </label>
        <label>
          What you sell <span className="muted">(the AI scores leads against this)</span>
          <textarea rows={5} value={offering} onChange={(e) => setOffering(e.target.value)} />
        </label>
        <label>
          Max companies
          <input type="number" min={1} max={100} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 30)} />
        </label>

        {!serpReady && <p className="warn">LinkedIn search needs <code>SERPAPI_API_KEY</code> in <code>server/.env</code>.</p>}
        <button className="primary" disabled={!!busy || !industry || !serpReady}>
          {busy === "companies" ? "Finding companies…" : "1 · Find companies"}
        </button>
        <span className="muted small">Uses up to {Math.max(1, sizes.length) * Math.max(1, Math.min(3, Math.ceil(limit / 10 / Math.max(1, sizes.length))))} SerpAPI searches.</span>
        {error && <p className="error">{error}</p>}
      </form>

      <main className="results">
        <ol className="steps">
          <li className={companies.length ? "done" : "current"}>Companies</li>
          <li className={signalsDone ? "done" : companies.length ? "current" : ""}>Buying signals</li>
          <li className={people.length ? "done" : signalsDone ? "current" : ""}>Decision makers</li>
          <li className={people.length ? "current" : ""}>Sheet → Clay</li>
        </ol>

        {!companies.length && !busy && (
          <div className="empty">
            <h2>Find LinkedIn companies first</h2>
            <p className="muted">
              Pick an industry, sector, size and location. Then add buying signals (LinkedIn job posts for support or front-desk roles, posts
              about WhatsApp or customer queries) and find the decision makers at the companies worth it. Leads are marked by quality
              (Hot / Warm / Cold) and value (company size).
            </p>
            <p className="muted small">LinkedIn itself is never scraped: everything comes from Google's index of public LinkedIn pages, through SerpAPI.</p>
          </div>
        )}
        {busy && <div className="empty muted">{busy === "companies" ? "Searching LinkedIn company pages…" : busy === "signals" ? "Looking for hiring and post signals…" : "Finding decision makers…"}</div>}

        {companies.length > 0 && !busy && (
          <>
            {lastRun && <div className="summary"><div>{lastRun}</div></div>}

            <div className="toolbar">
              <div className="chips">
                {(["all", "hot", "warm", "cold"] as Tier[]).map((t) => (
                  <button key={t} type="button" className={`chip ${tier === t ? "on" : ""}`} onClick={() => setTier(t)}>
                    {t === "all" ? `All (${companies.length})` : `${t[0].toUpperCase()}${t.slice(1)} (${counts[t]})`}
                  </button>
                ))}
              </div>
              <span className="grow" />
              <label className="check inline">
                <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
                <span>Also check each picked company (+{Math.min(10, pickedCompanies.length)} searches)</span>
              </label>
              <button type="button" onClick={findSignals} disabled={deep && !pickedCompanies.length}>
                2 · Find buying signals ({4 + (deep ? Math.min(10, pickedCompanies.length) : 0)} searches max)
              </button>
              <button type="button" className="primary" onClick={findPeople} disabled={!pickedCompanyCount}>
                3 · Decision makers for {pickedCompanyCount} picked ({Math.min(15, pickedCompanyCount)} searches)
              </button>
            </div>

            <div className="toolbar">
              <span className="muted small">
                {picked.size} picked ·{" "}
                <a href="#" onClick={(e) => { e.preventDefault(); setPicked(new Set(visible.map((l) => l.id))); }}>pick all shown</a> ·{" "}
                <a href="#" onClick={(e) => { e.preventDefault(); setPicked(new Set(companies.filter((l) => l.tier === "hot" || l.tier === "warm").map((l) => l.id))); }}>pick hot + warm</a> ·{" "}
                <a href="#" onClick={(e) => { e.preventDefault(); setPicked(new Set()); }}>clear</a>
              </span>
              <span className="grow" />
              {exportBar(pickedCompanies.length ? pickedCompanies : visible, pickedCompanies.length ? "picked" : "companies")}
            </div>
            {!sheetReady && <div className="note skipped">Google Sheet not connected: set GOOGLE_SHEET_WEBHOOK_URL in server/.env. CSV export works meanwhile.</div>}
            {sheetMsg && (
              <div className={`note ${sheetMsg.ok ? "ok" : "error"}`}>
                {sheetMsg.text} {sheetMsg.url && <a href={sheetMsg.url} target="_blank" rel="noreferrer">Open sheet ↗</a>}
              </div>
            )}

            <table>
              <thead>
                <tr>
                  <th />
                  <th>Score</th>
                  <th>Company / author</th>
                  <th>Company</th>
                  <th>Contact</th>
                  <th>Signals & why</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((l) => (
                  <LeadRow key={l.id} lead={l} selected={picked.has(l.id)} onToggle={() => setPicked((p) => {
                    const n = new Set(p);
                    if (n.has(l.id)) n.delete(l.id); else n.add(l.id);
                    return n;
                  })} />
                ))}
              </tbody>
            </table>

            {people.length > 0 && (
              <>
                <h2 className="section">Decision makers ({people.length})</h2>
                <div className="toolbar">
                  <span className="muted small">Send these to the sheet; Clay finds their emails.</span>
                  <span className="grow" />
                  {exportBar(people, "people")}
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Score</th>
                      <th>Person</th>
                      <th>Company</th>
                      <th>Contact</th>
                      <th>Signals & why</th>
                    </tr>
                  </thead>
                  <tbody>{people.map((l) => <LeadRow key={l.id} lead={l} />)}</tbody>
                </table>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
