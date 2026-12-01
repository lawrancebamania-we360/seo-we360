// AN-1: which pages are paid-ad landing pages, so the Analytics nav (and the
// Executive traffic goal) can leave out the sessions that START on them.
//
// ONLY the confirmed ad copies count as landing pages: root-level numbered
// copies of the product pages (/employee-monitoring-software-1/, -2/ ...,
// /project-management-software-2/ ...) plus any page added to LANDING_PAGES.
// "Not in the sitemap" is NOT enough on its own: that also catches /downloads/
// (customers getting the app), old blog posts moved to the root, the privacy
// policy and free tools - real, unpaid traffic. Those are reported as
// "unlisted" so the team can review them, and stay counted.
// Never landing pages: the home page, anything deeper than one segment,
// "(not set)" (common for Direct) and any other host (e.g. the product app).

/** Numbered ad copies of these root product pages are landing pages. */
const LANDING_BASES = ["employee-monitoring-software", "project-management-software"];
/** Other confirmed landing pages (root-level slugs, no slashes). Add only what the team confirms. */
const LANDING_PAGES = new Set<string>([]);

const SITEMAP_URL = "https://www.we360.ai/sitemap_index.xml";
const SITE_HOSTS = new Set(["we360.ai", "www.we360.ai"]);
const TTL_MS = 6 * 60 * 60 * 1000;

/** GA4 regex for root-level landing paths - the only ones worth asking GA4 about. */
export const ROOT_PAGE_REGEX = "^/[^/]+/?$";

export interface LandingMatcher {
  /** path = a GA4 landingPage / pagePath (query string allowed); host = GA4 hostName, when known. */
  isLanding: (path: string, host?: string | null) => boolean;
  /** A root-level site page that isn't in the sitemap and isn't a confirmed landing page - still counted, listed for review. */
  isUnlisted: (path: string, host?: string | null) => boolean;
  /** false when the sitemap couldn't be read (nothing is reported as unlisted). */
  sitemapOk: boolean;
}

let cache: { at: number; paths: Set<string> | null } | null = null;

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
  const paths = await sitemapPaths();
  const isLanding = (path: string, host?: string | null) => {
    const slug = rootSlug(path, host);
    return !!slug && (NUMBERED.test(slug) || LANDING_PAGES.has(slug));
  };
  return {
    sitemapOk: !!paths,
    isLanding,
    isUnlisted: (path, host) => {
      const slug = rootSlug(path, host);
      return !!slug && !!paths && !isLanding(path, host) && !paths.has(`/${slug}/`);
    },
  };
}
