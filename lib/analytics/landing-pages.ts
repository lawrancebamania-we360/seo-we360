// AN-1: which pages are paid-ad landing pages, so the Analytics nav (and the
// Executive traffic goal) can leave out the sessions that START on them.
//
// AN-4: a landing page is any page in the CMS (Payload, cms.we360.ai) "Landing
// Pages" collection that is set to noindex, plus the numbered ad copies of the
// product pages (/employee-monitoring-software-1/, -2/ ...). The CMS needs the
// same keys the Astro build uses (PAYLOAD_API_KEY + CF_ACCESS_CLIENT_ID/SECRET);
// without them, or if the CMS can't be read, the confirmed list below is used.
// "Not in the sitemap" is NOT enough on its own: that also catches /downloads/
// (customers getting the app), old blog posts moved to the root, the privacy
// policy and free tools - real, unpaid traffic. Those are reported as
// "unlisted" so the team can review them, and stay counted.
// Never landing pages: the home page, anything deeper than one segment,
// "(not set)" (common for Direct) and any other host (e.g. the product app).

/** Numbered ad copies of these root product pages are landing pages. */
const LANDING_BASES = ["employee-monitoring-software", "project-management-software"];
/** Confirmed noindex landing pages (CMS Landing Pages, checked 2026-12-01) - the fallback list. */
const CONFIRMED_LANDING = [
  "employee-monitoring-software", "employee-monitoring-software-2", "employee-monitoring-software-4",
  "project-management-software-2", "productivity-tracking",
];
const CMS_URL = (process.env.PAYLOAD_API_URL || "https://cms.we360.ai").replace(/\/$/, "");

const SITEMAP_URL = "https://www.we360.ai/sitemap_index.xml";
const SITE_HOSTS = new Set(["we360.ai", "www.we360.ai"]);
const TTL_MS = 6 * 60 * 60 * 1000;

/** GA4 regex for root-level landing paths - the only ones worth asking GA4 about. */
export const ROOT_PAGE_REGEX = "^/[^/]+/?$";

export interface LandingMatcher {
  /** true = the landing pages were read from the CMS; false = the confirmed fallback list. */
  fromCms: boolean;
  /** path = a GA4 landingPage / pagePath (query string allowed); host = GA4 hostName, when known. */
  isLanding: (path: string, host?: string | null) => boolean;
  /** A root-level site page that isn't in the sitemap and isn't a confirmed landing page - still counted, listed for review. */
  isUnlisted: (path: string, host?: string | null) => boolean;
  /** false when the sitemap couldn't be read (nothing is reported as unlisted). */
  sitemapOk: boolean;
}

let cache: { at: number; paths: Set<string> | null } | null = null;
let cmsCache: { at: number; slugs: Set<string>; fromCms: boolean } | null = null;

/** Slugs of the CMS Landing Pages set to noindex (or the confirmed list if the CMS can't be read). */
async function landingSlugs(): Promise<{ slugs: Set<string>; fromCms: boolean }> {
  if (cmsCache && Date.now() - cmsCache.at < TTL_MS) return cmsCache;
  let out = { slugs: new Set(CONFIRMED_LANDING), fromCms: false };
  const key = process.env.PAYLOAD_API_KEY;
  if (key) {
    try {
      const headers: Record<string, string> = { Authorization: `users API-Key ${key}` };
      if (process.env.CF_ACCESS_CLIENT_ID) headers["CF-Access-Client-Id"] = process.env.CF_ACCESS_CLIENT_ID;
      if (process.env.CF_ACCESS_CLIENT_SECRET) headers["CF-Access-Client-Secret"] = process.env.CF_ACCESS_CLIENT_SECRET;
      const res = await fetch(`${CMS_URL}/api/landingPages?limit=500&depth=0`, { headers, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10_000) });
      if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
        const j = (await res.json()) as { docs?: { slug?: string; meta?: { noindex?: boolean } }[] };
        const slugs = (j.docs ?? []).filter((d) => d.slug && d.meta?.noindex === true).map((d) => d.slug!.toLowerCase().replace(/^\/+|\/+$/g, ""));
        if (slugs.length) out = { slugs: new Set(slugs), fromCms: true };
      }
    } catch { /* keep the confirmed list */ }
  }
  cmsCache = { at: Date.now(), ...out };
  return out;
}

export function normalizePath(path: string): string {
  let p = (path ?? "").trim();
  if (!p || p === "(not set)") return "";
  try { if (/^https?:\/\//i.test(p)) p = new URL(p).pathname; } catch { /* keep as is */ }
  p = p.split(/[?#]/)[0].toLowerCase();
  try { p = decodeURIComponent(p); } catch { /* keep as is */ }
  if (!p.startsWith("/")) p = `/${p}`;
  if (!p.endsWith("/")) p = `${p}/`;
  return p;
}

async function fetchLocs(url: string): Promise<string[]> {
  const res = await fetch(url, { cache: "no-store", headers: { "user-agent": "Mozilla/5.0 (compatible; we360-seo-dashboard)" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`sitemap ${res.status}`);
  const xml = await res.text();
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  if (!xml.includes("<sitemapindex")) return locs;
  const children = await Promise.all(locs.map((c) => fetchLocs(c).catch(() => [] as string[])));
  return children.flat();
}

async function sitemapPaths(): Promise<Set<string> | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.paths;
  let paths: Set<string> | null = null;
  try {
    const locs = await fetchLocs(SITEMAP_URL);
    // A near-empty result means a broken fetch, not a tiny site: don't trust it.
    if (locs.length >= 50) paths = new Set(locs.map(normalizePath).filter(Boolean));
  } catch { paths = null; }
  cache = { at: Date.now(), paths };
  return paths;
}

const NUMBERED = new RegExp(`^(?:${LANDING_BASES.join("|")})-[0-9]+$`); // bases are plain [a-z-] slugs

/** The single root segment of a page on the marketing site, or null. */
function rootSlug(path: string, host?: string | null): string | null {
  if (host && !SITE_HOSTS.has(host.toLowerCase())) return null;
  const segs = normalizePath(path).split("/").filter(Boolean);
  return segs.length === 1 ? segs[0] : null;
}

export async function getLandingMatcher(): Promise<LandingMatcher> {
  const [paths, lp] = await Promise.all([sitemapPaths(), landingSlugs()]);
  const isLanding = (path: string, host?: string | null) => {
    const slug = rootSlug(path, host);
    return !!slug && (NUMBERED.test(slug) || lp.slugs.has(slug));
  };
  return {
    fromCms: lp.fromCms,
    sitemapOk: !!paths,
    isLanding,
    isUnlisted: (path, host) => {
      const slug = rootSlug(path, host);
      return !!slug && !!paths && !isLanding(path, host) && !paths.has(`/${slug}/`);
    },
  };
}
