import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { setDeepSeek, setOpenAI } from "../src/pipeline/score";

/** Routes stubbed fetch calls by host/path and records them. */
function stubFetch(routes: Record<string, (url: URL) => { status?: number; body: unknown }>) {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    const key = Object.keys(routes).find((k) => {
      const [path, search] = k.split("?");
      return `${url.host}${url.pathname}`.includes(path) && (!search || `${url.search}&`.includes(search));
    });
    if (!key) return new Response(JSON.stringify({ error: "unexpected" }), { status: 404 });
    const { status = 200, body } = routes[key](url);
    return new Response(JSON.stringify(body), { status });
  }));
  return calls;
}

const app = createApp();

const query = {
  industry: "logistics",
  sector: "freight",
  intents: ["automation"],
  locations: ["India"],
  sources: ["apollo", "linkedin_google", "google_jobs", "hunter", "meta_ads"],
  limit: 10,
};

beforeEach(() => {
  setOpenAI(null);
  setDeepSeek(null);
});
afterEach(() => vi.unstubAllGlobals());

describe("GET /api/options", () => {
  it("lists taxonomy and configured sources", async () => {
    const res = await request(app).get("/api/options").expect(200);
    expect(res.body.industries.length).toBeGreaterThan(10);
    expect(res.body.sources.every((s: any) => s.configured)).toBe(true);
    expect(res.body.ai.configured).toBe(false);
  });
});

describe("POST /api/search", () => {
  it("validates input", async () => {
    const res = await request(app).post("/api/search").send({ industry: "logistics", sources: [] }).expect(400);
    expect(res.body.error).toMatch(/at least one source/);
    await request(app).post("/api/search").send({ ...query, industry: "bogus" }).expect(400);
  });

  it("combines sources, merges duplicates, scores and reports per-source status", async () => {
    const calls = stubFetch({
      "api.apollo.io/api/v1/mixed_people/api_search": () => ({
        body: { people: [{ id: "a1", first_name: "Jane", last_name: "Doe", title: "Head of Operations", linkedin_url: "http://www.linkedin.com/in/janedoe",
          organization: { name: "Acme Freight", primary_domain: "acmefreight.com", estimated_num_employees: 80 } }] },
      }),
      "serpapi.com/search.json?engine=google_jobs": () => ({ body: { jobs_results: [{ company_name: "Acme Freight", title: "Automation Engineer", via: "LinkedIn" }] } }),
      "serpapi.com/search.json?engine=google&": () => ({
        body: { organic_results: [
          { title: "Jane Doe - Head of Operations - Acme Freight | LinkedIn", link: "https://in.linkedin.com/in/janedoe", snippet: "Leading workflow automation at Acme" },
          { title: "Sam Roy - Intern - Other Co | LinkedIn", link: "https://www.linkedin.com/in/samroy" },
        ] },
      }),
      "api.hunter.io/v2/discover": () => ({ status: 401, body: { errors: [{ details: "No user found for the API key supplied" }] } }),
      "graph.facebook.com": () => ({ body: { data: [{ page_id: "77", page_name: "Cargo Kings", ad_creative_bodies: ["Freight automation made easy"] }] } }),
    });

    const res = await request(app).post("/api/search").send(query).expect(200);
    const byId = Object.fromEntries(res.body.sources.map((s: any) => [s.source, s]));
    expect(byId.apollo).toMatchObject({ status: "ok", count: 1 });
    expect(byId.hunter.status).toBe("error");
    expect(byId.hunter.message).toContain("No user found");
    expect(byId.meta_ads).toMatchObject({ status: "ok", count: 1 });

    const jane = res.body.leads.find((l: any) => l.name === "Jane Doe");
    expect(jane.sources).toEqual(expect.arrayContaining(["apollo", "linkedin_google"]));
    expect(jane.signals.some((s: any) => s.type === "hiring")).toBe(true);
    expect(res.body.leads[0].name).toBe("Jane Doe");
    expect(res.body.scoring).toBe("keywords");

    // Keys are sent, Apollo gets bracketed arrays, and Meta gets EU countries by default.
    const apollo = calls.find((u) => u.host === "api.apollo.io")!;
    expect(apollo.searchParams.getAll("q_organization_keyword_tags[]")).toContain("freight");
    const meta = calls.find((u) => u.host === "graph.facebook.com")!;
    expect(meta.searchParams.get("ad_reached_countries")).toBe('["DE","FR","NL","IE","ES","IT"]');
    expect(meta.searchParams.get("search_terms")).toBe("freight automation");
  });

  it("uses AI scores when the model answers and falls back per lead otherwise", async () => {
    stubFetch({
      "api.apollo.io": () => ({ body: { people: [
        { id: "a1", name: "Jane Doe", title: "COO", organization: { name: "Acme" } },
        { id: "a2", name: "Raj Rao", title: "CTO", organization: { name: "Beta" } },
      ] } }),
    });
    const parse = vi.fn(async ({ messages }: any) => {
      const leads = JSON.parse(messages[1].content);
      const jane = leads.find((l: any) => l.name === "Jane Doe");
      return { choices: [{ finish_reason: "stop", message: { parsed: { scores: [{ id: jane.id, score: 91, reasons: ["COO at ideal-size freight firm"] }] } } }] };
    });
    setOpenAI({ chat: { completions: { parse } } } as any);

    const res = await request(app).post("/api/search").send({ ...query, sources: ["apollo"] }).expect(200);
    expect(parse).toHaveBeenCalledOnce();
    expect(parse.mock.calls[0][0].messages[0].content).toContain("Zynth.ai");
    expect(res.body.scoring).toBe("mixed");
    expect(res.body.leads[0]).toMatchObject({ name: "Jane Doe", score: 91, scoredBy: "ai" });
    expect(res.body.leads[1].scoredBy).toBe("keywords");
  });

  it("falls back to DeepSeek when OpenAI is out of credit, and stops calling OpenAI", async () => {
    const people = Array.from({ length: 45 }, (_, i) => ({ id: `a${i}`, name: `Person ${i}`, title: "COO", organization: { name: `Co ${i}` } }));
    stubFetch({ "api.apollo.io": () => ({ body: { people } }) });
    const parse = vi.fn(async () => {
      throw Object.assign(new Error("429 You have no credits remaining"), { status: 429 });
    });
    const create = vi.fn(async ({ messages, response_format }: any) => {
      expect(response_format).toEqual({ type: "json_object" });
      expect(messages[0].content).toContain("Reply with JSON only");
      const leads = JSON.parse(messages[1].content);
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ scores: leads.map((l: any) => ({ id: l.id, score: 77, reasons: ["COO"] })) }) } }] };
    });
    setOpenAI({ chat: { completions: { parse } } } as any);
    setDeepSeek({ chat: { completions: { create } } } as any);

    const res = await request(app).post("/api/search").send({ ...query, sources: ["apollo"], limit: 45 }).expect(200);
    expect(parse).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledTimes(3);
    expect(res.body.scoring).toBe("ai");
    expect(res.body.leads.every((l: any) => l.score === 77 && l.scoredBy === "ai")).toBe(true);
  });

  it("skips Google Jobs without an intent", async () => {
    stubFetch({});
    const res = await request(app).post("/api/search").send({ ...query, intents: [], sources: ["google_jobs"] }).expect(200);
    expect(res.body.sources[0]).toMatchObject({ status: "skipped", message: expect.stringContaining("intent") });
  });
});

