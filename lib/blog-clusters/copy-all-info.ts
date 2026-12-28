// BC-12: "Copy All Info" - one Claude-ready block with everything we know about
// ONE post (brief, keywords and Ahrefs volumes, interlinks and anchors, its
// Google numbers, every Search Console suggestion for it), telling Claude to
// read the live page first, return the full updated post, and list what's new
// separately at the end. Client-safe.

import { META_MAX, TITLE_MAX, USE_OPTION_LABEL, type ClusterGscQuery, type ClusterHub, type PostGscQuery } from "@/lib/types/cluster-gsc";
import type { BlogClusterItemRow } from "@/lib/data/blog-clusters";
import { reservedAnchors } from "@/lib/blog-clusters/query-match";
import { usagesFromLegacy } from "@/lib/blog-clusters/query-insights";
import { rowLines } from "@/lib/blog-clusters/claude-prompt";

const NUM = new Intl.NumberFormat("en-US");

/** The post's Google + AI numbers this month (same shape as the table's ranking cell). */
export interface CopyRanking {
  status: string;
  position: number | null;
  clicks: number;
  aiVisits: number;
  bestQuery: { query: string; position: number } | null;
}

const sameUrl = (a: string | null | undefined, b: string | null | undefined) => {
  const k = (u: string | null | undefined) => (u ?? "").trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  return !!a && !!b && k(a) === k(b);
};

/** Search Console suggestions that change this post (not rejected or skipped). */
export function postQueries(item: BlogClusterItemRow, queries: ClusterGscQuery[]): ClusterGscQuery[] {
  return queries
    .filter((q) => q.status !== "rejected" && q.action !== "ignore" && q.action !== "new_post" && q.action !== "unassigned")
    .filter((q) => (q.action === "assign" && q.itemId === item.id) || sameUrl(q.targetUrl, item.liveUrl))
    .sort((a, b) => b.impressions - a.impressions);
}

/** The brief's saved queries (used when the suggestions table has none for this post). */
function briefQueryLines(qs: PostGscQuery[]): string[] {
  const out: string[] = [];
  for (const q of qs) {
    const opts = (q.usages?.length ? q.usages : usagesFromLegacy(q.usage)).map((o) => USE_OPTION_LABEL[o]).join(", ");
    out.push(`- "${q.query}"${q.impressions ? `: ${NUM.format(q.impressions)} impressions, avg position ${q.position.toFixed(1)}` : ""}${opts ? `. Use it as: ${opts}` : ""}`);
    const d = q.drafts;
    if (d?.title) out.push(`  Suggested SEO title: ${d.title}`);
    if (d?.meta) out.push(`  Suggested meta description: ${d.meta}`);
    if (d?.h2) out.push(`  Suggested H2: ${d.h2}`);
    if (d?.faqQuestion) out.push(`  Suggested FAQ: ${d.faqQuestion}${d.faqAnswer ? ` / ${d.faqAnswer}` : ""}`);
    if (d?.paragraph) out.push(`  Suggested paragraph: ${d.paragraph}`);
    if (d?.template) out.push(`  Template / tool idea: ${d.template}`);
  }
  return out;
}

