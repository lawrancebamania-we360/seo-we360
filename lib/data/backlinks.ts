// Backlinks (Ticket 2): reads over backlink_websites / backlink_submissions.
// Every read here is scoped to a date range computed by resolveBacklinkRange -
// the list view's counts and "last submission" are meant to reflect ONLY
// activity inside the selected filter, not all-time totals (a site with zero
// submissions in range still renders as a row showing 0, which is why
// websites are a real table rather than a distinct-list derived from
// submissions - see the migration's own comment for the full reasoning).

import { createClient } from "@/lib/supabase/server";
import { earlierSubmissions, loadSubmissionUses } from "@/lib/backlinks/submission-dups";
import { submissionLinkKey, type SubmissionUse } from "@/lib/backlinks/submission-link";
import { isMissingColumn } from "@/lib/ai-citation/run-state";

export type BacklinkRangeKey =
  | "all" | "yesterday" | "today" | "this_week" | "this_month"
  | "last_3_months" | "last_6_months" | "this_year" | "last_year" | "custom";

export interface BacklinkRange { start?: string; end?: string }

/** TT-15: which site a submission is for (migration 20261201000001; every older row is We360). */
export type SubmissionSite = "we360" | "airtask";
export const SUBMISSION_SITES: { value: SubmissionSite; label: string }[] = [
  { value: "we360", label: "We360" },
  { value: "airtask", label: "Airtask" },
];
export function parseSubmissionSite(v: string | undefined | null): SubmissionSite {
  return v === "airtask" ? "airtask" : "we360";
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

// Server-computed start/end for each preset - mirrors the shape of
// rangeToStart() in app/dashboard/reports/page.tsx, extended with the richer
// preset set + custom bounds task-filters.tsx already uses for its own
// range/start/end URL params. Assumptions (product calls, stated explicitly):
// week starts Monday; year = calendar year Jan 1-Dec 31; "last N months" is a
// rolling window (today minus N calendar months), not aligned month
// boundaries, matching how Reports' existing 30d/90d are rolling windows.
export function resolveBacklinkRange(range: string, customStart?: string, customEnd?: string): BacklinkRange {
  const now = new Date();
  const today = iso(now);
  switch (range as BacklinkRangeKey) {
    case "yesterday": {
      const d = new Date(now); d.setDate(d.getDate() - 1);
      return { start: iso(d), end: iso(d) };
    }
    case "today":
      return { start: today, end: today };
    case "this_week": {
      const d = new Date(now);
      const day = d.getDay(); // 0 = Sunday
      const diffToMonday = day === 0 ? 6 : day - 1;
      d.setDate(d.getDate() - diffToMonday);
      return { start: iso(d), end: today };
    }
    case "this_month": {
      const d = new Date(now.getFullYear(), now.getMonth(), 1);
      return { start: iso(d), end: today };
    }
    case "last_3_months": {
      const d = new Date(now); d.setMonth(d.getMonth() - 3);
      return { start: iso(d), end: today };
    }
    case "last_6_months": {
      const d = new Date(now); d.setMonth(d.getMonth() - 6);
      return { start: iso(d), end: today };
    }
    case "this_year": {
      const d = new Date(now.getFullYear(), 0, 1);
      return { start: iso(d), end: today };
    }
    case "last_year": {
      const s = new Date(now.getFullYear() - 1, 0, 1);
      const e = new Date(now.getFullYear() - 1, 11, 31);
      return { start: iso(s), end: iso(e) };
    }
    case "custom":
      return { start: customStart || undefined, end: customEnd || undefined };
    default: // "all"
      return {};
  }
}

export interface BacklinkWebsiteSummary {
  id: string;
  domain: string;
  submissionCount: number;
  lastSubmissionDate: string | null;
  lastSubmissionUrl: string | null;
  lastSubmissionTopic: string | null;
  lastSubmissionAssigneeName: string | null;
}

export async function getBacklinkWebsites(projectId: string, range: BacklinkRange, site?: SubmissionSite): Promise<BacklinkWebsiteSummary[]> {
  const supabase = await createClient();
  // Removed websites (removed_at set) stay in the table with all their
  // submissions but are hidden here. Before the migration adds that column the
  // same read runs without the filter, so the list never goes blank.
  // BL-5: each site has its own platform list (backlink_websites.site, migration
  // 20261207000001); before that migration both sites share one list.
  const liveQ = (bySite: boolean) => {
    let q = supabase.from("backlink_websites").select("id, domain").eq("project_id", projectId).is("removed_at", null);
    if (bySite && site) q = q.eq("site", site);
    return q;
  };
  let live = await liveQ(true);
  if (live.error && isMissingColumn(live.error.message) && /site/.test(live.error.message)) live = await liveQ(false);
  const { data: websitesData } = live.error && isMissingColumn(live.error.message)
    ? await supabase.from("backlink_websites").select("id, domain").eq("project_id", projectId)
    : live;
  const websites = (websitesData ?? []) as { id: string; domain: string }[];
  if (!websites.length) return [];

  const subsQuery = (bySite: boolean) => {
    let q = supabase
      .from("backlink_submissions")
      .select("website_id, submission_date, submission_url, topic_name, assigned_to")
      .eq("project_id", projectId);
    if (bySite && site) q = q.eq("website", site);
    if (range.start) q = q.gte("submission_date", range.start);
    if (range.end) q = q.lte("submission_date", range.end);
    return q;
  };
  let subsRes = await subsQuery(true);
  // Before the migration every submission is We360.
  if (subsRes.error && isMissingColumn(subsRes.error.message)) subsRes = site === "airtask" ? { data: [], error: null } as never : await subsQuery(false);
  const { data: subsData } = subsRes;
  const subs = (subsData ?? []) as { website_id: string; submission_date: string; submission_url: string; topic_name: string | null; assigned_to: string | null }[];

  const byWebsite = new Map<string, { count: number; lastDate: string | null; lastUrl: string | null; lastTopic: string | null; lastAssigneeId: string | null }>();
  for (const s of subs) {
    const entry = byWebsite.get(s.website_id) ?? { count: 0, lastDate: null, lastUrl: null, lastTopic: null, lastAssigneeId: null };
    entry.count++;
    if (!entry.lastDate || s.submission_date >= entry.lastDate) {
      entry.lastDate = s.submission_date;
      entry.lastUrl = s.submission_url;
      entry.lastTopic = s.topic_name;
      entry.lastAssigneeId = s.assigned_to;
    }
    byWebsite.set(s.website_id, entry);
  }

  // One extra query to resolve names - cheaper than joining profiles into
  // every submission row above when most rows share the same handful of
  // assignees.
  const assigneeIds = [...new Set([...byWebsite.values()].map((e) => e.lastAssigneeId).filter((id): id is string => !!id))];
  const assigneeNames = new Map<string, string>();
  if (assigneeIds.length) {
    const { data: profilesData } = await supabase.from("profiles").select("id, name").in("id", assigneeIds);
    for (const p of (profilesData ?? []) as { id: string; name: string }[]) assigneeNames.set(p.id, p.name);
  }

  // Ticket 20: default order is most-recent-activity first (nulls - no
  // submissions yet - sort last), tie-broken alphabetically. Ticket 19's
  // sortable table lets the team override this per column; this is just the
  // order shown before anyone clicks a header.
  return websites
    .map((w) => ({
      id: w.id,
      domain: w.domain,
      submissionCount: byWebsite.get(w.id)?.count ?? 0,
      lastSubmissionDate: byWebsite.get(w.id)?.lastDate ?? null,
      lastSubmissionUrl: byWebsite.get(w.id)?.lastUrl ?? null,
      lastSubmissionTopic: byWebsite.get(w.id)?.lastTopic ?? null,
      lastSubmissionAssigneeName: (() => {
        const id = byWebsite.get(w.id)?.lastAssigneeId;
        return id ? (assigneeNames.get(id) ?? null) : null;
      })(),
    }))
    .sort((a, b) => {
      if (a.lastSubmissionDate !== b.lastSubmissionDate) {
        if (!a.lastSubmissionDate) return 1;
        if (!b.lastSubmissionDate) return -1;
        return b.lastSubmissionDate.localeCompare(a.lastSubmissionDate);
      }
      return a.domain.localeCompare(b.domain);
    });
}

export interface RemovedBacklinkWebsite {
  id: string;
  domain: string;
  removedAt: string;
  /** All-time count: the submissions that were kept when the website was removed. */
  submissionCount: number;
}

// Websites taken off the list, newest removal first. Empty (not an error)
// before the migration adds removed_at, since nothing can be removed then.
export async function getRemovedBacklinkWebsites(projectId: string, site?: SubmissionSite): Promise<RemovedBacklinkWebsite[]> {
  const supabase = await createClient();
  const removedQ = (bySite: boolean) => {
    let q = supabase.from("backlink_websites").select("id, domain, removed_at")
      .eq("project_id", projectId).not("removed_at", "is", null).order("removed_at", { ascending: false });
    if (bySite && site) q = q.eq("site", site); // BL-5
    return q;
  };
  let res = await removedQ(true);
  if (res.error && isMissingColumn(res.error.message) && /site/.test(res.error.message)) res = await removedQ(false);
  const { data, error } = res;
  if (error || !data?.length) return [];
  const rows = data as { id: string; domain: string; removed_at: string }[];

  // One head-count per website: a plain select of every submission id would
  // hit the 1000-row default cap on a long-running platform.
  const counts = await Promise.all(rows.map(async (w) => {
    const { count } = await supabase
      .from("backlink_submissions")
      .select("id", { count: "exact", head: true })
      .eq("website_id", w.id)
      .eq("project_id", projectId);
    return count ?? 0;
  }));
  return rows.map((w, i) => ({ id: w.id, domain: w.domain, removedAt: w.removed_at, submissionCount: counts[i] }));
}

export interface BacklinkSubmissionRow {
  id: string;
  submissionDate: string;
  submissionUrl: string;
  blogPostLabel: string;
  blogPostUrl: string | null;
  topicName: string | null;
  assignedTo: string | null;
  verificationStatus: string;
  verificationNote: string | null;
  /** BS-3: earlier submissions (any site, any date) with the same post link; non-empty = duplicate. */
  earlierUses: SubmissionUse[];
}

export interface BacklinkWebsiteDetail {
  id: string;
  domain: string;
  /** Set when the website was taken off the list; its page still opens by link. */
  removedAt: string | null;
  submissions: BacklinkSubmissionRow[];
  totalSubmissions: number;
}

export async function getBacklinkWebsiteDetail(
  projectId: string, websiteId: string, range: BacklinkRange, site?: SubmissionSite,
): Promise<BacklinkWebsiteDetail | null> {
  const supabase = await createClient();
  const first = await supabase
    .from("backlink_websites")
    .select("id, domain, removed_at")
    .eq("id", websiteId)
    .eq("project_id", projectId)
    .maybeSingle();
  const { data: website } = first.error && isMissingColumn(first.error.message)
    ? await supabase.from("backlink_websites").select("id, domain").eq("id", websiteId).eq("project_id", projectId).maybeSingle()
    : first;
  if (!website) return null;
  const w = website as { id: string; domain: string; removed_at?: string | null };

  // Ticket 26: total is ALL-TIME (ignores the date filter) - the range-scoped
  // list below answers "what happened in this window", the header stat
  // answers "how many ever, on this platform".
  const countQuery = (bySite: boolean) => {
    let q = supabase.from("backlink_submissions").select("id", { count: "exact", head: true })
      .eq("website_id", websiteId).eq("project_id", projectId);
    if (bySite && site) q = q.eq("website", site);
    return q;
  };
  let countRes = await countQuery(true);
  if (countRes.error && isMissingColumn(countRes.error.message)) countRes = await countQuery(false);
  const totalSubmissions = countRes.count;

  const listQuery = (bySite: boolean) => {
    let q = supabase
      .from("backlink_submissions")
      .select("id, submission_date, submission_url, blog_post_label, blog_post_url, topic_name, assigned_to, verification_status, verification_note, created_at")
      .eq("website_id", websiteId)
      .eq("project_id", projectId)
      .order("submission_date", { ascending: false });
    if (bySite && site) q = q.eq("website", site);
    if (range.start) q = q.gte("submission_date", range.start);
    if (range.end) q = q.lte("submission_date", range.end);
    return q;
  };
  let listRes = await listQuery(true);
  if (listRes.error && isMissingColumn(listRes.error.message)) listRes = await listQuery(false);
  const { data: subsData } = listRes;
  type Row = {
    id: string; submission_date: string; submission_url: string; blog_post_label: string; blog_post_url: string | null;
    topic_name: string | null; assigned_to: string | null; verification_status: string; verification_note: string | null; created_at: string;
  };
  // BS-3: every post link logged in this project, to mark the later repeats.
  const uses = await loadSubmissionUses(supabase, projectId).catch(() => []);
  const submissions = ((subsData ?? []) as Row[]).map((s) => ({
    id: s.id,
    submissionDate: s.submission_date,
    submissionUrl: s.submission_url,
    blogPostLabel: s.blog_post_label,
    blogPostUrl: s.blog_post_url,
    topicName: s.topic_name,
    assignedTo: s.assigned_to,
    verificationStatus: s.verification_status,
    verificationNote: s.verification_note,
    earlierUses: earlierSubmissions(uses, { id: s.id, key: submissionLinkKey(s.submission_url), createdAt: s.created_at }),
  }));

  return { id: w.id, domain: w.domain, removedAt: w.removed_at ?? null, submissions, totalSubmissions: totalSubmissions ?? 0 };
}