describe("POST /api/sheet", () => {
  const leads = [
    { kind: "person", name: "Jane Doe", title: "COO", company: "Acme", domain: "acme.com", linkedinUrl: "https://www.linkedin.com/in/janedoe",
      score: 80, sources: ["apollo"], signals: [{ text: "=HYPERLINK(\"x\")" }], scoreReasons: ["COO"] },
    { kind: "company", name: "ShipCo", domain: "shipco.com", sources: ["hunter"], signals: [] },
  ];

  it("sends Clay-ready rows with the token and reports what was added", async () => {
    let sent: any;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ ok: true, added: 1, skipped: 1, sheetUrl: "https://docs.google.com/x" }));
    }));
    const res = await request(app).post("/api/sheet").send({ search: "Logistics / Freight", leads }).expect(200);
    expect(res.body).toEqual({ added: 1, skipped: 1, sheetUrl: "https://docs.google.com/x" });
    expect(sent.token).toBe("test-token");
    const col = (row: unknown[], name: string) => row[sent.columns.indexOf(name)];
    const [jane, ship] = sent.rows;
    expect(col(jane, "Lead Key")).toBe("https://www.linkedin.com/in/janedoe");
    expect(col(jane, "First Name")).toBe("Jane");
    expect(col(jane, "Last Name")).toBe("Doe");
    expect(col(jane, "Company Domain")).toBe("acme.com");
    expect(col(jane, "Signals")).toBe("'=HYPERLINK(\"x\")");
    expect(col(ship, "Lead Key")).toBe("company:shipco@shipco.com");
    expect(col(ship, "Company")).toBe("ShipCo");
    expect(sent.rows.every((r: unknown[]) => r.length === sent.columns.length)).toBe(true);
  });

  it("surfaces an Apps Script error as 502", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "bad token" }))));
    const res = await request(app).post("/api/sheet").send({ leads }).expect(502);
    expect(res.body.error).toMatch(/bad token/);
  });

  it("rejects an empty list", async () => {
    await request(app).post("/api/sheet").send({ leads: [] }).expect(400);
  });
});

