"use client";

// TT-24: the posts in a person's clusters and how each is getting found -
// Google position (now vs the start of the period), best query, clicks, AI
// visits - plus their remarks. Shown in a "Get your ... posts ranked" target.

import { useState } from "react";
import { Check, ExternalLink, MessageSquareText } from "lucide-react";
import { cn } from "@/lib/utils";
import { toExternalUrl } from "@/lib/url";
import type { RankingPost, RankingStatus } from "@/lib/team-targets/types";

const STATUS: Record<RankingStatus, { label: string; cls: string; hint: string }> = {
  ranking: { label: "Ranking", cls: "border-success-300/60 bg-success-500/10 text-success-700 dark:text-success-400", hint: "Google position 10 or better, or visits from AI tools" },
  moving: { label: "Moving", cls: "border-[#5B45E0]/40 bg-[#5B45E0]/10 text-[#5B45E0] dark:text-[#7B62FF]", hint: "Google position improved 3+ places this period" },
  not_yet: { label: "Not yet", cls: "border-border bg-muted/40 text-muted-foreground", hint: "Live, but not on Google's first page and no AI visits yet" },
  not_live: { label: "Not live", cls: "border-border bg-muted/20 text-muted-foreground/80", hint: "No live page yet - staging only gets internal visitors" },
};
const ORDER: RankingStatus[] = ["ranking", "moving", "not_yet", "not_live"];
const pathOf = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };

export function RankingPosts({ posts }: { posts: RankingPost[] }) {
  const [filter, setFilter] = useState<RankingStatus | "all">("all");
  const counts = Object.fromEntries(ORDER.map((s) => [s, posts.filter((p) => p.status === s).length])) as Record<RankingStatus, number>;
  const shown = posts
    .filter((p) => filter === "all" || p.status === filter)
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.position ?? 999) - (b.position ?? 999));

  return (
    <div className="border-t border-border">
      <div className="px-4 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Posts in your clusters · {posts.filter((p) => p.counted).length} counted
      </div>
      <p className="px-4 pt-1 text-[11px] text-muted-foreground">
        Counted once a live post reaches Google&apos;s top 10 or gets a visit from an AI tool - it then stays counted.
        Log a remark (the post&apos;s link + what you did) to note your work; remarks don&apos;t add to the count.
      </p>
      <div className="flex flex-wrap gap-1 px-4 pt-2">
        {(["all", ...ORDER] as const).map((k) => (
          <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k}
            className={cn("rounded-md border px-2 py-0.5 text-[11px] font-medium",
              filter === k ? "border-[#5B45E0]/40 bg-[#5B45E0]/10 text-[#5B45E0] dark:text-[#7B62FF]" : "border-border text-muted-foreground hover:bg-muted")}>
            {k === "all" ? `All ${posts.length}` : `${STATUS[k].label} ${counts[k]}`}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-5 text-center text-sm text-muted-foreground">No posts here.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border/60">
          {shown.map((p) => (
            <li key={p.itemId} className="px-4 py-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {p.counted && <Check className="size-3.5 shrink-0 text-success-600" aria-label="Counted" />}
                    <span className="truncate text-[13px] font-medium text-foreground" title={p.title}>{p.title}</span>
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {p.clusterName}
                    {p.url && (
                      <> · <a href={toExternalUrl(p.url) ?? p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-mono hover:text-foreground hover:underline">
                        {pathOf(p.url)}<ExternalLink className="size-2.5" />
                      </a></>
                    )}
                  </div>
                </div>
                <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold", STATUS[p.status].cls)} title={STATUS[p.status].hint}>
                  {STATUS[p.status].label}
                </span>
              </div>
              {p.url && (
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted-foreground">
                  <span title="Google average position, last 30 days (lower is better)">
                    Google <span className="font-mono text-foreground">{p.position != null ? `#${p.position}` : "—"}</span>
                    {p.baselinePosition != null && p.position != null && p.baselinePosition !== p.position && (
                      <span className={p.position < p.baselinePosition ? "text-success-700 dark:text-success-400" : "text-warning-700 dark:text-warning-400"}> (was #{p.baselinePosition})</span>
                    )}
                  </span>
                  {p.bestQuery && <span title="Its best search term on Google">best &ldquo;{p.bestQuery.query}&rdquo; <span className="font-mono text-foreground">#{p.bestQuery.position}</span></span>}
                  <span><span className="font-mono text-foreground">{p.clicks}</span> clicks</span>
                  <span><span className="font-mono text-foreground">{p.aiVisits}</span> AI visits</span>
                  {p.gettingTraffic && <span className="rounded-full border border-success-300/60 bg-success-500/10 px-1.5 text-[10px] font-semibold text-success-700 dark:text-success-400">Getting traffic</span>}
                </div>
              )}
              {p.remarks.length > 0 && (
                <ul className="mt-1.5 space-y-0.5">
                  {p.remarks.map((r, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-[11.5px] text-muted-foreground">
                      <MessageSquareText className="mt-0.5 size-3 shrink-0" />
                      <span><span className="text-foreground">{r.note || "(no note)"}</span> · {r.date}{r.by ? ` · ${r.by.split(" ")[0]}` : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
