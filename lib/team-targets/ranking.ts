// TT-22: is each blog/guide getting found - Google + AI search? Read from the
// daily per-page snapshots (url_metrics, 30-day window, one row per day):
//   RANKING   any December snapshot with Google avg position <= 10, or 1+ visit
//             from an AI tool (ChatGPT, Perplexity, Gemini, Copilot, Claude...).
//             Once reached, it stays counted (rankings swing day to day).
//   MOVING    not ranking now, but its Google position improved 3+ places since
//             the first snapshot of the period.
//   NOT YET   live, but neither of the above.
//   NOT LIVE  no live page (staging only sees internal visitors).
//   "Getting traffic": 10+ Google clicks in the latest 30 days.
// Server only; takes the caller's Supabase client.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSitemapIndex, resolveSitemapUrl, toExternalUrl } from "@/lib/url";
import type { RankingPost } from "@/lib/team-targets/types";

export const RANK_MAX_POSITION = 10;
export const TRAFFIC_MIN_CLICKS = 10;
const MOVING_PLACES = 3;
// Same AI sources as the Analytics page (lib/google/ga4.ts).
const AI_REFERRER = /(?:^|\.)(?:chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|anthropic\.com|gemini\.google\.com|copilot\.microsoft\.com|you\.com|poe\.com|phind\.com|deepseek\.com|grok\.com|x\.ai|mistral\.ai|huggingface\.co)$/i;

interface Snap {
  url: string; snapshot_date: string; gsc_position: number | string | null; gsc_clicks: number | null;
  gsc_top_queries: { query: string; position: number; impressions?: number }[] | null;
  ga_top_referrers: { source: string; sessions: number }[] | null;
}

const aiVisits = (s: Snap) => (s.ga_top_referrers ?? []).reduce((a, r) => a + (AI_REFERRER.test((r.source ?? "").trim()) ? Number(r.sessions) || 0 : 0), 0);
const pos = (s: Snap) => { const p = Number(s.gsc_position); return p > 0 ? p : null; };
const isRanking = (s: Snap) => { const p = pos(s); return (p != null && p <= RANK_MAX_POSITION) || aiVisits(s) >= 1; };

/**
 * Every post in the clusters these people OWN, with its ranking for the period.
 * Returns ownerId -> posts. Posts in clusters with no owner aren't included.
 */
export async function getOwnedPostsRanking(
  db: SupabaseClient, projectId: string, ownerIds: string[], period: { start: string; end: string },
): Promise<Map<string, RankingPost[]>> {
  if (!ownerIds.length) return new Map();
  return rankPosts(db, projectId, { ownerIds }, period, "owner");
}

/** TT-24: ranking of every post in one cluster (any owner), keyed by post id. */
export async function getClusterPostsRanking(
  db: SupabaseClient, projectId: string, clusterId: string, period: { start: string; end: string },
): Promise<Map<string, RankingPost>> {
  const byCluster = await rankPosts(db, projectId, { clusterIds: [clusterId] }, period, "cluster");
  return new Map((byCluster.get(clusterId) ?? []).map((p) => [p.itemId, p]));
}