describe("Google Maps source (Composio)", () => {
  it("searches sector × location, maps places to companies and skips closed ones", async () => {
    const bodies: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toContain("backend.composio.dev/api/v3/tools/execute/GOOGLE_MAPS_TEXT_SEARCH");
      expect((init.headers as Record<string, string>)["x-api-key"]).toBe("test-composio");
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      const places = body.arguments.textQuery.startsWith("dental clinic")
        ? [
            { id: "p1", displayName: { text: "Smile Dental" }, websiteUri: "https://www.smiledental.in/", internationalPhoneNumber: "+91 33 1234 5678",
              formattedAddress: "12 Park St, Kolkata, India", rating: 4.7, userRatingCount: 210, primaryTypeDisplayName: { text: "Dentist" },
              addressComponents: [{ longText: "Kolkata", types: ["locality"] }, { longText: "India", types: ["country"] }], googleMapsUri: "https://maps.google.com/?cid=1" },
            { id: "p2", displayName: { text: "Closed Dental" }, businessStatus: "CLOSED_PERMANENTLY" },
          ]
        : [{ id: "p1", displayName: { text: "Smile Dental" } }];
      return new Response(JSON.stringify({ successful: true, data: { places } }));
    }));
    const res = await request(app).post("/api/search")
      .send({ industry: "healthcare", sector: "dental", locations: ["Kolkata"], sources: ["google_maps"], limit: 30 }).expect(200);
    expect(res.body.sources[0]).toMatchObject({ source: "google_maps", status: "ok", count: 1 });
    expect(bodies[0]).toMatchObject({ user_id: "zynth-leadfinder", arguments: { textQuery: "dental clinic in Kolkata", maxResultCount: 20 } });
    expect(res.body.leads).toHaveLength(1);
    expect(res.body.leads[0]).toMatchObject({
      kind: "company", name: "Smile Dental", domain: "smiledental.in", phone: "+91 33 1234 5678",
      address: "12 Park St, Kolkata, India", location: "Kolkata, India", industry: "Dentist", sources: ["google_maps"],
    });
    expect(res.body.leads[0].signals[0].text).toContain("4.7★ from 210 Google reviews");
  });

  it("reports an error when both Composio and the SerpAPI fallback fail", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.includes("composio")
        ? new Response(JSON.stringify({ successful: false, error: "No connected account found" }))
        : new Response(JSON.stringify({ error: "Invalid API key" }), { status: 401 })));
    const res = await request(app).post("/api/search").send({ industry: "healthcare", sector: "dental", sources: ["google_maps"] }).expect(200);
    expect(res.body.sources[0]).toMatchObject({ status: "error", message: expect.stringContaining("Invalid API key") });
  });
});

describe("Google Maps fallback", () => {
  it("falls back to SerpAPI google_maps when Composio's quota is used up", async () => {
    const quota = JSON.stringify({ error: { code: 429, message: "Quota exceeded for quota metric 'SearchTextRequest'" } });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("composio")) return new Response(JSON.stringify({ successful: false, error: quota }));
      return new Response(JSON.stringify({ local_results: [
        { title: "Teeth Care", place_id: "c1", website: "https://teethcare.in/x?utm=1", phone: "+91 62909 41883", address: "Ballygunge, Kolkata", rating: 4.9, reviews: 1004, type: "Dental clinic" },
      ] }));
    }));
    const res = await request(app).post("/api/search")
      .send({ industry: "healthcare", sector: "dental", locations: ["Kolkata"], sources: ["google_maps"], limit: 5 }).expect(200);
    expect(res.body.sources[0]).toMatchObject({ status: "ok", count: 1 });
    expect(calls.filter((u) => u.includes("composio"))).toHaveLength(1);
    expect(calls.some((u) => u.includes("engine=google_maps") && u.includes("Kolkata"))).toBe(true);
    expect(res.body.leads[0]).toMatchObject({ name: "Teeth Care", domain: "teethcare.in", phone: "+91 62909 41883", location: "Kolkata", industry: "Dental clinic" });
  });
});

describe("APP_PASSWORD", () => {
  it("asks for the password on pages and API calls, but not on the health check", async () => {
    const { basicAuth } = await import("../src/lib/auth");
    const express = (await import("express")).default;
    const locked = express().use(basicAuth("s3cret")).get("/api/health", (_q, r) => r.json({ ok: true })).get("/api/options", (_q, r) => r.json({ ok: true }));
    await request(locked).get("/api/health").expect(200);
    const denied = await request(locked).get("/api/options").expect(401);
    expect(denied.headers["www-authenticate"]).toMatch(/^Basic/);
    await request(locked).get("/api/options").auth("anyone", "wrong").expect(401);
    await request(locked).get("/api/options").auth("anyone", "s3cret").expect(200);
  });
});
