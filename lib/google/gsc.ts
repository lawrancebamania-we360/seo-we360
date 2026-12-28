import { getGoogleAccessToken, isGoogleServiceAccountConfigured } from "./auth";

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

export interface GscQueryDelta {
  query: string;
  page: string;
  thisWeekClicks: number;
  lastWeekClicks: number;
  thisWeekImpressions: number;
  lastWeekImpressions: number;
  positionDelta: number;
  thisWeekPosition: number;
  lastWeekPosition: number;
}

export interface GscWeeklySummary {
  connected: boolean;
  reason?: string;
  topGainers: GscQueryDelta[];
  topLosers: GscQueryDelta[];
  positionImprovers: GscQueryDelta[];
  positionDropers: GscQueryDelta[];
  totalClicksThisWeek: number;
  totalClicksLastWeek: number;
}

export interface CannibalizationHit {
  query: string;
  competing_urls: Array<{ url: string; clicks: number; impressions: number; position: number }>;
  url_count: number;
  total_clicks: number;
  total_impressions: number;
  severity: "low" | "medium" | "high";
  click_split_ratio: number;
}

interface GscQueryRow {
  keys: string[];
  clicks: number;
  impressions: number;
  position: number;
}

async function queryRange(
  siteUrl: string,
  startDate: string,
  endDate: string
): Promise<GscQueryRow[]> {
  const token = await getGoogleAccessToken(SCOPE);
  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        startDate,
        endDate,
        dimensions: ["query", "page"],
        rowLimit: 200,
      }),
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GSC query failed (${res.status}): ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as { rows?: GscQueryRow[] };
  return data.rows ?? [];
}

