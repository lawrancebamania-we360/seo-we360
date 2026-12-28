// RC-1..RC-4: find where a Reddit thread was already used, across every month
// of a project. Server only (reads with whichever Supabase client it is given).

import type { SupabaseClient } from "@supabase/supabase-js";
import { monthLabel } from "@/lib/data/reddit-citations";
import { isRedditShareLink, redditThreadId, type RedditThreadUse } from "@/lib/reddit-citations/thread";

export interface ThreadUseRow extends RedditThreadUse { threadId: string }

/**
 * Open a Reddit share link (/r/<sub>/s/<code>) and return the thread link it
 * redirects to, or null when Reddit can't be reached or doesn't redirect to a thread.
 */
export async function resolveRedditShareLink(url: string): Promise<string | null> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    let res: Response;
    try {
      res = await fetch(current, {
        method: "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8_000),
        headers: { "user-agent": "Mozilla/5.0 (compatible; we360-seo-dashboard)" },
      });
    } catch { return null; }
    const loc = res.headers.get("location");
    if (!loc || res.status < 300 || res.status >= 400) return null;
    try { current = new URL(loc, current).toString(); } catch { return null; }
    if (redditThreadId(current)) {
      const u = new URL(current);
      u.search = ""; u.hash = "";
      return u.toString();
    }
    if (!isRedditShareLink(current) && !/reddit\.com/i.test(current)) return null;
  }
  return null;
}

/** Every citation in the project (live months only) that links a Reddit thread. */
export async function loadThreadUses(db: SupabaseClient, projectId: string): Promise<ThreadUseRow[]> {
  const { data: clusters } = await db
    .from("reddit_citation_clusters").select("id, month_key, title")
    .eq("project_id", projectId).is("removed_at", null);
  const cs = (clusters ?? []) as { id: string; month_key: string; title: string | null }[];
  if (!cs.length) return [];
  const label = new Map(cs.map((c) => [c.id, c.title?.trim() || monthLabel(c.month_key)]));

  const { data: items } = await db
    .from("reddit_citation_items")
    .select("id, cluster_id, prompt, reddit_link, example, owner_id, published, created_at")
    .in("cluster_id", cs.map((c) => c.id))
    .not("reddit_link", "is", null);
  const rows = (items ?? []) as {
    id: string; cluster_id: string; prompt: string; reddit_link: string | null; example: string | null;
    owner_id: string | null; published: boolean; created_at: string;
  }[];

  const ownerIds = [...new Set(rows.map((r) => r.owner_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ownerIds.length) {
    const { data: ps } = await db.from("profiles").select("id, name").in("id", ownerIds);
    for (const p of (ps ?? []) as { id: string; name: string }[]) names.set(p.id, p.name);
  }

  const out: ThreadUseRow[] = [];
  for (const r of rows) {
    const threadId = redditThreadId(r.reddit_link);
    if (!threadId) continue;
    out.push({
      threadId, itemId: r.id, clusterId: r.cluster_id, monthLabel: label.get(r.cluster_id) ?? "",
      prompt: r.prompt, ownerName: r.owner_id ? names.get(r.owner_id) ?? null : null,
      redditLink: r.reddit_link, example: r.example, published: r.published, createdAt: r.created_at,
    });
  }
  return out;
}

/** Added before `item` (oldest first): only the later entries count as duplicates. */
export function earlierUses(all: ThreadUseRow[], item: { itemId: string; threadId: string | null; createdAt: string }): RedditThreadUse[] {
  if (!item.threadId) return [];
  const before = (a: { createdAt: string; itemId: string }) =>
    a.createdAt < item.createdAt || (a.createdAt === item.createdAt && a.itemId < item.itemId);
  return all
    .filter((u) => u.threadId === item.threadId && u.itemId !== item.itemId && before(u))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(({ threadId: _t, ...u }) => { void _t; return u; });
}
