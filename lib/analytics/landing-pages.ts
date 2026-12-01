// AN-1: which pages are paid-ad landing pages, so the Analytics nav (and the
// Executive traffic goal) can leave out the sessions that START on them.
//
// A landing page is a ROOT-LEVEL page of the marketing site (one path segment,
// e.g. /employee-monitoring-software-2/) that either
//   - is a numbered variant (ends in -1, -2, ... - the ad copies of a page,
//     some of which ARE in the sitemap), or
//   - is not in the live sitemap (not indexed - the team's rule).
// Deliberately NOT landing pages, so organic / direct / referral traffic is
// never dropped by mistake:
//   - the home page and anything deeper than one segment (/blog/..., /guides/...)
//   - "(not set)" / empty landing pages (common for Direct sessions)
//   - any other host (e.g. the product app), when the host is known
// If the sitemap can't be read, only the numbered rule applies (it never
// widens what is dropped).

const SITEMAP_URL = "https://www.we360.ai/sitemap_index.xml";
const SITE_HOSTS = new Set(["we360.ai", "www.we360.ai"]);
const TTL_MS = 6 * 60 * 60 * 1000;

/** GA4 regex for root-level landing paths - the only ones worth asking GA4 about. */
export const ROOT_PAGE_REGEX = "^/[^/]+/?$";

export interface LandingMatcher {
  /** path = a GA4 landingPage / pagePath (query string allowed); host = GA4 hostName, when known. */
  isLanding: (path: string, host?: string | null) => boolean;
  /** false when the sitemap couldn't be read (only the numbered rule is applied). */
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

export async function getLandingMatcher(): Promise<LandingMatcher> {
  const paths = await sitemapPaths();
  return {
    sitemapOk: !!paths,
    isLanding: (path, host) => {
      if (host && !SITE_HOSTS.has(host.toLowerCase())) return false;
      const p = normalizePath(path);
      const segs = p.split("/").filter(Boolean);
      if (segs.length !== 1) return false;               // home page, or a /blog/... style page
      if (/-\d+$/.test(segs[0])) return true;            // numbered ad copy (-1, -2, ...)
      return !!paths && !paths.has(p);                   // not in the sitemap = not indexed
    },
  };
}
