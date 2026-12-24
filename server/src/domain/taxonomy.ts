import { getZynthProfile } from "../config/zynthProfile";
import type { ResolvedQuery, SearchQuery } from "./types";

/**
 * Industries → sectors, each with the keywords providers search on. Keywords are lowercase,
 * plain phrases: Apollo uses them as organization keyword tags, Hunter as Discover keywords,
 * Google as search terms, Meta as ad search terms.
 */
export interface Sector {
  id: string;
  label: string;
  keywords: string[];
}
export interface Industry {
  id: string;
  label: string;
  keywords: string[];
  sectors: Sector[];
}

const s = (id: string, label: string, keywords: string[]): Sector => ({ id, label, keywords });

export const INDUSTRIES: Industry[] = [
  {
    id: "healthcare", label: "Healthcare", keywords: ["healthcare"],
    sectors: [
      s("hospitals", "Hospitals & Clinics", ["hospital", "clinic", "medical center"]),
      s("healthtech", "Health Tech", ["health tech", "digital health", "telemedicine"]),
      s("pharma", "Pharma & Biotech", ["pharmaceutical", "biotech", "life sciences"]),
      s("dental", "Dental", ["dental clinic", "dentistry"]),
      s("diagnostics", "Diagnostics & Labs", ["diagnostics", "pathology lab", "medical laboratory"]),
    ],
  },
  {
    id: "finance", label: "Financial Services", keywords: ["financial services"],
    sectors: [
      s("banking", "Banking", ["banking", "bank"]),
      s("fintech", "Fintech", ["fintech", "payments"]),
      s("insurance", "Insurance", ["insurance", "insurtech"]),
      s("lending", "Lending & NBFC", ["lending", "nbfc", "loans"]),
      s("accounting", "Accounting & Tax", ["accounting", "bookkeeping", "tax services"]),
      s("wealth", "Wealth & Asset Management", ["wealth management", "asset management"]),
    ],
  },
  {
    id: "ecommerce", label: "E-commerce & Retail", keywords: ["e-commerce", "retail"],
    sectors: [
      s("d2c", "D2C Brands", ["d2c", "direct to consumer"]),
      s("marketplace", "Marketplaces", ["online marketplace"]),
      s("fashion", "Fashion & Apparel", ["fashion", "apparel"]),
      s("grocery", "Grocery & FMCG", ["grocery", "fmcg", "consumer goods"]),
      s("electronics", "Consumer Electronics", ["consumer electronics"]),
    ],
  },
  {
    id: "software", label: "Software & SaaS", keywords: ["software", "saas"],
    sectors: [
      s("b2b_saas", "B2B SaaS", ["b2b saas", "enterprise software"]),
      s("it_services", "IT Services & Consulting", ["it services", "it consulting", "software development"]),
      s("cybersecurity", "Cybersecurity", ["cybersecurity", "information security"]),
      s("devtools", "Developer Tools", ["developer tools", "devops"]),
      s("martech", "Marketing Tech", ["martech", "marketing automation"]),
    ],
  },
  {
    id: "real_estate", label: "Real Estate & Construction", keywords: ["real estate"],
    sectors: [
      s("brokerage", "Brokerage & Agencies", ["real estate agency", "real estate brokerage"]),
      s("proptech", "PropTech", ["proptech"]),
      s("construction", "Construction", ["construction", "contractor"]),
      s("property_mgmt", "Property Management", ["property management"]),
      s("architecture", "Architecture & Interiors", ["architecture", "interior design"]),
    ],
  },
  {
    id: "manufacturing", label: "Manufacturing & Industrial", keywords: ["manufacturing"],
    sectors: [
      s("automotive", "Automotive", ["automotive", "auto parts"]),
      s("electronics_mfg", "Electronics Manufacturing", ["electronics manufacturing"]),
      s("chemicals", "Chemicals", ["chemicals"]),
      s("textiles", "Textiles", ["textiles"]),
      s("industrial_machinery", "Industrial Machinery", ["industrial machinery", "industrial equipment"]),
    ],
  },
  {
    id: "logistics", label: "Logistics & Transportation", keywords: ["logistics"],
    sectors: [
      s("freight", "Freight & Shipping", ["freight", "shipping", "freight forwarding"]),
      s("warehousing", "Warehousing & Fulfilment", ["warehousing", "fulfillment"]),
      s("last_mile", "Last-mile Delivery", ["last mile delivery", "courier"]),
      s("supply_chain", "Supply Chain Software", ["supply chain"]),
    ],
  },
  {
    id: "education", label: "Education", keywords: ["education"],
    sectors: [
      s("edtech", "EdTech", ["edtech", "e-learning"]),
      s("higher_ed", "Higher Education", ["university", "college"]),
      s("k12", "Schools (K-12)", ["school", "k-12"]),
      s("training", "Corporate Training", ["corporate training", "professional training"]),
    ],
  },
  {
    id: "professional_services", label: "Professional Services", keywords: ["professional services"],
    sectors: [
      s("legal", "Legal", ["law firm", "legal services"]),
      s("consulting", "Management Consulting", ["management consulting", "business consulting"]),
      s("marketing_agency", "Marketing & Ad Agencies", ["marketing agency", "digital marketing agency", "advertising agency"]),
      s("staffing", "Staffing & Recruiting", ["staffing", "recruitment agency"]),
      s("bpo", "BPO & Outsourcing", ["bpo", "business process outsourcing", "call center"]),
    ],
  },
  {
    id: "hospitality", label: "Hospitality & Travel", keywords: ["hospitality"],
    sectors: [
      s("hotels", "Hotels & Resorts", ["hotel", "resort"]),
      s("restaurants", "Restaurants & Food Service", ["restaurant", "food service", "cloud kitchen"]),
      s("travel", "Travel Agencies & OTAs", ["travel agency", "online travel"]),
      s("events", "Events", ["event management"]),
    ],
  },
  {
    id: "media", label: "Media & Entertainment", keywords: ["media"],
    sectors: [
      s("publishing", "Publishing", ["publishing"]),
      s("digital_media", "Digital Media & Creators", ["digital media", "content creation"]),
      s("gaming", "Gaming", ["gaming", "game development"]),
      s("broadcast", "Film & Broadcast", ["film production", "broadcasting"]),
    ],
  },
  {
    id: "energy", label: "Energy & Utilities", keywords: ["energy"],
    sectors: [
      s("renewables", "Renewables", ["renewable energy", "solar", "wind energy"]),
      s("oil_gas", "Oil & Gas", ["oil and gas"]),
      s("utilities", "Utilities", ["utilities", "power distribution"]),
      s("ev", "EV & Charging", ["electric vehicles", "ev charging"]),
    ],
  },
];