async function rankPosts(
  db: SupabaseClient, projectId: string, which: { ownerIds?: string[]; clusterIds?: string[] },
  period: { start: string; end: string }, keyBy: "owner" | "cluster",
): Promise<Map<string, RankingPost[]>> {
  const out = new Map<string, RankingPost[]>();
  let cq = db.from("topic_clusters").select("id, cluster_name, owner_id").eq("project_id", projectId);
  if (which.ownerIds) cq = cq.in("owner_id", which.ownerIds);
  if (which.clusterIds) cq = cq.in("id", which.clusterIds);
  const { data: clusters, error: cErr } = await cq;
  if (cErr || !clusters?.length) return out;
  const clusterById = new Map((clusters as { id: string; cluster_name: string; owner_id: string | null }[]).map((c) => [c.id, c]));

  const sel = (cols: string) => db.from("topic_cluster_items").select(cols).in("cluster_id", [...clusterById.keys()]).order("position");
  let ir = await sel("id, cluster_id, title, url_slug, published_url, tasks ( published_url )");
  if (ir.error) ir = await sel("id, cluster_id, title, url_slug, tasks ( published_url )");
  type Item = { id: string; cluster_id: string; title: string; url_slug: string | null; published_url?: string | null; tasks: { published_url: string | null } | null };
  const items = ((ir.data ?? []) as unknown as Item[]);

  // Live page = the post's recorded link or slug, found in the latest sitemap.
  const { data: run } = await db.from("url_metrics_runs").select("url_list").eq("project_id", projectId)
    .order("run_date", { ascending: false }).limit(1).maybeSingle();
  const index = buildSitemapIndex((run as { url_list: string[] | null } | null)?.url_list ?? []);
  const liveOf = (it: Item) => {
    const rec = toExternalUrl(it.published_url ?? it.tasks?.published_url ?? undefined);
    return (rec && resolveSitemapUrl(index, rec)) || (it.url_slug && resolveSitemapUrl(index, it.url_slug)) || null;
  };
  const live = new Map(items.map((it) => [it.id, liveOf(it)]));

  // Daily 30-day snapshots for those pages, through the period.
  const urls = [...new Set([...live.values()].filter((u): u is string => !!u))];
  const snaps = new Map<string, Snap[]>();
  for (let i = 0; i < urls.length; i += 100) {
    const { data } = await db.from("url_metrics")
      .select("url, snapshot_date, gsc_position, gsc_clicks, gsc_top_queries, ga_top_referrers")
      .eq("project_id", projectId).eq("period", "30d").in("url", urls.slice(i, i + 100))
      .gte("snapshot_date", period.start).lte("snapshot_date", period.end)
      .order("snapshot_date", { ascending: true }).limit(20000);
    for (const s of (data ?? []) as Snap[]) snaps.set(s.url, [...(snaps.get(s.url) ?? []), s]);
  }

  for (const it of items) {
    const c = clusterById.get(it.cluster_id);
    if (!c) continue;
    const url = live.get(it.id) ?? null;
    const ss = url ? snaps.get(url) ?? [] : [];
    const latest = ss[ss.length - 1];
    const first = ss[0];
    const reached = ss.find(isRanking);
    const latestPos = latest ? pos(latest) : null;
    const firstPos = first ? pos(first) : null;
    const best = (latest?.gsc_top_queries ?? []).filter((q) => q.position > 0).sort((a, b) => a.position - b.position)[0];
    const status: RankingPost["status"] = !url ? "not_live"
      : latest && isRanking(latest) ? "ranking"
        : latestPos != null && firstPos != null && firstPos - latestPos >= MOVING_PLACES ? "moving"
          : "not_yet";
    const post: RankingPost = {
      itemId: it.id, title: it.title, clusterName: c.cluster_name, url, status,
      counted: !!reached, reachedOn: reached?.snapshot_date ?? null,
      position: latestPos != null ? Math.round(latestPos * 10) / 10 : null,
      baselinePosition: firstPos != null ? Math.round(firstPos * 10) / 10 : null,
      bestQuery: best ? { query: best.query, position: Math.round(best.position * 10) / 10 } : null,
      clicks: latest?.gsc_clicks ?? 0,
      aiVisits: latest ? aiVisits(latest) : 0,
      gettingTraffic: (latest?.gsc_clicks ?? 0) >= TRAFFIC_MIN_CLICKS,
      remarks: [],
    };
    const key = keyBy === "owner" ? c.owner_id : c.id;
    if (key) out.set(key, [...(out.get(key) ?? []), post]);
  }
  return out;
}

/** Live posts in the clusters each person owns right now - the fixed goal (TT-23). */
export async function countLiveOwnedPosts(db: SupabaseClient, projectId: string, ownerIds: string[]): Promise<Map<string, number>> {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const map = await getOwnedPostsRanking(db, projectId, ownerIds, { start: today, end: today });
  return new Map([...map.entries()].map(([k, posts]) => [k, posts.filter((p) => p.url).length]));
}
