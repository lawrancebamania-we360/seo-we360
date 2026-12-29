// BC-12: "Copy All Info" - one Claude-ready block with everything we know about
// ONE post (brief, keywords and Ahrefs volumes, interlinks and anchors, its
// Google numbers, every Search Console suggestion for it), telling Claude to
// read the live page first, return the full updated post, and list what's new
// separately at the end. Client-safe.

import { DIAGNOSIS_EXPLAIN, DIAGNOSIS_LABEL, META_MAX, TITLE_MAX, USE_OPTION_LABEL, type ClusterGscQuery, type ClusterHub, type PostGscQuery } from "@/lib/types/cluster-gsc";
import type { BlogClusterItemRow } from "@/lib/data/blog-clusters";
import { reservedAnchors } from "@/lib/blog-clusters/query-match";
import { usagesFromLegacy } from "@/lib/blog-clusters/query-insights";
import { optionsOf, rowLines } from "@/lib/blog-clusters/claude-prompt";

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

// GC-row copy: everything about ONE Search Console search term (one expanded
// row of the GSC panel), ready for Claude. Scope is that single row.

const ROW_ACTION: Record<ClusterGscQuery["action"], string> = {
  unassigned: "Not decided yet",
  assign: "Add to a post in this cluster",
  hub: "Add to the cluster's hub page",
  update_existing: "Improve our existing page (outside this cluster)",
  new_post: "Write a new post",
  ignore: "Skip (not relevant to this cluster)",
};