/**
 * Buying intents Zynth.ai cares about. `keywords` drive search and scoring; `hiringTitles` are
 * roles whose open job posts signal the intent; `buyerTitles` are who to contact about it.
 */
export interface Intent {
  id: string;
  label: string;
  keywords: string[];
  hiringTitles: string[];
  buyerTitles: string[];
}

export const INTENTS: Intent[] = [
  {
    id: "whatsapp", label: "WhatsApp automation",
    keywords: ["whatsapp", "whatsapp business", "customer support", "chatbot", "appointment booking", "customer queries", "live chat"],
    hiringTitles: ["customer support executive", "customer care executive", "telecaller", "front desk executive", "customer service representative", "inside sales executive"],
    buyerTitles: ["Founder", "Owner", "CEO", "COO", "Head of Customer Support", "Head of Customer Experience", "Head of Marketing", "Operations Manager"],
  },
  {
    id: "automation", label: "Automation",
    keywords: ["automation", "workflow automation", "process automation", "rpa"],
    hiringTitles: ["automation engineer", "rpa developer", "process automation specialist"],
    buyerTitles: ["Head of Operations", "COO", "Head of Automation", "Director of Operations"],
  },
  {
    id: "ai_adoption", label: "AI adoption",
    keywords: ["artificial intelligence", "generative ai", "ai agents", "llm"],
    hiringTitles: ["ai engineer", "machine learning engineer", "head of ai"],
    buyerTitles: ["CTO", "Head of AI", "VP Engineering", "Founder"],
  },
  {
    id: "customer_support", label: "Customer support scaling",
    keywords: ["customer support", "customer experience", "chatbot", "help desk"],
    hiringTitles: ["customer support representative", "customer success manager", "support team lead"],
    buyerTitles: ["Head of Customer Support", "VP Customer Success", "Head of Customer Experience"],
  },
  {
    id: "sales_growth", label: "Sales & lead follow-up",
    keywords: ["sales automation", "crm", "lead generation", "revenue operations"],
    hiringTitles: ["sales development representative", "revops manager", "crm manager"],
    buyerTitles: ["VP Sales", "Head of RevOps", "Head of Growth", "CRO"],
  },
  {
    id: "digital_transformation", label: "Digital transformation",
    keywords: ["digital transformation", "modernization", "cloud migration"],
    hiringTitles: ["digital transformation manager", "erp consultant", "business analyst"],
    buyerTitles: ["Head of Digital Transformation", "CIO", "CTO"],
  },
  {
    id: "data_analytics", label: "Data & reporting",
    keywords: ["data analytics", "business intelligence", "reporting", "dashboards"],
    hiringTitles: ["data analyst", "bi developer", "analytics engineer"],
    buyerTitles: ["Head of Data", "Head of Analytics", "CFO"],
  },
  {
    id: "document_processing", label: "Document processing",
    keywords: ["document processing", "invoice processing", "ocr", "data entry"],
    hiringTitles: ["data entry operator", "accounts payable specialist", "back office executive"],
    buyerTitles: ["CFO", "Finance Controller", "Head of Operations"],
  },
];

