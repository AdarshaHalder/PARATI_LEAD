import { describe, expect, it } from "vitest";
import { resolveQuery } from "../src/domain/taxonomy";
import type { SearchQuery } from "../src/domain/types";
import { buildUrl, redact } from "../src/lib/http";
import { cleanLinkedinUrl, makeLead } from "../src/lib/normalize";
import { mergeLeads } from "../src/pipeline/merge";
import { keywordScore } from "../src/pipeline/score";
import { mapApolloPerson } from "../src/providers/apollo";
import { mapSerpPlace, ownDomain } from "../src/providers/googleMaps";
import { discoverQuery } from "../src/providers/hunter";
import { mapAdsToCompanies } from "../src/providers/metaAds";
import { linkedinXrayQuery, mapJob, parseLinkedinTitle } from "../src/providers/serpapi";

const base: SearchQuery = {
  industry: "logistics",
  sector: "freight",
  intents: ["automation"],
  locations: ["India"],
  employeeRanges: ["11,50"],
  titles: [],
  sources: ["apollo"],
  limit: 20,
  adCountries: [],
};

describe("resolveQuery", () => {
  it("expands sector and intent into keywords and buyer titles", () => {
    const q = resolveQuery(base);
    expect(q.sectorLabel).toBe("Freight & Shipping");
    expect(q.marketKeywords).toContain("freight");
    expect(q.intentKeywords).toContain("workflow automation");
    expect(q.intentHiringTitles).toContain("automation engineer");
    expect(q.targetTitles).toContain("Head of Operations");
  });
  it("uses explicit titles, custom intent, and whole-industry keywords without a sector", () => {
    const q = resolveQuery({ ...base, sector: undefined, intents: [], customIntent: "WhatsApp bots", titles: ["Founder"] });
    expect(q.targetTitles).toEqual(["Founder"]);
    expect(q.intentKeywords).toEqual(["whatsapp bots"]);
    expect(q.marketKeywords).toEqual(expect.arrayContaining(["logistics", "freight"]));
  });
  it("rejects unknown ids", () => {
    expect(() => resolveQuery({ ...base, industry: "nope" })).toThrow(/Unknown industry/);
    expect(() => resolveQuery({ ...base, sector: "dental" })).toThrow(/Unknown sector/);
    expect(() => resolveQuery({ ...base, intents: ["x"] })).toThrow(/Unknown intent/);
  });
});

describe("http helpers", () => {
  it("builds bracket arrays and redacts secrets", () => {
    const url = buildUrl("https://x.test/a", { t: ["a b", "c"], page: 1, skip: undefined, api_key: "SECRET" }, true);
    expect(url).toBe("https://x.test/a?t%5B%5D=a+b&t%5B%5D=c&page=1&api_key=SECRET");
    expect(redact(url)).not.toContain("SECRET");
  });
});