export function buildQueryRowInfo({ row, postName, hubName, clusterName, siteDomain }: {
  row: ClusterGscQuery;
  /** Title of the cluster post the term is assigned to, if any. */
  postName?: string | null;
  hubName: string;
  clusterName: string;
  siteDomain: string;
}): string {
  const host = siteDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "") || "www.we360.ai";
  const abs = (u: string | null | undefined) => {
    const v = (u ?? "").trim();
    if (!v) return null;
    if (/^https?:\/\//i.test(v)) return v;
    return `https://${host}/${v.replace(/^\/+/, "")}`;
  };
  const info = row.rankingPageInfo;
  const ranking = abs(row.rankingPage);
  const target = abs(row.targetUrl) ?? (row.action === "update_existing" ? ranking : null);
  const pageName = info?.liveTitle || info?.title || ranking || "our page";
  const rank = row.rankingPagePosition ?? Math.round(row.position * 10) / 10;
  const opts = optionsOf(row);
  const used = row.action === "assign" || row.action === "hub" || row.action === "update_existing";
  const where = row.action === "assign" ? (postName ? `the post "${postName}"` : "a post in this cluster (not picked yet)")
    : row.action === "hub" ? `the hub page "${hubName}"`
    : row.action === "update_existing" ? `our existing page "${pageName}"`
    : null;

  const out: string[] = [
    `You are improving one page on we360.ai for one Google search: "${row.query}" (topic cluster: ${clusterName || "not set"}).`,
    "",
    "BEFORE YOU WRITE",
  ];
  if (target) {
    out.push(
      `1. Fetch the page to change and read it as it is today: ${target}`,
      "   Read the title, meta description, H1, every heading, the FAQs and the body.",
      `2. Note what it already says about "${row.query}". Don't add what's already there.`,
      "3. Then plan the smallest set of changes that wins this search.",
    );
  } else {
    out.push("The page for this search isn't live yet, so there is nothing to fetch. Write the wording for when the post is written.");
  }
  out.push(
    "",
    "RULES",
    "- Keep what already works. Change only what this search needs; don't rewrite the page.",
    "- Work the search term in naturally. Never repeat it just to raise keyword density.",
    `- SEO title: ${TITLE_MAX} characters max and keep the page's main keyword${info?.primaryKeyword ? ` (${info.primaryKeyword})` : ""}. Meta description: ${META_MAX} characters max.`,
    "- Suggested wording below is a starting point: improve it so it fits the page's tone and structure.",
    "",
    "SEARCH TERM",
    `- "${row.query}"`,
    `- Impressions: ${NUM.format(row.impressions)} · Clicks: ${NUM.format(row.clicks)} · Click rate: ${(row.ctr * 100).toFixed(1)}% · Avg Google rank: ${row.position.toFixed(1)}`,
    "",
    "OUR PAGE IN GOOGLE",
  );
  if (ranking) {
    out.push(`- Title: ${pageName}${!info?.liveTitle && info?.source === "url" ? " (guessed from the URL)" : ""}`);
    out.push(`- URL: ${ranking}`);
    out.push(`- Shows up #${rank} for this search`);
    if (info?.liveH1) out.push(`- Heading on the page (H1): ${info.liveH1}`);
    if (info?.clusterName) out.push(`- Cluster: ${info.clusterName}`);
    if (info?.primaryKeyword) out.push(`- Main keyword: ${info.primaryKeyword}`);
  } else {
    out.push("- None of our pages shows up for this search yet.");
  }

  const scan = row.targetScan;
  if (used && target) {
    out.push("", "OUR PAGE NOW (the page to change, as last read)");
    if (ranking && target !== ranking) out.push(`- Planned page: ${target}`);
    if (scan?.ok) {
      out.push(`- Title: ${scan.title || "(none)"}`);
      out.push(`- Meta description: ${scan.meta || "(none)"}`);
      if (scan.h1) out.push(`- H1: ${scan.h1}`);
      out.push(`- ${NUM.format(scan.wordCount)} words · ${scan.headings.filter((h) => h.level === 2).length} H2s · ${scan.faqs.length} FAQs · template: ${scan.hasTemplate ? "yes" : "no"}`);
    } else {
      out.push(scan ? "- Couldn't read this page at the last check - fetch it yourself." : "- Not read yet - fetch it yourself.");
    }
  }

  out.push("", "WHAT'S WRONG", `- ${DIAGNOSIS_LABEL[row.diagnosis]}: ${DIAGNOSIS_EXPLAIN[row.diagnosis]}`);

  if (row.serp) {
    out.push("", `GOOGLE'S TOP 3 (US, mobile)${row.serp.ourPosition != null ? ` - we rank #${row.serp.ourPosition}` : " - we're not in the top 10"}`);
    for (const t of row.serp.top.slice(0, 3)) {
      const s = t.scan;
      out.push(`${t.position}. ${t.title} - ${t.url}${s ? ` (${NUM.format(s.wordCount)} words, ${s.headings.filter((h) => h.level === 2).length} H2s, template ${s.hasTemplate ? "yes" : "no"})` : ""}`);
      if (t.description) out.push(`   ${t.description}`);
    }
    if (row.drafts?.whyTheyRank) out.push(`Why they rank: ${row.drafts.whyTheyRank}`);
    if (row.serp.paa.length) out.push("People also ask:", ...row.serp.paa.map((q) => `- ${q}`));
  }

  out.push("", "WHAT TO DO", `- Decision: ${ROW_ACTION[row.action]}${where ? ` → ${where}` : ""}`);
  if (used) {
    out.push(`- Use it as: ${opts.map((o) => USE_OPTION_LABEL[o]).join(", ")}`);
    const d = row.drafts;
    if (d?.alreadyOnPage) out.push(`- Already on the page: ${d.alreadyOnPage}`);
    if (opts.includes("title_meta")) {
      out.push(`- Suggested SEO title: ${d?.title ?? "(no draft yet)"}`);
      out.push(`- Suggested meta description: ${d?.meta ?? "(no draft yet)"}`);
      if (d?.titleKeepsPrimary === false) out.push("  Note: this title drops the page's main keyword - fix that.");
    }
    if (opts.includes("h2")) out.push(`- Suggested H2: ${d?.h2 ?? "(no draft yet)"}`);
    if (opts.includes("faq")) out.push(`- Suggested FAQ: ${d?.faqQuestion ? `${d.faqQuestion}${d.faqAnswer ? ` / ${d.faqAnswer}` : ""}` : "(no draft yet)"}`);
    if (opts.includes("paragraph")) out.push(`- Suggested paragraph: ${d?.paragraph ?? "(no draft yet)"}`);
    if (opts.includes("template")) out.push(`- Template / tool idea: ${d?.template ?? "(no draft yet)"}`);
    if (opts.includes("link_text")) out.push(`- Link text: ${row.anchors.length ? row.anchors.map((a) => `"${a}"`).join(", ") : `the search term itself ("${row.query}")`}`);
  }
  if (row.reason) out.push(`- Claude's note: ${row.reason}`);
  if (row.matchedKeyword) out.push(`- Found through the cluster keyword: ${row.matchedKeyword}`);
  if (row.gain) out.push(`- Estimated benefit: about +${NUM.format(row.gain.clicks)} clicks in 90 days ${row.gain.basis === "now" ? "at the current rank, with a normal click rate" : "if the page climbs to #5"} (an estimate).`);

  out.push(
    "",
    "WHAT TO RETURN",
    "1. Each new or rewritten piece in full, ready to paste, with where it goes (after which heading).",
    "2. The new SEO title and meta description, if they change.",
    "3. At the end, a separate section titled \"WHAT'S NEW\" listing every change and why it helps this search.",
  );
  return out.join("\n");
}
