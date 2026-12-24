import { useEffect, useMemo, useState } from "react";
import { downloadCsv } from "./csv";
import { sendToSheet, type SheetMessage } from "./sheet";
import type { Lead, Options, SearchResponse, SourceId } from "./types";

export const SOURCE_SHORT: Record<SourceId, string> = {
  apollo: "Apollo",
  linkedin_google: "LinkedIn",
  hunter: "Hunter",
  google_jobs: "Jobs",
  meta_ads: "Meta Ads",
  google_maps: "Maps",
};

const splitList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export function App({ nav }: { nav?: React.ReactNode }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [industry, setIndustry] = useState("");
  const [sector, setSector] = useState("");
  const [intents, setIntents] = useState<string[]>([]);
  const [customIntent, setCustomIntent] = useState("");
  const [locations, setLocations] = useState("");
  const [sizes, setSizes] = useState<string[]>([]);
  const [titles, setTitles] = useState("");
  const [sources, setSources] = useState<SourceId[]>([]);
  const [limit, setLimit] = useState(50);
  const [adCountries, setAdCountries] = useState("");

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SearchResponse | null>(null);

  const [filter, setFilter] = useState("");
  const [minScore, setMinScore] = useState(0);
  const [kind, setKind] = useState<"all" | "person" | "company">("all");

  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetMsg, setSheetMsg] = useState<SheetMessage | null>(null);

  useEffect(() => {
    fetch("/api/options")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((o: Options) => {
        setOptions(o);
        setSources(o.sources.filter((s) => s.configured).map((s) => s.id));
      })
      .catch((e) => setLoadError(`Could not reach the server: ${e.message}`));
  }, []);

  const sectors = options?.industries.find((i) => i.id === industry)?.sectors ?? [];

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          industry,
          sector: sector || undefined,
          intents,
          customIntent: customIntent.trim() || undefined,
          locations: splitList(locations),
          employeeRanges: sizes,
          titles: splitList(titles),
          sources,
          limit,
          adCountries: splitList(adCountries.toUpperCase()),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setResult(body);
      setSheetMsg(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const visible = useMemo(() => {
    if (!result) return [];
    const f = filter.toLowerCase();
    return result.leads.filter(
      (l) =>
        (l.score ?? 0) >= minScore &&
        (kind === "all" || l.kind === kind) &&
        (!f || [l.name, l.title, l.company, l.location, l.domain].some((x) => x?.toLowerCase().includes(f))),
    );
  }, [result, filter, minScore, kind]);

  async function addToSheet() {
    if (!result) return;
    setSheetBusy(true);
    setSheetMsg(null);
    const q = result.query;
    const search = [q.industryLabel, q.sectorLabel, q.intentKeywords.slice(0, 3).join(", ")].filter(Boolean).join(" / ");
    setSheetMsg(await sendToSheet(visible, search));
    setSheetBusy(false);
  }

  if (loadError) return <div className="center error">{loadError}</div>;
  if (!options) return <div className="center muted">Loading…</div>;

  const anyConfigured = options.sources.some((s) => s.configured);
  const fileName = `zynth-leads-${industry}${sector ? `-${sector}` : ""}-${new Date().toISOString().slice(0, 10)}.csv`;

  return (
    <div className="layout">
      <header className="topbar">
        <h1>
          <span className="brand">{options.profile.company}</span> Lead Finder
        </h1>
        {nav}
        <span className="muted small">
          Scoring: {options.ai.configured ? `AI (${options.ai.model})` : "keyword rules — add OPENAI_API_KEY for AI scoring"}
        </span>
      </header>

      <form className="panel filters" onSubmit={search}>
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
          <legend>Intent <span className="muted">(optional)</span></legend>
          <div className="chips">
            {options.intents.map((i) => (
              <button type="button" key={i.id} className={`chip ${intents.includes(i.id) ? "on" : ""}`} onClick={() => setIntents(toggle(intents, i.id))}>
                {i.label}
              </button>
            ))}
          </div>
          <input placeholder="Custom intent, e.g. WhatsApp chatbot" value={customIntent} onChange={(e) => setCustomIntent(e.target.value)} />
        </fieldset>

        <label>
          Locations <span className="muted">(comma-separated)</span>
          <input placeholder="India, United States" value={locations} onChange={(e) => setLocations(e.target.value)} />
        </label>

        <fieldset>
          <legend>Company size</legend>
          <div className="chips">
            {options.employeeRanges.map((r) => (
              <button type="button" key={r.value} className={`chip ${sizes.includes(r.value) ? "on" : ""}`} onClick={() => setSizes(toggle(sizes, r.value))}>
                {r.label}
              </button>
            ))}
          </div>
        </fieldset>

        <label>
          Job titles <span className="muted">(blank = picked from intent)</span>
          <input placeholder="Founder, COO, Head of Operations" value={titles} onChange={(e) => setTitles(e.target.value)} />
        </label>

        <fieldset>
          <legend>Sources</legend>
          {options.sources.map((s) => (
            <label key={s.id} className={`check ${s.configured ? "" : "disabled"}`} title={s.description}>
              <input type="checkbox" disabled={!s.configured} checked={sources.includes(s.id)} onChange={() => setSources(toggle(sources, s.id))} />
              <span>
                {s.label}
                {!s.configured && <em className="muted"> · no API key</em>}
                <small className="muted block">{s.description}</small>
              </span>
            </label>
          ))}
        </fieldset>

        {sources.includes("meta_ads") && (
          <label>
            Ad countries <span className="muted">(ISO codes; commercial ads are EU-only)</span>
            <input placeholder="DE, FR, NL, IE, ES, IT" value={adCountries} onChange={(e) => setAdCountries(e.target.value)} />
          </label>
        )}

        <div className="row">
          <label className="grow">
            Max per source
            <input type="number" min={1} max={200} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 50)} />
          </label>
        </div>

        {!anyConfigured && <p className="warn">No sources configured yet. Add API keys to <code>server/.env</code> and restart.</p>}
        <button className="primary" disabled={running || !industry || !sources.length}>
          {running ? "Searching…" : "Find leads"}
        </button>
        {error && <p className="error">{error}</p>}
      </form>

      <main className="results">
        {!result && !running && (
          <div className="empty">
            <h2>Pick an industry to start</h2>
            <p className="muted">
              Choose an industry and sector, optionally a buying intent like Automation, and the sources to search. Leads from every source are
              merged, then ranked by how well they fit {options.profile.company}.
            </p>
          </div>
        )}
        {running && <div className="empty muted">Searching {sources.length} source{sources.length > 1 ? "s" : ""}… this can take up to a minute.</div>}

        {result && !running && (
          <>
            <div className="summary">
              <div>
                <strong>{result.leads.length}</strong> leads · {result.query.sectorLabel ?? result.query.industryLabel}
                {result.query.intentKeywords.length > 0 && <> · intent: {result.query.intentKeywords.slice(0, 3).join(", ")}</>}
                <span className="muted"> · scored by {result.scoring === "none" ? "—" : result.scoring} · {(result.tookMs / 1000).toFixed(1)}s</span>
              </div>
              <div className="statuses">
                {result.sources.map((s) => (
                  <span key={s.source} className={`status ${s.status}`} title={s.message}>
                    {SOURCE_SHORT[s.source]}: {s.status === "ok" ? s.count : s.status}
                  </span>
                ))}
              </div>
              {result.sources.filter((s) => s.status !== "ok" && s.message).map((s) => (
                <div key={s.source} className={`note ${s.status}`}>{SOURCE_SHORT[s.source]}: {s.message}</div>
              ))}
            </div>

            <div className="toolbar">
              <input placeholder="Filter by name, company, title, location…" value={filter} onChange={(e) => setFilter(e.target.value)} />
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="all">People & companies</option>
                <option value="person">People</option>
                <option value="company">Companies</option>
              </select>
              <label className="slider">
                Min score {minScore}
                <input type="range" min={0} max={100} step={5} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} />
              </label>
              <button
                type="button"
                className="primary"
                onClick={addToSheet}
                disabled={!visible.length || sheetBusy || !options.sheet.configured}
                title={options.sheet.configured ? "Append these leads to the Google Sheet for Clay enrichment" : "Set GOOGLE_SHEET_WEBHOOK_URL in server/.env"}
              >
                {sheetBusy ? "Adding…" : `Add to Google Sheet (${visible.length})`}
              </button>
              <button type="button" onClick={() => downloadCsv(visible, fileName)} disabled={!visible.length}>
                Export CSV ({visible.length})
              </button>
            </div>
            {!options.sheet.configured && (
              <div className="note skipped">Google Sheet not connected: set GOOGLE_SHEET_WEBHOOK_URL in server/.env (see integrations/google-sheet/Code.gs).</div>
            )}
            {sheetMsg && (
              <div className={`note ${sheetMsg.ok ? "ok" : "error"}`}>
                {sheetMsg.text}
                {sheetMsg.url && <> <a href={sheetMsg.url} target="_blank" rel="noreferrer">Open sheet ↗</a></>}
              </div>
            )}

            {visible.length === 0 ? (
              <div className="empty muted">No leads match. Try a broader sector, fewer filters, or more sources.</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Score</th>
                    <th>Lead</th>
                    <th>Company</th>
                    <th>Contact</th>
                    <th>Signals & why</th>
                  </tr>
                </thead>
                <tbody>{visible.map((l) => <LeadRow key={l.id} lead={l} />)}</tbody>
              </table>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export function scoreClass(score = 0) {
  return score >= 75 ? "hot" : score >= 50 ? "warm" : "cold";
}

const TIER_LABEL = { hot: "Hot", warm: "Warm", cold: "Cold" } as const;
const VALUE_LABEL = { high: "High value", medium: "Medium value", low: "Low value", unknown: "Value ?" } as const;

export function LeadRow({ lead: l, selected, onToggle }: { lead: Lead; selected?: boolean; onToggle?: () => void }) {
  const site = l.website ?? (l.domain ? `https://${l.domain}` : undefined);
  return (
    <tr className={selected ? "selected" : undefined}>
      {onToggle && (
        <td className="pick">
          <input type="checkbox" checked={Boolean(selected)} onChange={onToggle} aria-label={`Select ${l.name}`} />
        </td>
      )}
      <td>
        <span className={`score ${l.tier ?? scoreClass(l.score)}`} title={l.scoredBy === "ai" ? "AI score" : "Keyword score"}>{l.score ?? "—"}</span>
        {l.tier && <div className={`badge ${l.tier}`}>{TIER_LABEL[l.tier]}</div>}
        {l.value && <div className={`badge value-${l.value}`}>{VALUE_LABEL[l.value]}</div>}
      </td>
      <td>
        <div className="name">{l.kind === "company" ? "🏢 " : ""}{l.name}</div>
        {l.title && <div className="muted small">{l.title}</div>}
        {l.location && <div className="muted small">{l.location}</div>}
        <div className="tags">{l.sources.map((s) => <span key={s} className="tag">{SOURCE_SHORT[s]}</span>)}</div>
      </td>
      <td>
        {l.kind === "person" && <div>{l.company ?? "—"}</div>}
        {site && <a className="small" href={site} target="_blank" rel="noreferrer">{l.domain ?? site}</a>}
        {l.companyLinkedinUrl && l.kind === "company" && (
          <a className="small block" href={l.companyLinkedinUrl} target="_blank" rel="noreferrer">LinkedIn page ↗</a>
        )}
        <div className="muted small">
          {[l.industry, l.employees ? `${l.employees} employees` : l.companySize, l.followers ? `${l.followers.toLocaleString()} followers` : undefined]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </td>
      <td className="contact">
        {l.email && <a href={`mailto:${l.email}`}>{l.email}</a>}
        {l.phone && <a className="small block" href={`tel:${l.phone.replace(/\s+/g, "")}`}>{l.phone}</a>}
        {l.emailConfidence !== undefined && <span className="muted small"> {l.emailConfidence}%</span>}
        {(l.kind === "person" ? l.linkedinUrl : l.companyLinkedinUrl ? undefined : l.linkedinUrl) && (
          <a className="small block" href={l.linkedinUrl} target="_blank" rel="noreferrer">LinkedIn ↗</a>
        )}
      </td>
      <td className="why">
        {l.signals.filter((s) => s.type !== "profile").slice(0, 3).map((s, i) => (
          <div key={i} className="signal">
            {s.type === "hiring" ? "📢 " : s.type === "advertising" ? "📣 " : s.type === "listing" ? "📍 " : s.type === "post" ? "💬 " : "• "}
            {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.text}</a> : s.text}
          </div>
        ))}
        {l.scoreReasons && <div className="muted small">{l.scoreReasons.join(" · ")}</div>}
      </td>
    </tr>
  );
}