function dateOffset(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

export async function getGscWeeklyDelta(siteUrl: string | null): Promise<GscWeeklySummary> {
  if (!siteUrl) {
    return { connected: false, reason: "No GSC property URL on this project.", topGainers: [], topLosers: [], positionImprovers: [], positionDropers: [], totalClicksThisWeek: 0, totalClicksLastWeek: 0 };
  }
  if (!(await isGoogleServiceAccountConfigured())) {
    return { connected: false, reason: "Google service-account JSON not set.", topGainers: [], topLosers: [], positionImprovers: [], positionDropers: [], totalClicksThisWeek: 0, totalClicksLastWeek: 0 };
  }

  try {
    // GSC has 2-3 day lag — use 3-10 days ago for "this week" and 10-17 for "last week"
    const [thisWeek, lastWeek] = await Promise.all([
      queryRange(siteUrl, dateOffset(10), dateOffset(3)),
      queryRange(siteUrl, dateOffset(17), dateOffset(10)),
    ]);

    const thisMap = new Map<string, GscQueryRow>();
    for (const r of thisWeek) thisMap.set(`${r.keys[0]}|${r.keys[1]}`, r);
    const lastMap = new Map<string, GscQueryRow>();
    for (const r of lastWeek) lastMap.set(`${r.keys[0]}|${r.keys[1]}`, r);

    const allKeys = new Set([...thisMap.keys(), ...lastMap.keys()]);
    const deltas: GscQueryDelta[] = [];
    for (const key of allKeys) {
      const [query, page] = key.split("|");
      const t = thisMap.get(key);
      const l = lastMap.get(key);
      const tClicks = t?.clicks ?? 0;
      const lClicks = l?.clicks ?? 0;
      // Position delta: LOWER is better, so improvement = lastPos - thisPos
      const tPos = t?.position ?? 0;
      const lPos = l?.position ?? 0;
      deltas.push({
        query,
        page,
        thisWeekClicks: tClicks,
        lastWeekClicks: lClicks,
        thisWeekImpressions: t?.impressions ?? 0,
        lastWeekImpressions: l?.impressions ?? 0,
        thisWeekPosition: tPos,
        lastWeekPosition: lPos,
        positionDelta: lPos && tPos ? lPos - tPos : 0,
      });
    }

    const topGainers = [...deltas]
      .map((d) => ({ ...d, clickDelta: d.thisWeekClicks - d.lastWeekClicks }))
      .filter((d) => d.clickDelta > 0)
      .sort((a, b) => b.clickDelta - a.clickDelta)
      .slice(0, 5);
    const topLosers = [...deltas]
      .map((d) => ({ ...d, clickDelta: d.thisWeekClicks - d.lastWeekClicks }))
      .filter((d) => d.clickDelta < 0)
      .sort((a, b) => a.clickDelta - b.clickDelta)
      .slice(0, 5);
    // Ticket 4: top 10, not 5 - "I just want to see top 10 gainers and top
    // 10 losing pages in terms of page ranking."
    const positionImprovers = [...deltas]
      .filter((d) => d.positionDelta > 1 && d.thisWeekImpressions > 0)
      .sort((a, b) => b.positionDelta - a.positionDelta)
      .slice(0, 10);
    const positionDropers = [...deltas]
      .filter((d) => d.positionDelta < -1 && d.lastWeekImpressions > 0)
      .sort((a, b) => a.positionDelta - b.positionDelta)
      .slice(0, 10);

    const totalClicksThisWeek = thisWeek.reduce((s, r) => s + r.clicks, 0);
    const totalClicksLastWeek = lastWeek.reduce((s, r) => s + r.clicks, 0);

    return {
      connected: true,
      topGainers,
      topLosers,
      positionImprovers,
      positionDropers,
      totalClicksThisWeek,
      totalClicksLastWeek,
    };
  } catch (e) {
    return {
      connected: false,
      reason: e instanceof Error ? e.message : "GSC request failed",
      topGainers: [],
      topLosers: [],
      positionImprovers: [],
      positionDropers: [],
      totalClicksThisWeek: 0,
      totalClicksLastWeek: 0,
    };
  }
}

// Detects keyword cannibalization: queries where 2+ URLs from the project's
// domain are both ranking and absorbing impressions. Severity scales with how
// evenly the clicks/impressions are split — a dominant winner is less bad
// than two pages fighting for the same crown.
// ============================================================
// Per-URL aggregates over a long window — used by the blog-audit pipeline
// to make D/M/M decisions on every blog URL.
// ============================================================

export interface GscUrlAggregate {
  url: string;
  clicks: number;
  impressions: number;
  position: number;        // average position over the window
  ctr: number;             // 0..1
}

interface GscPageRow {
  keys: string[];          // [page]
  clicks: number;
  impressions: number;
  position: number;
  ctr: number;
}

/**
 * Pull per-URL aggregates over a long window, paginating through GSC's
 * 25K-row cap until exhausted. Optionally filters by URL substring (e.g.
 * "/blog/" to limit to blog posts only).
 *
 * Returns one row per URL with totals across the window. CTR + position
 * are GSC-computed averages on the aggregated row, NOT recomputed by us.
 */
export async function getGscUrlAggregates(args: {
  siteUrl: string;
  windowDays: number;
  urlContains?: string;
}): Promise<GscUrlAggregate[]> {
  const token = await getGoogleAccessToken(SCOPE);
  const startDate = new Date(Date.now() - args.windowDays * 86400000).toISOString().slice(0, 10);
  const endDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10); // GSC has ~3-day lag

  const all: GscPageRow[] = [];
  let startRow = 0;
  const rowLimit = 25000;
  while (true) {
    const body: Record<string, unknown> = {
      startDate,
      endDate,
      dimensions: ["page"],
      rowLimit,
      startRow,
    };
    if (args.urlContains) {
      body.dimensionFilterGroups = [{
        filters: [{ dimension: "page", operator: "contains", expression: args.urlContains }],
      }];
    }
    const res = await fetch(
      `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(args.siteUrl)}/searchAnalytics/query`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      }
    );
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`GSC URL-aggregate query failed (${res.status}): ${errBody.slice(0, 300)}`);
    }
    const data = (await res.json()) as { rows?: GscPageRow[] };
    const rows = data.rows ?? [];
    all.push(...rows);
    if (rows.length < rowLimit) break;
    startRow += rowLimit;
    if (startRow >= 200_000) break; // safety cap
  }

  return all.map((r) => ({
    url: r.keys[0] ?? "",
    clicks: r.clicks,
    impressions: r.impressions,
    position: r.position,
    ctr: r.ctr,
  })).filter((r) => r.url.length > 0);
}

export interface GscUrlSnapshot {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  topQueries: Array<{ query: string; clicks: number; impressions: number; position: number }>;
}

/**
 * Per-URL, per-period snapshot for the daily url_metrics sync - clicks/
 * impressions/position for ONE page over the last `daysAgo` days, plus its
 * top queries. Companion to getGscUrlAggregates (many URLs, one window);
 * this is one URL, one of several windows (30/60/90d).
 */
