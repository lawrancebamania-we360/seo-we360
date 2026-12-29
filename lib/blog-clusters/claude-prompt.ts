// BC-3: turn a cluster's Search Console suggestions into one Claude-ready
// prompt. Rows are grouped by the page they change; each page carries its live
// URL so Claude reads the current content before suggesting edits. Client-safe.

import {
  DIAGNOSIS_LABEL, META_MAX, TITLE_MAX, USE_OPTION_LABEL,
  type ClusterGscQuery, type ClusterHub, type QueryUseOption,
} from "@/lib/types/cluster-gsc";
import { suggestedUseOptions, usagesFromLegacy } from "@/lib/blog-clusters/query-insights";

export interface PromptPost { id: string; title: string; liveUrl: string | null }

const NUM = new Intl.NumberFormat("en-US");
const USED = new Set(["assign", "hub", "update_existing"]);

/** Rows worth sending: a decided action that changes a page, not rejected. */
export function promptRows(rows: ClusterGscQuery[]): ClusterGscQuery[] {
  return rows.filter((r) => USED.has(r.action) && r.status !== "rejected");
}

/** How to use the term: saved options, else legacy usage, else the rule-based guess. */
export function optionsOf(r: ClusterGscQuery): QueryUseOption[] {
  if (r.usages.length) return r.usages;
  const legacy = usagesFromLegacy(r.usage);
  if (legacy.length) return legacy;
  const guess = suggestedUseOptions(r, r.action);
  return guess.length ? guess : ["paragraph"];
}

