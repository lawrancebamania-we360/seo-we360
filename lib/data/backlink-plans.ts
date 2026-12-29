// BP-1..BP-5: Backlinks Plan. Plans and their keyword targets are stored
// (migration 20261229000002); what's been BUILT is counted here from
// earned_backlinks every time, so a backlink added through Add Backlink counts
// straight away. A backlink counts toward a plan keyword when:
//   - same project, acquired on or after the plan's start date (no end cut-off:
//     the end date is the deadline shown on the plan)
//   - its target URL is the plan's URL (http/https, www, trailing slash, case,
//     query and #anchor ignored)
//   - its link text is the keyword exactly (case and extra spaces ignored)
// Link type Guest Post -> guest posts, Link Exchange -> existing-article links,
// anything else (plain Free / Paid / empty) -> "type not set". Paid = amount
// paid above 0 (or link type "Paid"), else Free. Owner = the backlink's
// "assigned to" person. Server only.

import { createClient } from "@/lib/supabase/server";
import { isMissingTable } from "@/lib/team-targets/db";
import { normalizeLinkType } from "@/lib/backlinks/collaborator-options";

export interface PlanBuilt { guestFree: number; guestPaid: number; existingFree: number; existingPaid: number; unset: number }

export interface PlanLink {
  id: string;
  date: string;
  ownerId: string | null;
  ownerName: string | null;
  website: string;
  backlinkUrl: string;
  kind: "guest" | "existing" | "unset";
  paid: boolean;
}

export interface PlanOwnerRow {
  profileId: string;
  name: string;
  /** false = built links for this keyword but has no share set. */
  hasShare: boolean;
  guestTarget: number;
  existingTarget: number;
  built: PlanBuilt;
  builtTotal: number;
  /** Built beyond their own share (still counts toward the keyword). */
  overShare: number;
}

export interface PlanKeywordRow {
  id: string;
  keyword: string;
  usVolume: number | null;
  guestTarget: number;
  existingTarget: number;
  total: number;
  built: PlanBuilt;
  builtTotal: number;
  left: number;
  /** Built beyond the keyword's total, and who built those (the latest ones). */
  extra: number;
  extraBy: { name: string; count: number }[];
  status: "done" | "in_progress" | "not_started";
  owners: PlanOwnerRow[];
  links: PlanLink[];
}

export interface BacklinkPlanSummary {
  id: string;
  name: string;
  targetUrl: string;
  startDate: string;
  endDate: string;
  keywords: number;
  planned: number;
  /** Built toward the targets (each keyword capped at its total). */
  builtTowardPlan: number;
  extra: number;
}

export interface BacklinkPlanDetail extends BacklinkPlanSummary {
  rows: PlanKeywordRow[];
  totals: { guestTarget: number; existingTarget: number; total: number; built: PlanBuilt; builtTotal: number; left: number; extra: number };
}

const EMPTY = (): PlanBuilt => ({ guestFree: 0, guestPaid: 0, existingFree: 0, existingPaid: 0, unset: 0 });
const sum = (b: PlanBuilt) => b.guestFree + b.guestPaid + b.existingFree + b.existingPaid + b.unset;
const add = (b: PlanBuilt, l: PlanLink) => {
  if (l.kind === "unset") b.unset++;
  else if (l.kind === "guest") { if (l.paid) b.guestPaid++; else b.guestFree++; }
  else if (l.paid) b.existingPaid++; else b.existingFree++;
};

