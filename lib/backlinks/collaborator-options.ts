// BL-3: the pick lists for a backlink collaborator. Category and Country are
// type-to-pick: a typed value that matches a list entry (any case) becomes that
// entry ("saas" -> "SaaS"); anything else is kept as typed. Client-safe.

export const LINK_TYPES = ["Free", "Paid", "Guest Post", "Link Exchange"] as const;

export const WEBSITE_CATEGORIES = [
  "SaaS", "HR", "Technology", "Marketing", "Agency", "Productivity", "Business", "Finance",
  "Education", "Healthcare", "E-commerce", "News & Media", "Remote Work", "Startup", "Blog", "Directory", "Other",
];

export const COUNTRIES = [
  "India", "United States", "United Kingdom", "Canada", "Australia", "New Zealand", "Ireland", "Germany", "France",
  "Netherlands", "Belgium", "Spain", "Portugal", "Italy", "Switzerland", "Austria", "Sweden", "Norway", "Denmark",
  "Finland", "Poland", "Czech Republic", "Romania", "Greece", "Turkey", "Israel", "United Arab Emirates",
  "Saudi Arabia", "Qatar", "Egypt", "South Africa", "Nigeria", "Kenya", "Pakistan", "Bangladesh", "Sri Lanka",
  "Nepal", "Singapore", "Malaysia", "Indonesia", "Philippines", "Thailand", "Vietnam", "Japan", "South Korea",
  "China", "Hong Kong", "Taiwan", "Brazil", "Mexico", "Argentina", "Chile", "Colombia", "Peru", "Ukraine", "Russia",
];

const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The list entry a typed value matches (any case / spacing), else the value as typed (trimmed). */
export function canonicalOption(value: string | null | undefined, options: readonly string[]): string | null {
  const v = (value ?? "").trim().replace(/\s+/g, " ");
  if (!v) return null;
  return options.find((o) => key(o) === key(v)) ?? v;
}

/** Older / pasted link types onto the four (e.g. "guest post" -> "Guest Post", "exchange" -> "Link Exchange"). */
export function normalizeLinkType(value: string | null | undefined): string | null {
  const v = key(value ?? "");
  if (!v) return null;
  if (/exchange|swap|reciprocal/.test(v)) return "Link Exchange";
  if (/guest/.test(v)) return "Guest Post";
  if (/^paid|sponsor/.test(v)) return "Paid";
  if (/^free/.test(v)) return "Free";
  return canonicalOption(value, LINK_TYPES);
}