export async function getGscUrlSnapshot(siteUrl: string, pageUrl: string, daysAgo: 30 | 60 | 90): Promise<GscUrlSnapshot> {
  const token = await getGoogleAccessToken(SCOPE);
  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        startDate: dateOffset(daysAgo),
        endDate: dateOffset(3), // GSC has a ~3-day reporting lag, same as queryRange/getGscUrlAggregates
        dimensions: ["query"],
        // TT-25: match the page however Search Console spells it (www / non-www,
        // trailing slash) - an exact match on the wrong spelling returns nothing.
        dimensionFilterGroups: [{ filters: [(() => {
          const rx = pageUrlRegex(pageUrl);
          return rx
            ? { dimension: "page", operator: "includingRegex", expression: rx }
            : { dimension: "page", operator: "equals", expression: pageUrl };
        })()] }],
        rowLimit: 25,
      }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GSC URL-snapshot query failed (${res.status}): ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as { rows?: GscQueryRow[] };
  const rows = data.rows ?? [];
  const clicks = rows.reduce((s, r) => s + (r.clicks || 0), 0);
  const impressions = rows.reduce((s, r) => s + (r.impressions || 0), 0);
  // Clicks-weighted average position; falls back to simple avg if no clicks.
  const position = clicks > 0
    ? rows.reduce((s, r) => s + (r.position || 0) * (r.clicks || 0), 0) / clicks
    : rows.length > 0
      ? rows.reduce((s, r) => s + (r.position || 0), 0) / rows.length
      : 0;
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position,
    topQueries: rows.slice(0, 10).map((r) => ({ query: r.keys[0] ?? "", clicks: r.clicks, impressions: r.impressions, position: r.position })),
  };
}

/**
 * Same shape as getGscUrlSnapshot, but takes explicit absolute dates instead
 * of a fixed 30/60/90-day window - for Analytics' Blog Clusters box, where
 * the ranking numbers need to match whichever date-range preset (Last 7
 * days, This month, etc.) is picked in Traffic Sources above, not the cached
 * url_metrics snapshot's fixed windows. One live GSC call per published post
 * per period (current + previous) - real-time, not cached.
 */
// Search Console reports a page under whichever spelling it was crawled
// (this site's cached data has "https://we360.ai/blog/x", while the sitemap now
// lists "https://www.we360.ai/blog/x/"), and an exact-match page filter on the
// wrong spelling silently returns zero rows. Match the same page across
// http/https, www/non-www and a trailing slash instead (RE2 regex).
export function pageUrlRegex(pageUrl: string): string | null {
  try {
    const u = new URL(pageUrl);
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const host = u.hostname.replace(/^www\./i, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `^https?://(www\\.)?${esc(host)}${esc(path)}/?$`;
  } catch {
    return null;
  }
}

export async function getGscUrlSnapshotForRange(siteUrl: string, pageUrl: string, range: { start: string; end: string }): Promise<GscUrlSnapshot> {
  const pageRegex = pageUrlRegex(pageUrl);
  const token = await getGoogleAccessToken(SCOPE);
  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        startDate: range.start,
        endDate: range.end,
        dimensions: ["query"],
        dimensionFilterGroups: [{ filters: [pageRegex
          ? { dimension: "page", operator: "includingRegex", expression: pageRegex }
          : { dimension: "page", operator: "equals", expression: pageUrl }] }],
        rowLimit: 25,
      }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GSC URL-range-snapshot query failed (${res.status}): ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as { rows?: GscQueryRow[] };
  const rows = data.rows ?? [];
  const clicks = rows.reduce((s, r) => s + (r.clicks || 0), 0);
  const impressions = rows.reduce((s, r) => s + (r.impressions || 0), 0);
  const position = clicks > 0
    ? rows.reduce((s, r) => s + (r.position || 0) * (r.clicks || 0), 0) / clicks
    : rows.length > 0
      ? rows.reduce((s, r) => s + (r.position || 0), 0) / rows.length
      : 0;
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position,
    topQueries: rows.slice(0, 10).map((r) => ({ query: r.keys[0] ?? "", clicks: r.clicks, impressions: r.impressions, position: r.position })),
  };
}