/** "https://www.We360.ai/solutions/employee-monitoring/?utm=x" -> "we360.ai/solutions/employee-monitoring". */
export function normalizePlanUrl(raw: string | null | undefined): string {
  const t = (raw ?? "").trim();
  if (!t) return "";
  // Take the first thing that looks like a URL (some rows have text around it).
  const m = /(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'<>]*/i.exec(t);
  const u = (m ? m[0] : t).toLowerCase();
  return u.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
}

export const normalizeAnchor = (s: string | null | undefined) => (s ?? "").trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").replace(/\s+/g, " ").toLowerCase();

type PlanRow = { id: string; name: string; target_url: string; start_date: string; end_date: string };
type KeywordRow = { id: string; plan_id: string; keyword: string; us_volume: number | null; guest_target: number; existing_target: number; sort: number };
type AllocRow = { keyword_id: string; profile_id: string; guest_target: number; existing_target: number };
type BacklinkRow = {
  id: string; acquired_date: string; anchor_text: string | null; anchor_target: string | null; link_type: string | null;
  amount_paid: number | string | null; assigned_to: string | null; website: string; backlink_url: string;
};

async function loadAll(projectId: string, planId?: string) {
  const supabase = await createClient();
  let pq = supabase.from("backlink_plans").select("id, name, target_url, start_date, end_date").eq("project_id", projectId).order("start_date", { ascending: false });
  if (planId) pq = pq.eq("id", planId);
  const plansRes = await pq;
  if (plansRes.error) return { ready: !isMissingTable(plansRes.error), plans: [] as PlanRow[], keywords: [] as KeywordRow[], allocs: [] as AllocRow[], links: [] as BacklinkRow[], names: new Map<string, string>() };
  const plans = (plansRes.data ?? []) as PlanRow[];
  if (!plans.length) return { ready: true, plans, keywords: [] as KeywordRow[], allocs: [] as AllocRow[], links: [] as BacklinkRow[], names: new Map<string, string>() };

  const { data: kw } = await supabase.from("backlink_plan_keywords")
    .select("id, plan_id, keyword, us_volume, guest_target, existing_target, sort").in("plan_id", plans.map((p) => p.id)).order("sort");
  const keywords = (kw ?? []) as KeywordRow[];
  const { data: al } = keywords.length
    ? await supabase.from("backlink_plan_allocations").select("keyword_id, profile_id, guest_target, existing_target").in("keyword_id", keywords.map((k) => k.id))
    : { data: [] };
  const allocs = (al ?? []) as AllocRow[];

  const earliest = plans.reduce((m, p) => (p.start_date < m ? p.start_date : m), plans[0].start_date);
  const { data: bl } = await supabase.from("earned_backlinks")
    .select("id, acquired_date, anchor_text, anchor_target, link_type, amount_paid, assigned_to, website, backlink_url")
    .eq("project_id", projectId).gte("acquired_date", earliest).not("anchor_text", "is", null).limit(10000);
  const links = (bl ?? []) as BacklinkRow[];

  const people = [...new Set([...allocs.map((a) => a.profile_id), ...links.map((l) => l.assigned_to).filter((x): x is string => !!x)])];
  const names = new Map<string, string>();
  if (people.length) {
    const { data: ps } = await supabase.from("profiles").select("id, name").in("id", people);
    for (const p of (ps ?? []) as { id: string; name: string | null }[]) names.set(p.id, p.name?.trim() || "Unnamed");
  }
  return { ready: true, plans, keywords, allocs, links, names };
}

export function buildPlan(plan: PlanRow, keywords: KeywordRow[], allocs: AllocRow[], links: BacklinkRow[], names: Map<string, string>): BacklinkPlanDetail {
  const target = normalizePlanUrl(plan.target_url);
  const mine = keywords.filter((k) => k.plan_id === plan.id);
  const byAnchor = new Map(mine.map((k) => [normalizeAnchor(k.keyword), k.id]));
  const linksByKeyword = new Map<string, PlanLink[]>();
  for (const b of links) {
    if (b.acquired_date < plan.start_date) continue;
    if (normalizePlanUrl(b.anchor_target) !== target) continue;
    const kid = byAnchor.get(normalizeAnchor(b.anchor_text));
    if (!kid) continue;
    const type = normalizeLinkType(b.link_type);
    const kind: PlanLink["kind"] = type === "Guest Post" ? "guest" : type === "Link Exchange" ? "existing" : "unset";
    const paid = Number(b.amount_paid ?? 0) > 0 || type === "Paid";
    const list = linksByKeyword.get(kid) ?? [];
    list.push({ id: b.id, date: b.acquired_date, ownerId: b.assigned_to, ownerName: b.assigned_to ? names.get(b.assigned_to) ?? null : null, website: b.website, backlinkUrl: b.backlink_url, kind, paid });
    linksByKeyword.set(kid, list);
  }

  const rows: PlanKeywordRow[] = mine.map((k) => {
    const ls = (linksByKeyword.get(k.id) ?? []).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const built = EMPTY();
    ls.forEach((l) => add(built, l));
    const total = k.guest_target + k.existing_target;
    const builtTotal = sum(built);
    const extra = Math.max(0, builtTotal - total);
    // The links past the keyword's total (the latest ones) are the "extra" ones.
    const extraCount = new Map<string, number>();
    for (const l of ls.slice(total)) { const n = l.ownerName ?? "No owner"; extraCount.set(n, (extraCount.get(n) ?? 0) + 1); }

    const ownerMap = new Map<string, PlanOwnerRow>();
    for (const a of allocs.filter((x) => x.keyword_id === k.id)) {
      ownerMap.set(a.profile_id, { profileId: a.profile_id, name: names.get(a.profile_id) ?? "Unnamed", hasShare: true, guestTarget: a.guest_target, existingTarget: a.existing_target, built: EMPTY(), builtTotal: 0, overShare: 0 });
    }
    for (const l of ls) {
      if (!l.ownerId) continue;
      const o = ownerMap.get(l.ownerId) ?? { profileId: l.ownerId, name: l.ownerName ?? "Unnamed", hasShare: false, guestTarget: 0, existingTarget: 0, built: EMPTY(), builtTotal: 0, overShare: 0 };
      add(o.built, l);
      ownerMap.set(l.ownerId, o);
    }
    const owners = [...ownerMap.values()].map((o) => {
      const bt = sum(o.built);
      return { ...o, builtTotal: bt, overShare: o.hasShare ? Math.max(0, bt - (o.guestTarget + o.existingTarget)) : 0 };
    }).sort((a, b) => Number(b.hasShare) - Number(a.hasShare) || a.name.localeCompare(b.name));

    return {
      id: k.id, keyword: k.keyword, usVolume: k.us_volume, guestTarget: k.guest_target, existingTarget: k.existing_target, total,
      built, builtTotal, left: Math.max(0, total - builtTotal), extra,
      extraBy: [...extraCount].map(([name, count]) => ({ name, count })),
      status: total > 0 && builtTotal >= total ? "done" : builtTotal > 0 ? "in_progress" : "not_started",
      owners, links: ls,
    };
  });

  const totalsBuilt = EMPTY();
  for (const r of rows) (Object.keys(totalsBuilt) as (keyof PlanBuilt)[]).forEach((key) => { totalsBuilt[key] += r.built[key]; });
  const totals = {
    guestTarget: rows.reduce((s, r) => s + r.guestTarget, 0),
    existingTarget: rows.reduce((s, r) => s + r.existingTarget, 0),
    total: rows.reduce((s, r) => s + r.total, 0),
    built: totalsBuilt,
    builtTotal: sum(totalsBuilt),
    left: rows.reduce((s, r) => s + r.left, 0),
    extra: rows.reduce((s, r) => s + r.extra, 0),
  };
  return {
    id: plan.id, name: plan.name, targetUrl: plan.target_url, startDate: plan.start_date, endDate: plan.end_date,
    keywords: rows.length, planned: totals.total, builtTowardPlan: totals.total - totals.left, extra: totals.extra,
    rows, totals,
  };
}

export async function getBacklinkPlans(projectId: string): Promise<{ ready: boolean; plans: BacklinkPlanSummary[] }> {
  const { ready, plans, keywords, allocs, links, names } = await loadAll(projectId);
  return {
    ready,
    plans: plans.map((p) => {
      const d = buildPlan(p, keywords, allocs, links, names);
      return { id: d.id, name: d.name, targetUrl: d.targetUrl, startDate: d.startDate, endDate: d.endDate, keywords: d.keywords, planned: d.planned, builtTowardPlan: d.builtTowardPlan, extra: d.extra };
    }),
  };
}

export async function getBacklinkPlanDetail(projectId: string, planId: string): Promise<{ ready: boolean; plan: BacklinkPlanDetail | null }> {
  const { ready, plans, keywords, allocs, links, names } = await loadAll(projectId, planId);
  return { ready, plan: plans[0] ? buildPlan(plans[0], keywords, allocs, links, names) : null };
}
