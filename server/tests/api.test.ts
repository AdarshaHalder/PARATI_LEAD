import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { setOpenAI } from "../src/pipeline/score";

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

beforeEach(() => setOpenAI(null));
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

  it("enriches top people with emails when asked", async () => {
    const calls = stubFetch({
      "mixed_people/api_search": () => ({ body: { people: [{ id: "a1", first_name: "Jane", last_name_obfuscated: "D***", title: "COO", has_email: true, organization: { name: "Acme" } }] } }),
      "people/match": () => ({ body: { person: { email: "jane@acme.com", last_name: "Doe", name: "Jane Doe" } } }),
    });
    const res = await request(app).post("/api/search").send({ ...query, sources: ["apollo"], enrichEmails: true }).expect(200);
    expect(res.body.enriched).toBe(1);
    expect(res.body.leads[0]).toMatchObject({ name: "Jane Doe", email: "jane@acme.com" });
    expect(calls.some((u) => u.pathname.endsWith("/people/match") && u.searchParams.get("id") === "a1")).toBe(true);
  });

  it("skips Google Jobs without an intent", async () => {
    stubFetch({});
    const res = await request(app).post("/api/search").send({ ...query, intents: [], sources: ["google_jobs"] }).expect(200);
    expect(res.body.sources[0]).toMatchObject({ status: "skipped", message: expect.stringContaining("intent") });
  });
});