describe("provider mappers", () => {
  it("maps an Apollo person, hiding the unlock placeholder email", () => {
    const l = mapApolloPerson({
      id: "p1", first_name: "Asha", last_name_obfuscated: "R***", title: "COO", has_email: true,
      email: "email_not_unlocked@domain.com", city: "Pune", country: "India",
      organization: { name: "FastFreight", primary_domain: "fastfreight.in", estimated_num_employees: 40, industry: "logistics" },
    });
    expect(l).toMatchObject({ kind: "person", name: "Asha R***", company: "FastFreight", domain: "fastfreight.in", emailAvailable: true, employees: 40, location: "Pune, India" });
    expect(l.email).toBeUndefined();
    expect(l.externalIds.apollo).toBe("p1");
  });

  it("parses LinkedIn result titles", () => {
    expect(parseLinkedinTitle("Jane Doe - Head of Operations - Acme Logistics | LinkedIn")).toEqual({ name: "Jane Doe", title: "Head of Operations", company: "Acme Logistics" });
    expect(parseLinkedinTitle("Raj Mehta – Acme | LinkedIn")).toEqual({ name: "Raj Mehta", title: undefined, company: "Acme" });
    expect(parseLinkedinTitle("Raj Mehta - COO at Acme | LinkedIn")).toEqual({ name: "Raj Mehta", title: "COO at Acme", company: "Acme" });
  });

  it("builds a LinkedIn x-ray query", () => {
    const q = linkedinXrayQuery(resolveQuery(base));
    expect(q).toMatch(/^site:linkedin\.com\/in \("Head of Operations" OR/);
    expect(q).toContain('"freight"');
    expect(q).toContain('("India")');
  });

  it("maps Google Jobs, Hunter and Meta results", () => {
    const job = mapJob({ company_name: "ShipCo", title: "Automation Engineer", via: "LinkedIn", location: "Mumbai" }, "automation engineer freight")!;
    expect(job.signals[0]).toMatchObject({ type: "hiring", text: "Hiring: Automation Engineer (LinkedIn)" });

    const ads = mapAdsToCompanies([
      { page_id: "9", page_name: "ShipCo", ad_creative_bodies: ["Ship faster"], ad_delivery_start_time: "2026-11-01T00:00:00+0000" },
      { page_id: "9", page_name: "ShipCo", ad_creative_bodies: ["Another"] },
    ]);
    expect(ads).toHaveLength(1);
    expect(ads[0].signals).toHaveLength(2);
    expect(ads[0].signals[0].text).toContain("since 2026-11-01");

    expect(discoverQuery(resolveQuery(base))).toBe("Freight & Shipping companies in India with 11-50 employees interested in automation, workflow automation, process automation");
  });
});

describe("mergeLeads", () => {
  it("merges the same person across sources and shares company signals", () => {
    const apollo = makeLead({ source: "apollo", kind: "person", name: "Jane Doe", title: "COO", company: "Acme Logistics Pvt Ltd", domain: "acme.in", linkedinUrl: "https://in.linkedin.com/in/JaneDoe/?x=1" });
    const google = makeLead({ source: "linkedin_google", kind: "person", name: "Jane Doe", company: "Acme Logistics", linkedinUrl: "https://www.linkedin.com/in/janedoe" });
    const hunter = makeLead({ source: "hunter", kind: "person", name: "Jane Doe", company: "Acme", domain: "acme.in", email: "jane@acme.in" });
    const jobs = makeLead({ source: "google_jobs", kind: "company", name: "Acme Logistics", company: "Acme Logistics", signals: [{ source: "google_jobs", type: "hiring", text: "Hiring: RPA Developer" }] });
    const out = mergeLeads([apollo, google, hunter, jobs]);
    expect(out).toHaveLength(2);
    const jane = out.find((l) => l.kind === "person")!;
    expect(jane.sources).toEqual(["apollo", "linkedin_google", "hunter"]);
    expect(jane.email).toBe("jane@acme.in");
    expect(jane.signals.map((s) => s.text)).toContain("Acme Logistics: Hiring: RPA Developer");
    expect(cleanLinkedinUrl("https://in.linkedin.com/in/JaneDoe/?x=1")).toBe("https://www.linkedin.com/in/janedoe");
  });

  it("does not merge different people with obfuscated names", () => {
    const a = makeLead({ source: "apollo", kind: "person", name: "Raj S***", company: "X", externalIds: { apollo: "1" } });
    const b = makeLead({ source: "apollo", kind: "person", name: "Raj S***", company: "X", externalIds: { apollo: "2" } });
    expect(mergeLeads([a, b])).toHaveLength(2);
  });
});

describe("keywordScore", () => {
  it("ranks an intent-matched decision maker above an unrelated contact", () => {
    const q = resolveQuery(base);
    const strong = makeLead({ source: "apollo", kind: "person", name: "A", title: "Head of Operations", employees: 120, email: "a@x.com",
      signals: [{ source: "google_jobs", type: "hiring", text: "Hiring: Automation Engineer" }] });
    const weak = makeLead({ source: "apollo", kind: "person", name: "B", title: "Intern", employees: 3 });
    const s1 = keywordScore(strong, q);
    const s2 = keywordScore(weak, q);
    expect(s1.score).toBeGreaterThan(70);
    expect(s2.score).toBeLessThan(25);
    expect(s1.reasons).toEqual(expect.arrayContaining(["Target buyer title (Head of Operations)", "Hiring for intent-related roles"]));
  });
});


describe("Google Maps mapping and scoring", () => {
  it("drops non-company hosts as domains but keeps the website", () => {
    expect(ownDomain("https://sites.google.com/view/x")).toBeUndefined();
    expect(ownDomain("https://www.facebook.com/clinic")).toBeUndefined();
    expect(ownDomain("https://smile.in/a")).toBe("https://smile.in/a");
    const l = mapSerpPlace({ title: "X Dental", website: "https://sites.google.com/view/x", reviews: 700, rating: 4.8 }, "dental clinic in Kolkata", "Kolkata")!;
    expect(l.domain).toBeUndefined();
    expect(l.website).toBe("https://sites.google.com/view/x");
  });

  it("scores busy businesses with their own website higher", () => {
    const q = resolveQuery({ ...base, industry: "healthcare", sector: "dental" });
    const busy = mapSerpPlace({ title: "Busy Dental", website: "https://busy.in", reviews: 900, rating: 4.9, type: "Dental clinic" }, "dental clinic in Kolkata")!;
    const tiny = mapSerpPlace({ title: "Tiny Dental", reviews: 5, rating: 5, type: "Dental clinic" }, "dental clinic in Kolkata")!;
    expect(keywordScore(busy, q).score).toBeGreaterThan(keywordScore(tiny, q).score + 15);
    expect(keywordScore(busy, q).reasons.join(" ")).toMatch(/900 Google reviews/);
  });
});