export const EMPLOYEE_RANGES = [
  { value: "1,10", label: "1–10" },
  { value: "11,50", label: "11–50" },
  { value: "51,200", label: "51–200" },
  { value: "201,500", label: "201–500" },
  { value: "501,1000", label: "501–1,000" },
  { value: "1001,5000", label: "1,001–5,000" },
  { value: "5001,1000000", label: "5,000+" },
];

export class QueryError extends Error {}

const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

/** Expands the user's selections into the keyword/title lists every provider works from. */
export function resolveQuery(q: SearchQuery): ResolvedQuery {
  const industry = INDUSTRIES.find((i) => i.id === q.industry);
  if (!industry) throw new QueryError(`Unknown industry "${q.industry}"`);
  const sector = q.sector ? industry.sectors.find((x) => x.id === q.sector) : undefined;
  if (q.sector && !sector) throw new QueryError(`Unknown sector "${q.sector}" for industry "${industry.label}"`);

  const intents = q.intents.map((id) => {
    const intent = INTENTS.find((i) => i.id === id);
    if (!intent) throw new QueryError(`Unknown intent "${id}"`);
    return intent;
  });

  const custom = q.customIntent?.trim();
  const intentKeywords = uniq([...intents.flatMap((i) => i.keywords), ...(custom ? [custom.toLowerCase()] : [])]);
  const intentTitles = intents.flatMap((i) => i.buyerTitles);

  return {
    ...q,
    industryLabel: industry.label,
    sectorLabel: sector?.label,
    marketKeywords: sector ? sector.keywords : uniq([...industry.keywords, ...industry.sectors.flatMap((x) => x.keywords.slice(0, 1))]),
    intentKeywords,
    intentHiringTitles: uniq(intents.flatMap((i) => i.hiringTitles)),
    targetTitles: uniq(q.titles.length ? q.titles : intentTitles.length ? intentTitles : getZynthProfile().buyerTitles),
  };
}