export async function getGscCannibalization(
  siteUrl: string | null,
  options: { minImpressionsPerUrl?: number } = {}
): Promise<{ connected: boolean; reason?: string; hits: CannibalizationHit[] }> {
  if (!siteUrl) return { connected: false, reason: "No GSC property URL", hits: [] };
  if (!(await isGoogleServiceAccountConfigured())) return { connected: false, reason: "Google service account not configured", hits: [] };

  const minImp = options.minImpressionsPerUrl ?? 10;
  try {
    // 28-day window gives enough signal without over-weighting one-off ranking spikes
    const rows = await queryRange(siteUrl, dateOffset(31), dateOffset(3));

    // Group by query → collect URLs
    const byQuery = new Map<string, GscQueryRow[]>();
    for (const r of rows) {
      const query = r.keys[0];
      const page = r.keys[1];
      if (!query || !page) continue;
      if (!byQuery.has(query)) byQuery.set(query, []);
      byQuery.get(query)!.push(r);
    }

    const hits: CannibalizationHit[] = [];
    for (const [query, pages] of byQuery.entries()) {
      const eligible = pages.filter((p) => p.impressions >= minImp);
      if (eligible.length < 2) continue;

      const totalClicks = eligible.reduce((s, p) => s + p.clicks, 0);
      const totalImpressions = eligible.reduce((s, p) => s + p.impressions, 0);
      const sorted = [...eligible].sort((a, b) => b.clicks - a.clicks);
      // click_split_ratio: 1 = evenly split, 0 = one URL owns everything
      const topClicks = sorted[0].clicks;
      const clickSplitRatio = totalClicks === 0 ? 0 : 1 - (topClicks / totalClicks);

      // Severity rules:
      //  - high: 3+ URLs OR split >= 0.4 with total_clicks >= 20
      //  - medium: 2 URLs with split >= 0.2 and total_impressions >= 100
      //  - low: everything else that cleared the minImp threshold
      let severity: "low" | "medium" | "high" = "low";
      if (eligible.length >= 3 || (clickSplitRatio >= 0.4 && totalClicks >= 20)) severity = "high";
      else if (clickSplitRatio >= 0.2 && totalImpressions >= 100) severity = "medium";

      hits.push({
        query,
        competing_urls: sorted.map((p) => ({
          url: p.keys[1]!,
          clicks: p.clicks,
          impressions: p.impressions,
          position: Number(p.position.toFixed(1)),
        })),
        url_count: eligible.length,
        total_clicks: totalClicks,
        total_impressions: totalImpressions,
        severity,
        click_split_ratio: Number(clickSplitRatio.toFixed(2)),
      });
    }

    // Rank hits: high severity first, then by total clicks
    hits.sort((a, b) => {
      const sevWeight = { high: 3, medium: 2, low: 1 } as const;
      const sevDiff = sevWeight[b.severity] - sevWeight[a.severity];
      return sevDiff !== 0 ? sevDiff : b.total_clicks - a.total_clicks;
    });

    return { connected: true, hits };
  } catch (e) {
    return { connected: false, reason: e instanceof Error ? e.message : "GSC request failed", hits: [] };
  }
}

// ============================================================================
// Blog Clusters - GSC queries (GC-2). Property-wide query+page rows whose query
// CONTAINS any cluster keyword - so queries are found even before a cluster's
// posts are live (GSC returns every query some we360.ai page already earns
// impressions for). One `contains` request per keyword (GSC ANDs filters inside
// a group, so OR-ing keywords needs separate calls), a few in parallel, rows
// de-duplicated by query+page. Whole-word filtering happens in the caller.
// ============================================================================

export interface GscQueryPageMatch { query: string; page: string; clicks: number; impressions: number; position: number }
export interface GscQueryTotal { query: string; clicks: number; impressions: number; ctr: number; position: number }

/**
 * Two reports per keyword: query+page rows (which page each query ranks on) and
 * query-only rows - each query's TRUE totals. Summing query+page rows over-counts
 * whenever two of our pages show for the same search, so totals must come from
 * the query-only report.
 */
