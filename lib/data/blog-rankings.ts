// BC-13 / BC-14: Blog Clusters -> Rankings. One row per live blog on the site
// (every /blog/ and /guides/ page in the live sitemap), joined to its Blog
// Clusters post (cluster, primary keyword, Ahrefs volume), its Search Console
// numbers for the chosen dates, its Google position for its own keyword, and
// the team's editable decisions (blog_tracking). Server only.

import { createClient } from "@/lib/supabase/server";
import { buildSitemapIndex, resolveSitemapUrl, toExternalUrl } from "@/lib/url";
import { getGscKeywordPagePositions, getGscPageTotalsForRange } from "@/lib/google/gsc";
import { isMissingTable } from "@/lib/team-targets/db";

export interface BlogTracking {
  updatedStatus: string | null;
  action: string | null;
  reason: string | null;
  mergeTo: string | null;
  priority: string | null;
}

export interface BlogRankingRow {
  url: string;
  urlKey: string;
  clusterId: string | null;
  clusterName: string | null;
  keyword: string | null;
  ahrefsVolume: number | null;
  /** Google position for its own keyword in the date range; null without a keyword or data. */
  ranking: number | null;
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  position: number | null;
  inTool: boolean;
  tracking: BlogTracking;
}

export interface BlogRankingsResult {
  rows: BlogRankingRow[];
  range: { start: string; end: string };
  /** false = Search Console couldn't be read (the reason says why); the rest of the table still shows. */
  gscOk: boolean;
  gscError?: string;
  /** false until migration 20261229000001 adds blog_tracking. */
  trackingReady: boolean;
}

/** Host-less path, lower-case, no trailing slash ("/blog/my-post"). */
export function blogUrlKey(url: string): string {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url.replace(/^\/+/, "")}`);
    return decodeURIComponent(u.pathname).toLowerCase().replace(/\/+$/, "") || "/";
  } catch {
    return url.trim().toLowerCase().replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  }
}

const BLOG_PATH = /^\/(blog|guides)\/[^/]+$/;

/**
 * BC-17: every URL in the site's live sitemap (follows a sitemap index). The
 * daily snapshot (url_metrics_runs.url_list) stops at 500 URLs, which cut off
 * most guides, so the live file is the source; null when it can't be read.
 */
async function liveSitemapUrls(domain: string | null): Promise<string[] | null> {
  if (!domain) return null;
  const host = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const base = `https://${host.startsWith("www.") ? host : `www.${host}`}`;
  const read = async (url: string, depth: number): Promise<string[]> => {
    const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; we360-seo-dashboard)" }, signal: AbortSignal.timeout(10_000), next: { revalidate: 3600 } });
    if (!res.ok) return [];
    const xml = await res.text();
    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    if (!xml.includes("<sitemapindex") || depth > 1) return locs;
    return (await Promise.all(locs.map((l) => read(l, depth + 1).catch(() => [] as string[])))).flat();
  };
  for (const path of ["/sitemap-index.xml", "/sitemap.xml", "/sitemap_index.xml"]) {
    try {
      const urls = await read(`${base}${path}`, 0);
      if (urls.length >= 50) return urls; // a near-empty file means a broken fetch, not a tiny site
    } catch { /* try the next name */ }
  }
  return null;
}
const EMPTY: BlogTracking = { updatedStatus: null, action: null, reason: null, mergeTo: null, priority: null };

