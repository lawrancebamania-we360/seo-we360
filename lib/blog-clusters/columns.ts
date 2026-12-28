// BC-5..BC-7: the columns a cluster paste understands, the names each one is
// recognised by (planning sheets name them differently: "Vol/mo (US)", "Search
// volume", "Keyword"...), the downloadable format, and the column mapping the
// paste dialogs let people adjust. The server parser and the dialogs share it.
// Client-safe.

export interface ClusterField {
  /** The canonical header the server parser reads (lower-case). */
  header: string;
  /** Shown in the mapping dropdown and the downloaded format. */
  label: string;
  /** Other names it's recognised by (lower-case, spaces collapsed). */
  aliases: string[];
}

export const CLUSTER_FIELDS: ClusterField[] = [
  { header: "content title", label: "Content Title", aliases: ["title", "post title", "blog title", "page title", "topic"] },
  { header: "category", label: "Category", aliases: ["group", "section"] },
  { header: "blog category", label: "Blog Category", aliases: [] },
  { header: "funnel stage", label: "Funnel Stage", aliases: ["funnel", "stage"] },
  { header: "content type", label: "Content Type", aliases: ["type", "format", "page type"] },
  { header: "primary keyword", label: "Primary Keyword", aliases: ["keyword", "target keyword", "focus keyword", "main keyword", "primary kw", "head term"] },
  { header: "vol/mo", label: "Vol/mo", aliases: ["vol/mo (us)", "volume", "search volume", "monthly volume", "monthly search volume", "msv", "vol", "us volume", "volume (us)", "us vol/mo", "avg. monthly searches", "avg monthly searches", "primary keyword volume", "keyword volume"] },
  { header: "serp verdict", label: "SERP Verdict", aliases: ["serp", "serp note", "serp notes"] },
  { header: "h2 candidates", label: "H2 Candidates", aliases: ["h2", "h2s", "outline", "headings"] },
  { header: "faq candidates", label: "FAQ Candidates", aliases: ["faq candidates (source tag)", "faq", "faqs"] },
  { header: "interlinks to (slugs)", label: "Interlinks To (slugs)", aliases: ["interlinks to", "links to"] },
  { header: "interlinks from (slugs)", label: "Interlinks From (slugs)", aliases: ["interlinks from", "links from"] },
  { header: "meta description", label: "Meta Description", aliases: ["meta", "description", "meta desc"] },
  { header: "url slug", label: "URL Slug", aliases: ["slug", "url", "page url"] },
  { header: "primary cta", label: "Primary CTA", aliases: ["cta"] },
  { header: "gsc queries", label: "GSC Queries", aliases: [] },
  { header: "link to hub anchor", label: "Link to Hub Anchor", aliases: [] },
  { header: "hub link anchor", label: "Hub Link Anchor", aliases: [] },
  { header: "anchor variants", label: "Anchor Variants", aliases: [] },
];

/** How many "Supporting Keyword N / Volume N" pairs the mapping and the format offer. */
export const SUPPORTING_PAIRS = 15;

export const normalizeColumn = (h: string) => h.trim().toLowerCase().replace(/\s+/g, " ");

/** The canonical header a sheet column is recognised as, or null to ignore it. */
export function matchColumn(raw: string): string | null {
  const h = normalizeColumn(raw);
  if (!h) return null;
  const sk = /^(?:supporting|secondary) (?:keyword|kw) ?(\d+)$/.exec(h);
  if (sk) return `supporting keyword ${Number(sk[1])}`;
  const vol = /^(?:volume|vol|sv) ?(\d+)$/.exec(h);
  if (vol) return `volume ${Number(vol[1])}`;
  for (const f of CLUSTER_FIELDS) if (f.header === h || f.aliases.includes(h)) return f.header;
  return null;
}

/** Every mapping choice: the fields, then the supporting keyword / volume pairs. */
export function mappingOptions(): { value: string; label: string }[] {
  const out = CLUSTER_FIELDS.map((f) => ({ value: f.header, label: f.label }));
  for (let n = 1; n <= SUPPORTING_PAIRS; n++) {
    out.push({ value: `supporting keyword ${n}`, label: `Supporting Keyword ${n}` });
    out.push({ value: `volume ${n}`, label: `Volume ${n} (of supporting keyword ${n})` });
  }
  return out;
}

/** The sheet's header cells (first non-empty line, tab-separated). */
export function pastedHeaders(text: string): string[] {
  const first = text.replace(/\r\n/g, "\n").split("\n").find((l) => l.trim());
  return first ? first.split("\t").map((c) => c.trim()) : [];
}

/**
 * The canonical header for each column: a person's choice where they made one,
 * else the automatic match. Each field is used once: a person's choice wins,
 * and an automatic match that would repeat a field is ignored. "" = ignore.
 */
export function resolveMapping(headers: string[], overrides: Record<number, string>): string[] {
  const used = new Set<string>();
  const out = headers.map((_, i) => {
    const pick = overrides[i];
    if (pick === undefined) return null;
    if (!pick || used.has(pick)) return "";
    used.add(pick);
    return pick;
  });
  return out.map((v, i) => {
    if (v !== null) return v;
    const auto = matchColumn(headers[i]) ?? "";
    if (!auto || used.has(auto)) return "";
    used.add(auto);
    return auto;
  });
}

/** The paste with its header row rewritten to the chosen columns, ready for the server parser. */
export function applyMapping(text: string, mapping: string[]): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const idx = lines.findIndex((l) => l.trim());
  if (idx < 0) return text;
  lines[idx] = mapping.map((m) => m || "~ignore").join("\t");
  return lines.join("\n");
}

/** The downloadable format: one header row. */
export function formatCsv(): string {
  const cols = CLUSTER_FIELDS.filter((f) => !["gsc queries", "link to hub anchor", "hub link anchor", "anchor variants"].includes(f.header)).map((f) => f.label);
  const at = cols.indexOf("SERP Verdict") + 1;
  const pairs: string[] = [];
  for (let n = 1; n <= 5; n++) pairs.push(`Supporting Keyword ${n}`, `Volume ${n}`);
  cols.splice(at, 0, ...pairs);
  return cols.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",") + "\n";
}

/**
 * BC-8: planning-sheet columns the dashboard doesn't use but expects to see
 * (row numbers, notes, difficulty, owner...). They're ignored quietly instead
 * of being flagged as "not recognised".
 */
const KNOWN_EXTRAS = new Set([
  "#", "no", "no.", "s.no", "s. no", "sr no", "sr. no", "sl no", "remarks", "notes", "note", "comments", "kd",
  "keyword difficulty", "difficulty", "global vol/mo", "global volume", "global vol", "doc", "docs", "document",
  "owner", "writer", "assignee", "assigned to", "status", "priority", "date", "due date", "interlinks to count",
  "interlinks from count", "interlinks to (anchor keyword -> url)", "interlinks from (anchor keyword <- url)",
]);

export function isKnownExtra(raw: string): boolean {
  return KNOWN_EXTRAS.has(normalizeColumn(raw));
}

/** Columns that are neither recognised nor a known extra - the ones a person should look at. */
export function unrecognisedColumns(headers: string[]): number[] {
  return headers.flatMap((h, i) => (h.trim() && !matchColumn(h) && !isKnownExtra(h) ? [i] : []));
}