export async function getGscQueryPageRowsMatching(
  siteUrl: string, keywords: string[], range: { start: string; end: string },
): Promise<{ rows: GscQueryPageMatch[]; totals: GscQueryTotal[] }> {
  const token = await getGoogleAccessToken(SCOPE);
  const PAGE = 25000;
  const pageRows = new Map<string, GscQueryPageMatch>();
  const totals = new Map<string, GscQueryTotal>();

  const report = async (keyword: string, dimensions: string[]): Promise<GscQueryRow[]> => {
    const out: GscQueryRow[] = [];
    for (let page = 0; page < 2; page++) {
      const res = await fetch(
        `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            startDate: range.start,
            endDate: range.end,
            dimensions,
            dimensionFilterGroups: [{ filters: [{ dimension: "query", operator: "contains", expression: keyword }] }],
            rowLimit: PAGE,
            startRow: page * PAGE,
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (!res.ok) throw new Error(`GSC query-match failed for "${keyword}" (${res.status}): ${(await res.text()).slice(0, 300)}`);
      const rows = ((await res.json()) as { rows?: GscQueryRow[] }).rows ?? [];
      out.push(...rows);
      if (rows.length < PAGE) break;
    }
    return out;
  };

  const fetchKeyword = async (keyword: string) => {
    const [byPage, byQuery] = await Promise.all([report(keyword, ["query", "page"]), report(keyword, ["query"])]);
    for (const r of byPage) {
      const key = `${r.keys[0]} ${r.keys[1]}`;
      if (!pageRows.has(key)) pageRows.set(key, { query: r.keys[0], page: r.keys[1], clicks: r.clicks, impressions: r.impressions, position: r.position });
    }
    for (const r of byQuery) {
      if (!totals.has(r.keys[0])) {
        totals.set(r.keys[0], { query: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.impressions ? r.clicks / r.impressions : 0, position: r.position });
      }
    }
  };

  // Small worker pool - well under GSC's per-site QPM limit.
  const queue = [...keywords];
  await Promise.all(Array.from({ length: Math.min(5, queue.length) }, async () => {
    for (let k = queue.shift(); k !== undefined; k = queue.shift()) await fetchKeyword(k);
  }));
  return { rows: [...pageRows.values()], totals: [...totals.values()] };
}

// ---- BC-13: Blog Clusters -> Rankings ---------------------------------------

export interface GscPageTotal { url: string; clicks: number; impressions: number; ctr: number; position: number }

/** Clicks / impressions / CTR / average position per page for a date range, pages matching `pageRegex` (RE2). */
export async function getGscPageTotalsForRange(siteUrl: string, range: { start: string; end: string }, pageRegex: string): Promise<GscPageTotal[]> {
  const token = await getGoogleAccessToken(SCOPE);
  const out: GscPageTotal[] = [];
  const PAGE = 25000;
  for (let startRow = 0; startRow < 100_000; startRow += PAGE) {
    const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        startDate: range.start, endDate: range.end, dimensions: ["page"], rowLimit: PAGE, startRow,
        dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "includingRegex", expression: pageRegex }] }],
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`GSC page totals failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const rows = ((await res.json()) as { rows?: (GscQueryRow & { ctr: number })[] }).rows ?? [];
    for (const r of rows) out.push({ url: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position });
    if (rows.length < PAGE) break;
  }
  return out;
}

const escapeRe2 = (s: string) => s.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&");

/**
 * Where each page ranks for each of these exact searches over a date range
 * (query + page rows). Keywords are sent in small batches as one exact-match
 * regex each, so ~100 keywords cost a handful of calls.
 */
export async function getGscKeywordPagePositions(
  siteUrl: string, keywords: string[], range: { start: string; end: string },
): Promise<{ query: string; page: string; position: number; clicks: number; impressions: number }[]> {
  const token = await getGoogleAccessToken(SCOPE);
  const unique = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += 25) batches.push(unique.slice(i, i + 25));
  const out: { query: string; page: string; position: number; clicks: number; impressions: number }[] = [];
  await Promise.all(batches.map(async (batch) => {
    const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        startDate: range.start, endDate: range.end, dimensions: ["query", "page"], rowLimit: 25000,
        dimensionFilterGroups: [{ filters: [{ dimension: "query", operator: "includingRegex", expression: `^(${batch.map(escapeRe2).join("|")})$` }] }],
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`GSC keyword positions failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const rows = ((await res.json()) as { rows?: GscQueryRow[] }).rows ?? [];
    for (const r of rows) out.push({ query: r.keys[0], page: r.keys[1], position: r.position, clicks: r.clicks, impressions: r.impressions });
  }));
  return out;
}