function absUrl(u: string | null | undefined, siteDomain: string): string | null {
  const v = (u ?? "").trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^(www\.)?[a-z0-9-]+\.[a-z]{2,}\//i.test(v)) return `https://${v}`;
  const host = siteDomain.replace(/^https?:\/\//i, "").replace(/\/+$/, "") || "www.we360.ai";
  return `https://${host}/${v.replace(/^\/+/, "")}`;
}

interface PageGroup { key: string; name: string; url: string | null; kind: string; rows: ClusterGscQuery[] }

function pageOf(r: ClusterGscQuery, posts: Map<string, PromptPost>, hub: ClusterHub, siteDomain: string): Omit<PageGroup, "rows"> {
  if (r.action === "hub") {
    const url = absUrl(r.targetUrl, siteDomain) ?? absUrl(hub.slug, siteDomain);
    return { key: "hub", name: hub.title || hub.slug || "Hub page", url, kind: "Hub page of this cluster" };
  }
  if (r.action === "update_existing") {
    const url = absUrl(r.targetUrl, siteDomain) ?? absUrl(r.rankingPage, siteDomain);
    const name = r.rankingPageInfo?.liveTitle || r.rankingPageInfo?.title || url || "Existing page";
    return { key: `page:${url ?? name}`, name, url, kind: "Existing page outside this cluster (already ranks for these searches)" };
  }
  const post = r.itemId ? posts.get(r.itemId) : undefined;
  const url = absUrl(r.targetUrl, siteDomain) ?? absUrl(post?.liveUrl, siteDomain);
  return { key: `post:${r.itemId ?? "none"}`, name: post?.title ?? "Unassigned post", url, kind: "Post in this cluster" };
}

export function rowLines(r: ClusterGscQuery): string[] {
  const rank = r.rankingPagePosition ?? Math.round(r.position * 10) / 10;
  const out = [
    `- "${r.query}": ${NUM.format(r.impressions)} impressions, ${NUM.format(r.clicks)} clicks, avg position ${rank} (${DIAGNOSIS_LABEL[r.diagnosis]})`,
    `  Use it as: ${optionsOf(r).map((o) => USE_OPTION_LABEL[o]).join(", ")}`,
  ];
  const d = r.drafts;
  const opts = optionsOf(r);
  if (d) {
    if (opts.includes("title_meta") && d.title) out.push(`  Suggested SEO title: ${d.title}`);
    if (opts.includes("title_meta") && d.meta) out.push(`  Suggested meta description: ${d.meta}`);
    if (opts.includes("h2") && d.h2) out.push(`  Suggested H2: ${d.h2}`);
    if (opts.includes("faq") && d.faqQuestion) out.push(`  Suggested FAQ: ${d.faqQuestion}${d.faqAnswer ? ` / ${d.faqAnswer}` : ""}`);
    if (opts.includes("paragraph") && d.paragraph) out.push(`  Suggested paragraph: ${d.paragraph}`);
    if (opts.includes("template") && d.template) out.push(`  Template / tool idea: ${d.template}`);
    if (d.alreadyOnPage) out.push(`  Already on the page: ${d.alreadyOnPage}`);
    if (d.whyTheyRank) out.push(`  Why the top results rank: ${d.whyTheyRank}`);
  }
  if (opts.includes("link_text") && r.anchors.length) out.push(`  Link text to use: ${r.anchors.map((a) => `"${a}"`).join(", ")}`);
  // Google's top 3 (US, mobile) as last checked - the pages to beat.
  if (r.serp?.top.length) {
    out.push(`  Google's top 3 (US, mobile)${r.serp.ourPosition != null ? `, we rank #${r.serp.ourPosition}` : ", we're not in the top 10"}:`);
    for (const t of r.serp.top.slice(0, 3)) {
      const s = t.scan;
      const facts = s ? ` (${NUM.format(s.wordCount)} words, ${s.headings.filter((h) => h.level === 2).length} H2s, template ${s.hasTemplate ? "yes" : "no"})` : "";
      out.push(`    ${t.position}. ${t.title} - ${t.url}${facts}`);
      if (t.description) out.push(`       ${t.description}`);
    }
  }
  if (r.serp?.paa.length) out.push(`  People also ask: ${r.serp.paa.join(" | ")}`);
  return out;
}

export function buildClaudePrompt({ clusterName, rows, posts, hub, siteDomain }: {
  clusterName: string;
  rows: ClusterGscQuery[];
  posts: PromptPost[];
  hub: ClusterHub;
  siteDomain: string;
}): string {
  const postMap = new Map(posts.map((p) => [p.id, p]));
  const groups = new Map<string, PageGroup>();
  for (const r of promptRows(rows)) {
    const p = pageOf(r, postMap, hub, siteDomain);
    const g = groups.get(p.key) ?? { ...p, rows: [] };
    g.rows.push(r);
    groups.set(p.key, g);
  }
  const all = [...groups.values()].map((g) => ({ ...g, rows: [...g.rows].sort((a, b) => b.impressions - a.impressions) }));
  const live = all.filter((g) => g.url).sort((a, b) => sumImpr(b) - sumImpr(a));
  const notLive = all.filter((g) => !g.url);

  const out: string[] = [
    `You are updating pages on we360.ai using real Google Search Console data for the "${clusterName}" topic cluster.`,
    "",
    "BEFORE YOU CHANGE ANYTHING:",
    "1. Fetch every Live URL below and read the page as it is today: title, meta description, H1, headings, FAQs and body.",
    "2. Note what the page already covers for each search. Don't add what's already there.",
    "3. Then plan the changes for that page.",
    "",
    "RULES:",
    "- Keep what already works. Change only what these searches need; don't rewrite the whole page.",
    "- Work each search term in naturally. Never repeat a term just to raise keyword density.",
    `- SEO title: ${TITLE_MAX} characters max and keep the page's main keyword. Meta description: ${META_MAX} characters max.`,
    "- The suggested wording below is a starting point. Improve it so it fits the page's current tone and structure.",
    "- Only link with the link text given; don't invent new internal links.",
    "",
    "OUTPUT, for each page:",
    "- The page name and URL.",
    "- A short list of what you changed and why (which search each change serves).",
    "- Every new or rewritten section in full, ready to paste, with where it goes (after which heading).",
    "- The new SEO title and meta description, if they change.",
    "",
    `PAGES TO UPDATE (${live.length})`,
  ];
  live.forEach((g, i) => {
    out.push("", `## ${i + 1}. ${g.name}`, `Live URL: ${g.url}`, `Type: ${g.kind}`, `Searches to cover (${g.rows.length}):`);
    for (const r of g.rows) out.push(...rowLines(r));
  });
  if (notLive.length) {
    out.push("", `PLANNED POSTS NOT LIVE YET (${notLive.length}): nothing to fetch. Cover these searches when the post is written.`);
    notLive.forEach((g) => {
      out.push("", `## ${g.name}`, `Searches to cover (${g.rows.length}):`);
      for (const r of g.rows) out.push(...rowLines(r));
    });
  }
  return out.join("\n");
}

function sumImpr(g: PageGroup): number {
  return g.rows.reduce((s, r) => s + r.impressions, 0);
}