export function buildCopyAllInfo({ item, all, hub, clusterName, ranking, queries, siteDomain }: {
  item: BlogClusterItemRow;
  all: BlogClusterItemRow[];
  hub: ClusterHub | null;
  clusterName: string;
  ranking?: CopyRanking | null;
  queries: ClusterGscQuery[];
  siteDomain: string;
}): string {
  const live = item.liveUrl;
  const host = siteDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "") || "www.we360.ai";
  const out: string[] = [
    `You are ${live ? "updating" : "writing"} one page on we360.ai: "${item.title}" (topic cluster: ${clusterName}).`,
    "",
    "BEFORE YOU WRITE",
  ];
  if (live) {
    out.push(
      `1. Fetch the live page and read it as it is today: ${live}`,
      "   Read the title, meta description, H1, every heading, the FAQs, the body and its internal links.",
      "2. Note what it already covers for each keyword and search below. Don't add what's already there.",
      "3. Then plan the changes.",
    );
  } else {
    out.push("This post isn't live yet, so there is nothing to fetch. Write the full post from this brief.");
  }
  out.push(
    "",
    "RULES",
    "- Keep what already works. Change only what the keywords and searches below need; don't rewrite the whole page for its own sake.",
    "- Work each keyword and search in naturally. Never repeat a term just to raise keyword density.",
    `- SEO title: ${TITLE_MAX} characters max and keep the primary keyword. Meta description: ${META_MAX} characters max.`,
    "- Suggested wording below is a starting point: improve it so it fits the page's tone and structure.",
    "- Only add internal links listed below, with the link text given. Never use a reserved anchor for a link to this page.",
    "",
    "PAGE FACTS",
    `- URL: ${live ?? (item.urlSlug ? `https://${host}/${item.urlSlug.replace(/^https?:\/\/[^/]+\//, "").replace(/^\/+/, "")} (planned)` : "not set")}`,
    `- Type: ${item.kind}${item.contentType ? ` (${item.contentType})` : ""}${item.funnelStage ? ` · Funnel: ${item.funnelStage}` : ""}${item.category ? ` · Category: ${item.category}` : ""}`,
    `- Primary keyword: ${item.targetKeyword ?? "not set"}${item.volMo != null ? ` (${NUM.format(item.volMo)} searches a month, Ahrefs US)` : ""}`,
  );
  if (item.supportingKeywords.length) {
    out.push(`- Supporting keywords: ${item.supportingKeywords.map((k) => (k.volume != null ? `${k.keyword} (${NUM.format(k.volume)})` : k.keyword)).join(", ")}`);
  }
  if (item.serpVerdict) out.push(`- SERP verdict: ${item.serpVerdict}`);
  if (item.metaDescription) out.push(`- Planned meta description: ${item.metaDescription}`);
  if (item.primaryCta) out.push(`- Primary CTA: ${item.primaryCta}`);

  if (live) {
    out.push("", "HOW IT'S DOING NOW (Google Search Console, last 30 days)");
    if (ranking && ranking.status !== "not_live") {
      out.push(`- Average Google position: ${ranking.position != null ? `#${ranking.position}` : "not ranking yet"}`);
      out.push(`- Clicks: ${NUM.format(ranking.clicks)} · Visits from AI tools: ${NUM.format(ranking.aiVisits)}`);
      if (ranking.bestQuery) out.push(`- Best search: "${ranking.bestQuery.query}" at #${ranking.bestQuery.position}`);
    } else {
      out.push("- No Search Console data yet.");
    }
  }

  if (item.outline.length || item.faqCandidates.length) {
    out.push("", "STRUCTURE TO COVER");
    if (item.outline.length) out.push("H2 candidates:", ...item.outline.map((h) => `- ${h}`));
    if (item.faqCandidates.length) out.push("FAQ candidates:", ...item.faqCandidates.map((f) => `- ${f}`));
  }

  const plan = item.anchorPlan;
  const reserved = reservedAnchors(item.id, all.map((p) => ({ id: p.id, primary: p.targetKeyword, variants: p.anchorPlan.variants ?? [] })));
  if (plan.toHub || plan.fromHub || plan.variants?.length || item.interlinksTo.length || item.interlinksFrom.length || reserved.length) {
    out.push("", "INTERNAL LINKING");
    if (plan.toHub && hub) out.push(`- Link from this page to the hub page (${hub.slug || hub.title}) with the link text: "${plan.toHub.text}"`);
    if (plan.fromHub) out.push(`- The hub page links here with: "${plan.fromHub.text}"`);
    if (plan.variants?.length) out.push(`- Link text other pages may use to link here: ${plan.variants.map((v) => `"${v}"`).join(", ")}`);
    if (item.interlinksTo.length) out.push(`- Link out to: ${item.interlinksTo.join(", ")}`);
    if (item.interlinksFrom.length) out.push(`- Pages that should link here: ${item.interlinksFrom.join(", ")}`);
    if (reserved.length) out.push(`- Reserved for other pages (don't use as link text to this page): ${reserved.slice(0, 20).join(", ")}`);
  }

  const qs = postQueries(item, queries);
  if (qs.length) {
    out.push("", `SEARCH CONSOLE SEARCHES FOR THIS PAGE (${qs.length})`, "People already find us with these. Each has what to do and suggested wording:");
    for (const q of qs) out.push(...rowLines(q));
  } else if (item.gscQueries.length) {
    out.push("", `SEARCH CONSOLE SEARCHES FOR THIS PAGE (${item.gscQueries.length})`);
    out.push(...briefQueryLines(item.gscQueries));
  }

  out.push(
    "",
    "WHAT TO RETURN",
    `1. The complete ${live ? "updated" : "new"} post in Markdown (H1, H2s, H3s, FAQs), ready to paste.`,
    "2. The SEO title and meta description, if they change.",
    "3. At the very end, a separate section titled \"WHAT'S NEW\" listing every section you added or rewrote:",
    "   the heading, where it sits (after which heading), and which keyword or search it serves. List anything you removed too.",
  );
  return out.join("\n");
}