export async function getBlogRankings(projectId: string, range: { start: string; end: string }): Promise<BlogRankingsResult> {
  const supabase = await createClient();

  const [{ data: run }, { data: project }] = await Promise.all([
    supabase.from("url_metrics_runs").select("url_list").eq("project_id", projectId).order("run_date", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("projects").select("gsc_property_url, domain").eq("id", projectId).maybeSingle(),
  ]);
  const snapshot = ((run as { url_list: string[] | null } | null)?.url_list ?? []);
  const liveUrls = await liveSitemapUrls((project as { domain: string | null } | null)?.domain ?? null);
  const sitemap = liveUrls ?? snapshot;
  // Posts are matched against both lists, so a page missing from one is still found.
  const sitemapIndex = buildSitemapIndex([...sitemap, ...snapshot]);

  // Live blogs: one row per /blog/<slug> or /guides/<slug> page in the sitemap.
  const byKey = new Map<string, BlogRankingRow>();
  for (const u of sitemap) {
    const key = blogUrlKey(u);
    if (!BLOG_PATH.test(key) || byKey.has(key)) continue;
    byKey.set(key, {
      url: u, urlKey: key, clusterId: null, clusterName: null, keyword: null, ahrefsVolume: null, ranking: null,
      clicks: null, impressions: null, ctr: null, position: null, inTool: false, tracking: EMPTY,
    });
  }

  // Blog Clusters posts that are live: cluster, keyword and Ahrefs volume.
  const { data: items } = await supabase
    .from("topic_cluster_items")
    .select("id, cluster_id, target_keyword, vol_mo, url_slug, published_url, tasks(published_url), topic_clusters(cluster_name)")
    .eq("project_id", projectId)
    .limit(5000);
  type Item = {
    id: string; cluster_id: string; target_keyword: string | null; vol_mo: number | null; url_slug: string | null; published_url: string | null;
    tasks: { published_url: string | null } | null; topic_clusters: { cluster_name: string } | null;
  };
  for (const it of (items ?? []) as unknown as Item[]) {
    const recorded = toExternalUrl(it.published_url) ?? toExternalUrl(it.tasks?.published_url ?? null);
    const live = (recorded ? resolveSitemapUrl(sitemapIndex, recorded) : null) ?? (it.url_slug ? resolveSitemapUrl(sitemapIndex, it.url_slug) : null);
    if (!live) continue;
    const row = byKey.get(blogUrlKey(live));
    if (!row || (row.inTool && row.keyword)) continue; // first post with a keyword wins
    row.inTool = true;
    row.clusterId = it.cluster_id;
    row.clusterName = it.topic_clusters?.cluster_name ?? null;
    row.keyword = it.target_keyword?.trim() || null;
    row.ahrefsVolume = it.vol_mo;
  }

  // The team's decisions (BC-14).
  let trackingReady = true;
  const tr = await supabase.from("blog_tracking").select("url_key, updated_status, action, reason, merge_to, priority").eq("project_id", projectId);
  if (tr.error) trackingReady = !isMissingTable(tr.error);
  for (const t of (tr.data ?? []) as { url_key: string; updated_status: string | null; action: string | null; reason: string | null; merge_to: string | null; priority: string | null }[]) {
    const row = byKey.get(t.url_key);
    if (row) row.tracking = { updatedStatus: t.updated_status, action: t.action, reason: t.reason, mergeTo: t.merge_to, priority: t.priority };
  }

  // Search Console for the chosen dates: page totals + each page's position for its keyword.
  const siteUrl = (project as { gsc_property_url: string | null } | null)?.gsc_property_url ?? null;
  let gscOk = false;
  let gscError: string | undefined;
  if (!siteUrl) {
    gscError = "No Search Console property is set for this project.";
  } else {
    try {
      const keywords = [...byKey.values()].map((r) => r.keyword).filter((k): k is string => !!k);
      const [totals, positions] = await Promise.all([
        getGscPageTotalsForRange(siteUrl, range, "/(blog|guides)/"),
        keywords.length ? getGscKeywordPagePositions(siteUrl, keywords, range) : Promise.resolve([]),
      ]);
      for (const t of totals) {
        const row = byKey.get(blogUrlKey(t.url));
        if (!row) continue;
        // A page can appear under more than one URL form (http/https, trailing slash): add them up.
        const clicks = (row.clicks ?? 0) + t.clicks;
        const impressions = (row.impressions ?? 0) + t.impressions;
        row.position = row.impressions ? ((row.position ?? 0) * row.impressions + t.position * t.impressions) / impressions : t.position;
        row.clicks = clicks;
        row.impressions = impressions;
        row.ctr = impressions ? clicks / impressions : 0;
      }
      for (const p of positions) {
        const row = byKey.get(blogUrlKey(p.page));
        if (!row?.keyword || row.keyword.toLowerCase() !== p.query.toLowerCase()) continue;
        row.ranking = row.ranking == null ? p.position : Math.min(row.ranking, p.position);
      }
      gscOk = true;
    } catch (e) {
      gscError = e instanceof Error ? e.message.slice(0, 200) : "Search Console couldn't be read.";
    }
  }

  return { rows: [...byKey.values()], range, gscOk, gscError, trackingReady };
}
