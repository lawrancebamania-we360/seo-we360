"use client";

// BC-13 / BC-14: the Blog rankings table - one row per live blog, sortable by
// any column, filtered by cluster / in-tool / search, Search Console numbers
// for a Start-End date range (3 months back from today by default). The last
// five columns are the team's notes and save as they're changed.

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ExternalLink, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { SearchBox, matchesQuery } from "@/components/ui/search-box";
import { cn } from "@/lib/utils";
import { saveBlogTracking } from "@/lib/actions/blog-tracking";
import type { BlogRankingRow, BlogRankingsResult, BlogTracking } from "@/lib/data/blog-rankings";

type Key = "sno" | "url" | "type" | "cluster" | "keyword" | "volume" | "updated" | "ranking" | "clicks" | "impressions" | "ctr" | "position" | "action" | "reason" | "mergeTo" | "priority" | "inTool";
type Field = keyof BlogTracking;

const NUM = new Intl.NumberFormat("en-US");
const ACTIONS = ["Keep", "Update", "Merge", "Redirect", "Noindex", "Delete"];
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function BlogRankingsTable({ data, projectId, defaultRange }: {
  data: BlogRankingsResult;
  projectId: string;
  defaultRange: { start: string; end: string };
}) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [q, setQ] = useState("");
  const [cluster, setCluster] = useState("");
  const [inTool, setInTool] = useState<"" | "yes" | "no">("");
  const [postType, setPostType] = useState<"" | "blog" | "guide">("");
  const [sort, setSort] = useState<{ key: Key; dir: "asc" | "desc" }>({ key: "impressions", dir: "desc" });
  // Notes typed on this page, ahead of the next server render.
  const [edits, setEdits] = useState<Record<string, Partial<BlogTracking>>>({});

  const rangeLabel = `${fmtDate(data.range.start)} to ${fmtDate(data.range.end)}`;
  const setRange = (start: string, end: string) => {
    if (!start || !end) return;
    const p = new URLSearchParams();
    if (start !== defaultRange.start || end !== defaultRange.end) { p.set("start", start); p.set("end", end); }
    startLoading(() => router.replace(`/dashboard/blog-clusters/rankings${p.size ? `?${p}` : ""}`));
  };

  // Sno = place in the default order (most impressions first), kept through sorting and filtering.
  const sno = useMemo(() => {
    const order = [...data.rows].sort((a, b) => (b.impressions ?? -1) - (a.impressions ?? -1) || a.urlKey.localeCompare(b.urlKey));
    return new Map(order.map((r, i) => [r.urlKey, i + 1]));
  }, [data.rows]);
  const clusters = useMemo(() => [...new Set(data.rows.map((r) => r.clusterName).filter((c): c is string => !!c))].sort(), [data.rows]);
  const tracking = (r: BlogRankingRow): BlogTracking => ({ ...r.tracking, ...edits[r.urlKey] });

  const shown = useMemo(() => {
    const rows = data.rows.filter((r) =>
      (!cluster || r.clusterName === cluster) &&
      (!inTool || (inTool === "yes") === r.inTool) &&
      (!postType || typeOf(r) === postType) &&
      matchesQuery(q, r.urlKey, r.clusterName, r.keyword, r.tracking.action, r.tracking.reason));
    const val = (r: BlogRankingRow): string | number | null => {
      const t = { ...r.tracking, ...edits[r.urlKey] };
      switch (sort.key) {
        case "sno": return sno.get(r.urlKey) ?? null;
        case "url": return r.urlKey;
        case "type": return typeOf(r);
        case "cluster": return r.clusterName?.toLowerCase() ?? null;
        case "keyword": return r.keyword?.toLowerCase() ?? null;
        case "volume": return r.ahrefsVolume;
        case "updated": return t.updatedStatus;
        case "ranking": return r.ranking;
        case "clicks": return r.clicks;
        case "impressions": return r.impressions;
        case "ctr": return r.ctr;
        case "position": return r.position;
        case "action": return t.action?.toLowerCase() ?? null;
        case "reason": return t.reason?.toLowerCase() ?? null;
        case "mergeTo": return t.mergeTo?.toLowerCase() ?? null;
        case "priority": return t.priority;
        case "inTool": return r.inTool ? 0 : 1;
      }
    };
    const mul = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; // empty values always last
      if (vb == null) return -1;
      return (typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb))) * mul;
    });
  }, [data.rows, cluster, inTool, postType, q, sort, sno, edits]);

  const onSort = (key: Key) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: ["clicks", "impressions", "ctr", "volume"].includes(key) ? "desc" : "asc" }));

  const save = async (r: BlogRankingRow, field: Field, value: string | null) => {
    const before = tracking(r)[field];
    if ((before ?? null) === (value?.trim() || null)) return;
    setEdits((e) => ({ ...e, [r.urlKey]: { ...e[r.urlKey], [field]: value?.trim() || null } }));
    const res = await saveBlogTracking({ project_id: projectId, url: r.url, field, value });
    if (!res.ok) {
      toast.error(res.error ?? "Could not save that.");
      setEdits((e) => ({ ...e, [r.urlKey]: { ...e[r.urlKey], [field]: before } }));
    }
  };

  const th = (key: Key, label: string, opts: { right?: boolean; w?: string; title?: string; pin?: string } = {}) => {
    const active = sort.key === key;
    const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th key={key} className={cn("sticky top-0 z-10 border-b border-border bg-muted px-2.5 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground", opts.right ? "text-right" : "text-left", opts.w, opts.pin && `z-30 ${opts.pin}`)}
        title={opts.title} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" onClick={() => onSort(key)} className={cn("inline-flex items-center gap-1 text-left uppercase hover:text-foreground", opts.right && "flex-row-reverse text-right", active && "text-foreground")}>
          <span>{label}</span><Icon className={cn("size-3 shrink-0", !active && "opacity-40")} />
        </button>
      </th>
    );
  };

  return (
    <div className="space-y-3">
      {/* BC-15: title on the left, every filter beside it - the table gets the rest of the screen. */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-border pb-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">Blog rankings</h1>
          <p className="text-sm text-muted-foreground">How each of our {data.rows.length} live blogs and guides is doing on Google, and what we plan to do with it.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] font-medium text-muted-foreground" title="Search Console runs about 2-3 days behind, so the last days of the range may be empty.">
            Start date
            <Input type="date" value={data.range.start} max={data.range.end} onChange={(e) => setRange(e.target.value, data.range.end)} className="mt-1 h-9 w-[150px] text-[13px]" />
          </label>
          <label className="text-[11px] font-medium text-muted-foreground" title="Search Console runs about 2-3 days behind, so the last days of the range may be empty.">
            End date
            <Input type="date" value={data.range.end} min={data.range.start} onChange={(e) => setRange(data.range.start, e.target.value)} className="mt-1 h-9 w-[150px] text-[13px]" />
          </label>
          {(data.range.start !== defaultRange.start || data.range.end !== defaultRange.end) && (
            <button type="button" onClick={() => setRange(defaultRange.start, defaultRange.end)} className="mb-2 text-[12px] font-medium text-[#5B45E0] hover:underline dark:text-[#7B62FF]">Last 3 months</button>
          )}
          <select value={postType} onChange={(e) => setPostType(e.target.value as "" | "blog" | "guide")} aria-label="Filter by post type" className="h-9 rounded-md border border-border bg-background px-2 text-[13px]">
            <option value="">Post type: All</option>
            <option value="blog">Blogs</option>
            <option value="guide">Guides</option>
          </select>
          <select value={cluster} onChange={(e) => setCluster(e.target.value)} aria-label="Filter by cluster" className="h-9 w-[180px] rounded-md border border-border bg-background px-2 text-[13px]">
            <option value="">All clusters</option>
            {clusters.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={inTool} onChange={(e) => setInTool(e.target.value as "" | "yes" | "no")} aria-label="Filter by in our SEO tool" className="h-9 rounded-md border border-border bg-background px-2 text-[13px]">
            <option value="">In our SEO tool: all</option>
            <option value="yes">In our SEO tool: Yes</option>
            <option value="no">In our SEO tool: No</option>
          </select>
          <SearchBox value={q} onChange={setQ} placeholder="Search URL, keyword, cluster..." className="w-full sm:w-56" />
          <span className="mb-2 text-[12px] text-muted-foreground">
            {loading ? <span className="inline-flex items-center gap-1"><Loader2 className="size-3.5 animate-spin" /> Loading...</span> : <><b className="text-foreground">{shown.length}</b> of {data.rows.length}</>}
          </span>
        </div>
      </div>

      {!data.gscOk && (
        <p className="flex items-center gap-1.5 rounded-md border border-warning-300 bg-warning-50 px-3 py-2 text-[12.5px] text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/10 dark:text-warning-300">
          <AlertTriangle className="size-3.5 shrink-0" /> Search Console numbers couldn&apos;t be loaded: {data.gscError ?? "unknown error"}. The rest of the table still works.
        </p>
      )}
      {!data.trackingReady && (
        <p className="flex items-center gap-1.5 rounded-md border border-warning-300 bg-warning-50 px-3 py-2 text-[12.5px] text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/10 dark:text-warning-300">
          <AlertTriangle className="size-3.5 shrink-0" /> The last five columns can be edited once migration 20261229000001 is applied in Supabase.
        </p>
      )}

      <div className={cn("overflow-auto rounded-xl border border-border", loading && "opacity-60")} style={{ maxHeight: "calc(100vh - 190px)" }}>
        <table className="w-full min-w-[1990px] border-separate border-spacing-0 text-[12.5px]">
          <thead>
            <tr>
              {th("sno", "Sno.", { w: "w-14 min-w-14", pin: PIN_SNO })}
              {th("url", "Blog URL", { w: "w-[300px] min-w-[300px]", pin: PIN_URL })}
              {th("type", "Post type", { w: "w-[90px]" })}
              {th("cluster", "Cluster Name", { w: "w-[170px]" })}
              {th("keyword", "Blog keyword", { w: "w-[190px]" })}
              {th("volume", "Ahrefs Volume", { right: true, w: "w-[110px]" })}
              {th("updated", "Updated / Not", { w: "w-[130px]" })}
              {th("ranking", "Ranking", { right: true, w: "w-[90px]", title: "Google position for the blog keyword in these dates" })}
              {th("clicks", `GSC Clicks (${rangeLabel})`, { right: true, w: "w-[130px]" })}
              {th("impressions", `GSC Impressions (${rangeLabel})`, { right: true, w: "w-[140px]" })}
              {th("ctr", `GSC CTR (${rangeLabel})`, { right: true, w: "w-[120px]" })}
              {th("position", `GSC Avg Position (${rangeLabel})`, { right: true, w: "w-[140px]" })}
              {th("action", "Action", { w: "w-[130px]" })}
              {th("reason", "Reason", { w: "w-[220px]" })}
              {th("mergeTo", "Merge / redirect to", { w: "w-[220px]" })}
              {th("priority", "Priority", { w: "w-[90px]" })}
              {th("inTool", "Existing in our SEO tool", { w: "w-[110px]" })}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={17} className="px-3 py-10 text-center text-sm text-muted-foreground">No blogs or guides match these filters.</td></tr>
            )}
            {shown.map((r) => {
              const t = tracking(r);
              const editable = data.trackingReady;
              return (
                <tr key={r.urlKey} className="group/row align-top hover:bg-muted/30 [&>td]:border-b [&>td]:border-border/60">
                  <td className={cn("px-2.5 py-2 font-mono text-[11.5px] text-muted-foreground", PIN_SNO, PIN_CELL)}>{sno.get(r.urlKey)}</td>
                  <td className={cn("px-2.5 py-2", PIN_URL, PIN_CELL)}>
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-1 text-[#5B45E0] [overflow-wrap:anywhere] hover:underline dark:text-[#7B62FF]">
                      {r.urlKey}<ExternalLink className="mt-0.5 size-3 shrink-0" />
                    </a>
                  </td>
                  <td className="px-2.5 py-2">
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", typeOf(r) === "guide" ? "bg-info-500/15 text-info-700 dark:text-info-300" : "bg-[#5B45E0]/10 text-[#5B45E0] dark:text-[#9C88FF]")}>{typeOf(r) === "guide" ? "Guide" : "Blog"}</span>
                  </td>
                  <td className="px-2.5 py-2 text-foreground">
                    {r.clusterId ? <a href={`/dashboard/blog-clusters/${r.clusterId}`} className="hover:underline">{r.clusterName}</a> : <Dash />}
                  </td>
                  <td className="px-2.5 py-2 text-foreground">{r.keyword ?? <Dash />}</td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums">{r.ahrefsVolume != null ? NUM.format(r.ahrefsVolume) : <Dash />}</td>
                  <td className="px-2 py-1.5">
                    <select value={t.updatedStatus ?? ""} disabled={!editable} onChange={(e) => save(r, "updatedStatus", e.target.value || null)}
                      aria-label="Updated / Not" className={cellInput(!t.updatedStatus)}>
                      <option value="">—</option>
                      <option value="updated">Updated</option>
                      <option value="not_updated">Not updated</option>
                    </select>
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums">{r.ranking != null ? r.ranking.toFixed(1) : <Dash />}</td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums">{r.clicks != null ? NUM.format(r.clicks) : <Dash />}</td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums">{r.impressions != null ? NUM.format(r.impressions) : <Dash />}</td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums">{r.ctr != null ? `${(r.ctr * 100).toFixed(2)}%` : <Dash />}</td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums">{r.position != null ? r.position.toFixed(1) : <Dash />}</td>
                  <td className="px-2 py-1.5">
                    <TextCell value={t.action} list="blog-rank-actions" disabled={!editable} onSave={(v) => save(r, "action", v)} label="Action" />
                  </td>
                  <td className="px-2 py-1.5"><TextCell value={t.reason} disabled={!editable} onSave={(v) => save(r, "reason", v)} label="Reason" /></td>
                  <td className="px-2 py-1.5"><TextCell value={t.mergeTo} disabled={!editable} onSave={(v) => save(r, "mergeTo", v)} label="Merge / redirect to" placeholder="URL" /></td>
                  <td className="px-2 py-1.5">
                    <select value={t.priority ?? ""} disabled={!editable} onChange={(e) => save(r, "priority", e.target.value || null)}
                      aria-label="Priority" className={cellInput(!t.priority)}>
                      <option value="">—</option>
                      <option value="P1">P1</option>
                      <option value="P2">P2</option>
                      <option value="P3">P3</option>
                    </select>
                  </td>
                  <td className="px-2.5 py-2">
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", r.inTool ? "bg-success-500/15 text-success-700 dark:text-success-400" : "bg-muted text-muted-foreground")}>{r.inTool ? "Yes" : "No"}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <datalist id="blog-rank-actions">{ACTIONS.map((a) => <option key={a} value={a} />)}</datalist>
      </div>
    </div>
  );
}

// BC-16: Sno. and Blog URL stay pinned on the left while the rest scrolls sideways.
const PIN_SNO = "sticky left-0";
const PIN_URL = "sticky left-14 shadow-[inset_-1px_0_0_var(--border),8px_0_10px_-8px_rgb(0_0_0/0.18)]";
const PIN_CELL = "z-20 bg-background group-hover/row:bg-[color-mix(in_oklab,var(--muted)_30%,var(--background))]";

/** BC-17: a /guides/ page is a guide; everything else here is a blog. */
const typeOf = (r: BlogRankingRow): "blog" | "guide" => (r.urlKey.startsWith("/guides/") ? "guide" : "blog");

const cellInput = (empty: boolean) =>
  cn("h-8 w-full rounded-md border border-transparent bg-transparent px-1.5 text-[12.5px] outline-none hover:border-border focus:border-primary/40 focus:bg-background disabled:cursor-not-allowed disabled:hover:border-transparent", empty && "text-muted-foreground");

/** A text note that saves when you leave the box (or press Enter). */
function TextCell({ value, onSave, disabled, list, label, placeholder }: {
  value: string | null; onSave: (v: string | null) => void; disabled?: boolean; list?: string; label: string; placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const shown = draft ?? value ?? "";
  return (
    <input value={shown} disabled={disabled} list={list} aria-label={label} placeholder={disabled ? "" : placeholder ?? "—"}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== null && !cancelled.current) onSave(draft); cancelled.current = false; setDraft(null); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { cancelled.current = true; (e.target as HTMLInputElement).blur(); } }}
      className={cellInput(!shown)} title={shown || undefined} />
  );
}

function Dash() {
  return <span className="text-muted-foreground/60">—</span>;
}
