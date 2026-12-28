// BS-2 / BS-3: where a submission post link was already logged, across both
// sites' lists and all dates. Server only.

import type { SupabaseClient } from "@supabase/supabase-js";
import { submissionLinkKey, type SubmissionUse } from "@/lib/backlinks/submission-link";

export interface SubmissionUseRow extends SubmissionUse { key: string }

/** Every submission in the project with a comparable post link (paged past 1,000 rows). */
export async function loadSubmissionUses(db: SupabaseClient, projectId: string): Promise<SubmissionUseRow[]> {
  type Row = {
    id: string; website_id: string; submission_date: string; submission_url: string; blog_post_label: string;
    blog_post_url: string | null; assigned_to: string | null; created_by: string | null; created_at: string; website?: string | null;
  };
  const rows: Row[] = [];
  let withSite = true;
  for (let from = 0; from < 20_000; from += 1000) {
    const cols = `id, website_id, submission_date, submission_url, blog_post_label, blog_post_url, assigned_to, created_by, created_at${withSite ? ", website" : ""}`;
    let res = await db.from("backlink_submissions").select(cols).eq("project_id", projectId).order("created_at").range(from, from + 999);
    if (res.error && withSite) { withSite = false; res = await db.from("backlink_submissions").select(cols.replace(", website", "")).eq("project_id", projectId).order("created_at").range(from, from + 999); }
    if (res.error) break;
    const page = (res.data ?? []) as unknown as Row[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  if (!rows.length) return [];

  const websiteIds = [...new Set(rows.map((r) => r.website_id))];
  const people = [...new Set(rows.map((r) => r.assigned_to ?? r.created_by).filter((x): x is string => !!x))];
  const [{ data: ws }, { data: ps }] = await Promise.all([
    db.from("backlink_websites").select("id, domain").in("id", websiteIds),
    people.length ? db.from("profiles").select("id, name").in("id", people) : Promise.resolve({ data: [] }),
  ]);
  const domain = new Map(((ws ?? []) as { id: string; domain: string }[]).map((w) => [w.id, w.domain]));
  const name = new Map(((ps ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));

  const out: SubmissionUseRow[] = [];
  for (const r of rows) {
    const key = submissionLinkKey(r.submission_url);
    if (!key) continue;
    const who = r.assigned_to ?? r.created_by;
    out.push({
      key, id: r.id, websiteId: r.website_id, platform: domain.get(r.website_id) ?? "",
      site: r.website === "airtask" ? "airtask" : "we360",
      submissionDate: r.submission_date, submissionUrl: r.submission_url,
      blogPostLabel: r.blog_post_label, blogPostUrl: r.blog_post_url,
      ownerName: who ? name.get(who) ?? null : null, createdAt: r.created_at,
    });
  }
  return out;
}

/** Submissions of the same link added before `item`, oldest first: only later entries count as duplicates. */
export function earlierSubmissions(all: SubmissionUseRow[], item: { id: string; key: string | null; createdAt: string }): SubmissionUse[] {
  if (!item.key) return [];
  return all
    .filter((u) => u.key === item.key && u.id !== item.id && (u.createdAt < item.createdAt || (u.createdAt === item.createdAt && u.id < item.id)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(({ key: _k, ...u }) => { void _k; return u; });
}
