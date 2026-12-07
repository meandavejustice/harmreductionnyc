export const CATEGORIES = {
  "syringe-services": "Syringe services & drop-ins",
  "overdose-prevention": "Overdose prevention centers",
  "naloxone-drug-checking": "Naloxone, test strips & drug checking",
  hotlines: "Hotlines",
  treatment: "Treatment on demand",
  "sexual-health": "HIV, HCV & sexual health",
  "health-care": "Medical, dental & wound care",
  "housing-shelter": "Housing & shelter",
  "cold-weather": "Code Blue, warming & coats",
  "food-benefits": "Food & benefits",
  hygiene: "Showers, laundry & hygiene",
  "phones-internet": "Phones, charging & Wi-Fi",
  "documents-mail": "IDs, documents & mail",
  legal: "Legal help",
  "community-specific": "Youth, LGBTQ+, sex workers & women",
  "training-advocacy": "Training & advocacy",
} as const;

export type Category = keyof typeof CATEGORIES;

export const BOROUGHS = [
  "Manhattan",
  "Bronx",
  "Brooklyn",
  "Queens",
  "Staten Island",
  "Citywide",
  "Statewide",
  "National",
] as const;

export type Borough = (typeof BOROUGHS)[number];

export interface Resource {
  name: string;
  category: Category;
  boroughs: Borough[];
  description: string;
  url: string;
  phone: string | null;
  address: string | null;
  services: string[];
  verified_from: string;
  /** ISO date the entry was last checked against its source. */
  verified_on: string;
  confidence: "high" | "medium";
  /** Shown to visitors: hours, what to bring, what to ask for. Never where the info came from. */
  notes: string | null;
  /** For volunteers only, never rendered: where facts came from, conflicts between sources. */
  source_notes?: string;
}
