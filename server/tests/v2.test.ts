import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { setDeepSeek, setOpenAI } from "../src/pipeline/score";
import { parseFollowers, parseLinkedinJob, postAuthor } from "../src/v2/linkedin";

const app = createApp();
beforeEach(() => {
  setOpenAI(null);
  setDeepSeek(null);
});
afterEach(() => vi.unstubAllGlobals());

/** Answers SerpAPI Google calls by which site: the query targets, and records the queries. */
function stubGoogle(bySite: Record<string, any[]>) {
  const queries: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const q = new URL(input).searchParams.get("q") ?? "";
    queries.push(q);
    const site = Object.keys(bySite).find((s) => q.startsWith(`site:${s}`));
    return new Response(JSON.stringify({ organic_results: site ? bySite[site] : [] }));
  }));
  return queries;
}

const base = { industry: "healthcare", sector: "dental", locations: ["Kolkata"] };

describe("LinkedIn parsers", () => {
  it("reads followers, job posts and post authors", () => {
    expect(parseFollowers("16.1K+ followers")).toBe(16100);
    expect(parseFollowers("140+ followers")).toBe(140);
    expect(parseLinkedinJob({ link: "https://in.linkedin.com/jobs/view/dental-receptionist-4496417288",
      title: "Dental Receptionist/Assistant at Flawless Arch Dental Clinic",
      snippet: "Apply for Dental Receptionist/Assistant at Flawless Arch Dental Clinic in Delhi, India ... front desk" }))
      .toEqual({ role: "Dental Receptionist/Assistant", company: "Flawless Arch Dental Clinic", location: "Delhi, India" });
    expect(parseLinkedinJob({ link: "https://in.linkedin.com/jobs/dental-front-desk-jobs", title: "Dental Front Desk Jobs" })).toBeNull();
    expect(postAuthor("https://www.linkedin.com/posts/dr-suhaib-ahmed-bds-mba-9ba84514a_this-is-activity-7397")).toEqual({
      name: "Dr. Suhaib Ahmed Bds Mba", kind: "person", url: "https://www.linkedin.com/in/dr-suhaib-ahmed-bds-mba-9ba84514a" });
    expect(postAuthor("https://www.linkedin.com/posts/medoscloud_dentalclinic-activity-75276")).toMatchObject({ name: "Medoscloud", kind: "company" });
  });
});

describe("v2 LinkedIn flow", () => {
  it("step 1 finds company pages per size band and marks quality and value", async () => {
    const queries = stubGoogle({
      "linkedin.com/company": [
        { title: "White Zone Dental Clinic | LinkedIn", link: "https://in.linkedin.com/company/white-zone-dental-clinic",
          snippet: "White Zone is a dental clinic in Kolkata ...", displayed_link: "1.2K+ followers" },
        { title: "Jobs at X", link: "https://in.linkedin.com/company/x/jobs" },
      ],
    });
    const res = await request(app).post("/api/v2/companies").send({ ...base, employeeRanges: ["11,50"], limit: 10 }).expect(200);
    expect(queries[0]).toBe('site:linkedin.com/company ("dental clinic" OR "dentistry") ("Kolkata") ("11-50 employees")');
    expect(res.body.searchesUsed).toBe(1);
    expect(res.body.leads).toHaveLength(1);
    expect(res.body.leads[0]).toMatchObject({
      kind: "company", name: "White Zone Dental Clinic", companySize: "11-50 employees", followers: 1200, location: "Kolkata",
      companyLinkedinUrl: "https://www.linkedin.com/company/white-zone-dental-clinic", value: "low", scoredBy: "keywords",
    });
    expect(["hot", "warm", "cold"]).toContain(res.body.leads[0].tier);
  });

  it("step 2 adds hiring and post signals, merging jobs onto known companies", async () => {
    stubGoogle({
      "linkedin.com/jobs/view": [{ link: "https://in.linkedin.com/jobs/view/front-desk-1", title: "Front Desk Executive at White Zone Dental Clinic",
        snippet: "Apply for Front Desk Executive at White Zone Dental Clinic in Kolkata, India ..." }],
      "linkedin.com/posts": [{ link: "https://www.linkedin.com/posts/dr-asha-rao-1a2b3c4d_whatsapp-activity-1", title: "Dr. Asha Rao on LinkedIn",
        snippet: "Our clinic gets 200 WhatsApp queries a day and we can't keep up" }],
    });
    const company = { id: "c1", kind: "company", name: "White Zone Dental Clinic", company: "White Zone Dental Clinic", sources: ["linkedin_google"], signals: [], externalIds: {} };
    const res = await request(app).post("/api/v2/signals").send({ ...base, companies: [company] }).expect(200);
    const wz = res.body.leads.find((l: any) => l.name === "White Zone Dental Clinic");
    expect(wz.id).toBe("c1");
    expect(wz.signals[0]).toMatchObject({ type: "hiring", text: "Hiring: Front Desk Executive (LinkedIn job)" });
    const asha = res.body.leads.find((l: any) => l.name === "Dr. Asha Rao");
    expect(asha).toMatchObject({ kind: "person", linkedinUrl: "https://www.linkedin.com/in/dr-asha-rao-1a2b3c4d" });
    expect(asha.scoreReasons.join(" ")).toMatch(/LinkedIn post about whatsapp/);
    expect(res.body.searchesUsed).toBe(2);
  });

  it("step 3 finds decision makers tied to the picked company and copies its signals", async () => {
    const queries = stubGoogle({
      "linkedin.com/in": [
        { link: "https://in.linkedin.com/in/rahul-sen", title: "Rahul Sen - Founder - White Zone Dental Clinic | LinkedIn", snippet: "Founder at White Zone Dental Clinic" },
        { link: "https://in.linkedin.com/in/someone-else", title: "Someone Else - CEO - Other Co | LinkedIn", snippet: "CEO at Other Co" },
      ],
    });
    const company = { id: "c1", kind: "company", name: "White Zone Dental Clinic", company: "White Zone Dental Clinic", sources: ["linkedin_google"],
      signals: [{ source: "linkedin_google", type: "hiring", text: "Hiring: Front Desk Executive (LinkedIn job)" }], externalIds: {} };
    const res = await request(app).post("/api/v2/people").send({ ...base, companies: [company] }).expect(200);
    expect(queries[0]).toContain('site:linkedin.com/in "White Zone Dental Clinic" ("Founder" OR');
    expect(res.body.leads).toHaveLength(1);
    expect(res.body.leads[0]).toMatchObject({ kind: "person", name: "Rahul Sen", title: "Founder", company: "White Zone Dental Clinic" });
    expect(res.body.leads[0].signals.some((s: any) => s.type === "hiring")).toBe(true);
  });

  it("validates picked companies", async () => {
    await request(app).post("/api/v2/people").send({ ...base, companies: [] }).expect(400);
  });
});

describe("SerpAPI timeouts", () => {
  it("retries a timed-out Google search once", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      return new Response(JSON.stringify({ organic_results: [
        { title: "White Zone Dental Clinic | LinkedIn", link: "https://in.linkedin.com/company/white-zone-dental-clinic", snippet: "Kolkata" },
      ] }));
    }));
    const res = await request(app).post("/api/v2/companies").send({ ...base, limit: 5 }).expect(200);
    expect(calls).toBe(2);
    expect(res.body.leads).toHaveLength(1);
  });
});
