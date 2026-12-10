import fs from "fs";
import { z } from "zod";
import { env } from "./env";

/**
 * What Zynth.ai sells and who buys it. The scorer (AI and keyword) judges every lead against
 * this profile, so keep it accurate: edit the defaults below or point ZYNTH_PROFILE_PATH at a
 * JSON file with the same shape.
 */
export const ZynthProfileSchema = z.object({
  company: z.string(),
  offering: z.string(),
  idealCustomer: z.string(),
  buyerTitles: z.array(z.string()),
  painPoints: z.array(z.string()),
  disqualifiers: z.array(z.string()),
});
export type ZynthProfile = z.infer<typeof ZynthProfileSchema>;

export const DEFAULT_PROFILE: ZynthProfile = {
  company: "Zynth.ai",
  offering:
    "AI agents and workflow automation: automating repetitive operations, customer support, sales follow-up, " +
    "document processing and internal reporting by connecting AI to a company's existing tools.",
  idealCustomer:
    "Small and mid-sized companies (roughly 10–1,000 employees) with manual, high-volume processes and a leader " +
    "who owns operations, growth or technology and is actively looking to automate or adopt AI.",
  buyerTitles: [
    "Founder", "CEO", "COO", "CTO", "Head of Operations", "VP Operations", "Director of Operations",
    "Head of Automation", "Head of AI", "Head of Digital Transformation", "Head of Customer Support",
    "VP Sales", "Head of RevOps",
  ],
  painPoints: [
    "manual data entry", "slow customer response times", "repetitive back-office work", "scaling support without hiring",
    "disconnected tools", "lead follow-up falling through the cracks",
  ],
  disqualifiers: ["students", "job seekers", "recruiters at staffing agencies", "direct competitors selling AI automation"],
};

let cached: ZynthProfile | null = null;

export function getZynthProfile(): ZynthProfile {
  if (cached) return cached;
  if (env.ZYNTH_PROFILE_PATH) {
    const raw = JSON.parse(fs.readFileSync(env.ZYNTH_PROFILE_PATH, "utf8"));
    cached = ZynthProfileSchema.parse({ ...DEFAULT_PROFILE, ...raw });
  } else {
    cached = DEFAULT_PROFILE;
  }
  return cached;
}
