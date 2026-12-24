# Zynth.ai Lead Finder

Pick an **industry**, optionally a **sector** and a **buying intent** (e.g. *Automation*), and get a
ranked list of leads for Zynth.ai, merged from several sources:

| Source | What it gives | Key needed |
|---|---|---|
| **Apollo.io** | People at companies in the sector, filtered by title, location and company size. | `APOLLO_API_KEY` (master key) |
| **Google Maps** | Local businesses for the sector and location (e.g. *dental clinic in Kolkata*): website, phone, address, rating and review count. Companies only; Clay finds the people from the domain. Tries Composio's Google Maps connection first and falls back to SerpAPI's Google Maps engine (Composio's Google quota is shared across its customers and often runs out). | `COMPOSIO_API_KEY` and/or `SERPAPI_API_KEY` |
| **LinkedIn (via Google)** | Public LinkedIn profiles that match the titles, sector and intent, found through Google search. LinkedIn itself is never scraped. | `SERPAPI_API_KEY` |
| **Hunter.io** | Companies matching a plain-English description (Discover). | `HUNTER_API_KEY` |
| **Google Jobs** | **Hiring intent:** companies in the sector with open roles like "automation engineer" or "RPA developer". | `SERPAPI_API_KEY` |
| **Meta Ad Library** | **Budget signal:** businesses running Facebook/Instagram ads with sector or intent terms. | `META_ACCESS_TOKEN` |

Every key is optional: the tool runs with any subset, and the UI shows which sources are set up.

## How a search works

1. **Resolve.** The industry, sector and intent become search keywords, target buyer titles
   (e.g. *Automation* → Head of Operations, COO, Head of Automation) and hiring titles
   (see `server/src/domain/taxonomy.ts`).
2. **Fetch.** All selected sources run in parallel. A failing source (bad key, rate limit)
   shows its error in the UI but never fails the search.
3. **Merge.** Duplicates across sources collapse into one lead, matched by LinkedIn URL, email, domain
   or name plus company. Company signals such as hiring or ads are copied onto the people who work there.
4. **Score.** Each lead gets a 0–100 fit score against the Zynth.ai profile
   (`server/src/config/zynthProfile.ts`) and the chosen intent. With `OPENAI_API_KEY` set the model scores leads in batches;
   without it, or if a call fails, a transparent keyword scorer takes over. Either way the
   reasons are shown.
5. **Send to the sheet.** Filter by score and type, then **Add to Google Sheet** (or export to CSV).
   This tool does not find emails: Clay enriches the sheet afterwards.

## Google Sheet → Clay

Leads are appended to a Google Sheet that Clay reads and enriches with emails.

1. Create a Google Sheet. Open **Extensions → Apps Script**, paste `integrations/google-sheet/Code.gs`,
   and change `TOKEN` to a long random string.
2. **Deploy → New deployment → Web app**: *Execute as* **Me**, *Who has access* **Anyone**. Authorize, copy the web app URL.
3. In `server/.env` set `GOOGLE_SHEET_WEBHOOK_URL` (the web app URL), `GOOGLE_SHEET_TOKEN` (same token) and,
   optionally, `GOOGLE_SHEET_URL` (the sheet's link). Restart the server.
4. In Clay, import the sheet's **Leads** tab. Map **First Name**, **Last Name**, **Company Domain** and
   **LinkedIn URL** into the email-finder enrichment.

Rows are keyed by **Lead Key** (LinkedIn URL, else type + name + company): a lead already in the sheet is
skipped, so running the same search again adds only new leads. After editing `Code.gs`, deploy a new version
(**Manage deployments → Edit → New version**) or the old code keeps running.

## Quick start

Requires Node.js 20+.

```bash
npm run install:all
cp server/.env.example server/.env    # add the keys you have
npm run dev:server                    # API on http://localhost:4100
npm run dev:client                    # UI on  http://localhost:5174
```

Production (one process serves API + UI): `npm run build && npm start`, or `docker build -t zynth-leadfinder .`.

### Deploy to Render

`render.yaml` describes the service. In Render: **New → Blueprint**, pick this repo, then fill in the secrets it asks for
(at least `APP_PASSWORD` and `SERPAPI_API_KEY`; `DEEPSEEK_API_KEY` or `OPENAI_API_KEY` for AI scoring). The app is behind a
browser login (any user name, `APP_PASSWORD`), and refuses to start in production without one, since every search spends
API credit. The free plan sleeps when idle, so the first visit after a while takes about a minute.

Tests: `npm test` (provider parsing, merging, scoring and the full search API, with all HTTP stubbed).

## Tailor it to Zynth.ai

- **What Zynth sells / who buys it:** edit `DEFAULT_PROFILE` in `server/src/config/zynthProfile.ts`,
  or set `ZYNTH_PROFILE_PATH` to a JSON file with the same fields. The AI and keyword scorers both use it.
- **Industries, sectors, intents:** add entries in `server/src/domain/taxonomy.ts`. Keywords,
  buyer titles and hiring titles for each intent live there.

## API

- `GET /api/options`: taxonomy, which sources are configured, scoring mode.
- `POST /api/search`: body
  `{ industry, sector?, intents[], customIntent?, locations[], employeeRanges["11,50"], titles[], sources[], limit, adCountries[] }`
  returns `{ leads[], sources[{source,status,message,count}], scoring, tookMs, query }`.
- `POST /api/sheet`: body `{ search, leads[] }` appends leads to the Google Sheet; returns `{ added, skipped, sheetUrl? }`.

## Notes and limits

- **LinkedIn:** there is no public LinkedIn lead-search API, and scraping it breaks LinkedIn's
  terms and gets accounts banned. This tool uses Apollo's licensed data plus Google results for
  public profiles instead.
- **Apollo:** People API Search needs a **master** API key and returns no emails, and sometimes
  hides last names. Clay fills these in from the sheet.
- **Hunter:** Discover is available on some plans only. A `no_discover_access` error appears as
  that source's error in the UI.
- **Meta Ad Library:** commercial (non-political) ads are only returned if they reached the EU, so
  the default countries are DE, FR, NL, IE, ES and IT. The token's account must have completed Ad Library API identity
  confirmation.
- **Unverified field names:** provider response fields are mapped from each API's documented
  shape, defensively, but have not been checked against live accounts. If a source returns 0 leads
  where you expect some, check its mapper in `server/src/providers/`.
- **Compliance:** follow GDPR/CAN-SPAM and each provider's terms when you email these leads.
