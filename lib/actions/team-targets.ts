"use server";

// Team Targets: every write. The tables are read-only for signed-in users (see
// the migration), so these actions use the service role AFTER deciding who the
// caller is:
//   - add / edit / remove / import targets ........ admins
//   - report a week's number ...................... the target's owner, its
//                                                    co-owner, or an admin
//   - verify or send back a reported number ....... admins, but never for a
//                                                    number they reported
//                                                    themselves
// That last rule is what makes "verified" mean a second pair of eyes.

import { revalidatePath } from "next/cache";
import { isLinkOptionalTask } from "@/lib/team-targets/link-optional";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { toExternalUrl, hostFromUrl } from "@/lib/url";
import { matchMember, parseTargetPaste, targetKey, parseLogPaste, linkKey, normalizeLogDate, type SkippedLine } from "@/lib/team-targets/parse";
import { isMissingTable, MIGRATION_NOTICE } from "@/lib/team-targets/db";
import { isMissingColumn } from "@/lib/ai-citation/run-state";
import { addDays, todayIst } from "@/lib/team-targets/week";
import { addMonths, isMonthKey, monthBounds, monthLabel } from "@/lib/team-targets/period";
import type { TargetFrequency } from "@/lib/team-targets/types";

type Result = { ok: boolean; error?: string };
// isOwner = super_admin. Only the owner can hand-verify what the AI couldn't,
// since nearly everyone here is an admin and a second admin is not a real check.
interface Actor { userId: string; isAdmin: boolean; isOwner: boolean }

const PAGE = "/dashboard/team-targets";

/** TT-8: every logged task counts as soon as it is logged. */
const LOGGED_REASON = "Counted when logged.";
const FREQUENCIES = ["daily", "weekly", "monthly"] as const;

// Input comes from the browser, so a bad value must come back as a sentence the
// person can act on, not as a thrown error that leaves their dialog hanging.
const ID = z.string().uuid("Something went wrong with that request. Refresh the page and try again.");
const firstIssue = (err: z.ZodError): string => err.issues[0]?.message || "Some of those details are not valid.";

// Signed in, allowed into this project, and is the person an admin? The service
// role below ignores RLS, so project access has to be checked here.
async function authorize(projectId: string): Promise<{ actor: Actor } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated." };
  const { data: access } = await supabase.rpc("has_project_access", { p_project_id: projectId });
  if (access !== true) return { error: "You do not have access to this project." };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = (profile as { role?: string } | null)?.role;
  return { actor: { userId: user.id, isAdmin: role === "admin" || role === "super_admin", isOwner: role === "super_admin" } };
}

async function authorizeAdmin(projectId: string): Promise<{ actor: Actor } | { error: string }> {
  const r = await authorize(projectId);
  if ("error" in r) return r;
  return r.actor.isAdmin ? r : { error: "Only admins can do this." };
}

async function authorizeOwner(projectId: string): Promise<{ actor: Actor } | { error: string }> {
  const r = await authorize(projectId);
  if ("error" in r) return r;
  return r.actor.isOwner ? r : { error: "Only the owner can do this." };
}

// Real, non-client team members: the only people a target can be owned by.
async function loadMembers(): Promise<{ id: string; name: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("id, name").neq("role", "client").order("name");
  return (data ?? []) as { id: string; name: string }[];
}

interface ExistingTarget { id: string; task: string; owner_id: string | null; removed_at: string | null; effective_from?: string | null; effective_to?: string | null }

async function loadExistingTargets(projectId: string): Promise<{ targets?: ExistingTarget[]; error?: string }> {
  const admin = createAdminClient();
  const sel = (cols: string) => admin.from("team_targets").select(cols).eq("project_id", projectId);
  let res = await sel("id, task, owner_id, removed_at, effective_from, effective_to");
  if (res.error && isMissingColumn(res.error.message)) res = await sel("id, task, owner_id, removed_at");
  if (res.error) return { error: isMissingTable(res.error) ? MIGRATION_NOTICE : "Could not read the existing targets." };
  return { targets: (res.data ?? []) as unknown as ExistingTarget[] };
}

/** TT-27: does a version's in-effect range overlap [from, to]? (null = open) */
function overlaps(t: { effective_from?: string | null; effective_to?: string | null }, r: { from: string | null; to: string | null }): boolean {
  const startsBeforeEnd = !r.to || !t.effective_from || t.effective_from <= r.to;
  const endsAfterStart = !r.from || !t.effective_to || t.effective_to >= r.from;
  return startsBeforeEnd && endsAfterStart;
}

function indexTargets(targets: ExistingTarget[]): Map<string, ExistingTarget> {
  const map = new Map<string, ExistingTarget>();
  for (const t of targets) if (t.owner_id) map.set(targetKey(t.task, t.owner_id), t);
  return map;
}

// ---- Import: parse and match only (step 1), then a separate commit (step 2) ----

const PreviewInput = z.object({
  project_id: ID,
  pasted_text: z.string().min(1, "Paste your rows first.").max(200_000, "That paste is too large. Import it in smaller batches."),
});

export interface PreviewTargetRow {
  tempId: string;
  task: string;
  ownerName: string;
  coOwnerName: string;
  target: number;
  frequency: TargetFrequency;
  /** The team member the pasted name matched, or null when the person must pick one. */
  ownerId: string | null;
  coOwnerId: string | null;
  /** True when the same task for the same owner already exists, so importing updates it. */
  exists: boolean;
}

export interface PreviewTeamTargetsResult {
  ok: boolean;
  error?: string;
  rows?: PreviewTargetRow[];
  skipped?: SkippedLine[];
}

export async function previewTeamTargetsImport(input: z.infer<typeof PreviewInput>): Promise<PreviewTeamTargetsResult> {
  const parsed = PreviewInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, pasted_text } = parsed.data;
  const auth = await authorizeAdmin(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const { rows, skipped } = parseTargetPaste(pasted_text);
  if (!rows.length) {
    return {
      ok: false,
      skipped,
      error: "No usable rows found. Each row needs a Task, an Owner, a whole-number Target and a Frequency (daily, weekly or monthly).",
    };
  }

  const existing = await loadExistingTargets(project_id);
  if (existing.error) return { ok: false, error: existing.error };
  const index = indexTargets(existing.targets ?? []);
  const members = await loadMembers();

  const preview = rows.map((r, i): PreviewTargetRow => {
    const ownerId = matchMember(r.ownerName, members);
    return {
      tempId: `row-${i}`,
      task: r.task,
      ownerName: r.ownerName,
      coOwnerName: r.coOwnerName,
      target: r.target,
      frequency: r.frequency,
      ownerId,
      coOwnerId: r.coOwnerName ? matchMember(r.coOwnerName, members) : null,
      exists: ownerId ? index.has(targetKey(r.task, ownerId)) : false,
    };
  });
  return { ok: true, rows: preview, skipped };
}

const TargetFields = {
  task: z.string().trim().min(1, "Give the task a name.").max(200, "The task name is too long (200 characters at most)."),
  owner_id: ID,
  co_owner_id: ID.nullable(),
  target: z.number().int("The target must be a whole number.").min(1, "The target must be at least 1.").max(1_000_000, "That target is too large."),
  frequency: z.enum(FREQUENCIES),
};

const CommitInput = z.object({
  project_id: ID,
  /** TT-27: match and add rows in this month only (YYYY-MM). */
  month: z.string().refine(isMonthKey, "Pick a month.").optional(),
  rows: z.array(z.object(TargetFields)).min(1, "There is nothing to import.").max(500, "Import at most 500 rows at a time."),
});

export interface CommitTeamTargetsResult {
  ok: boolean;
  error?: string;
  created?: number;
  updated?: number;
  restored?: number;
  skipped?: number;
}

export async function commitTeamTargetsImport(input: z.infer<typeof CommitInput>): Promise<CommitTeamTargetsResult> {
  const parsed = CommitInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, rows, month } = parsed.data;
  const auth = await authorizeAdmin(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const existing = await loadExistingTargets(project_id);
  if (existing.error) return { ok: false, error: existing.error };
  // TT-27: with a month, only that month's versions are matched, and new rows start that month.
  const mb = month ? monthBounds(month) : null;
  const inMonth = (t: ExistingTarget) => !mb || (!t.removed_at && overlaps(t, { from: mb.start, to: mb.end }));
  const index = indexTargets((existing.targets ?? []).filter(inMonth));
  const memberIds = new Set((await loadMembers()).map((m) => m.id));

  const admin = createAdminClient();
  let created = 0, updated = 0, restored = 0, skipped = 0;

  for (const row of rows) {
    // Ids come from the browser: only real team members may own a target.
    const coOwner = row.co_owner_id && row.co_owner_id !== row.owner_id ? row.co_owner_id : null;
    if (!memberIds.has(row.owner_id) || (coOwner && !memberIds.has(coOwner))) { skipped++; continue; }

    const key = targetKey(row.task, row.owner_id);
    const found = index.get(key);
    if (found) {
      const { error } = await admin.from("team_targets")
        .update({ target: row.target, frequency: row.frequency, co_owner_id: coOwner, removed_at: null, updated_at: new Date().toISOString() })
        .eq("id", found.id).eq("project_id", project_id);
      if (error) { skipped++; continue; }
      if (found.removed_at) { restored++; found.removed_at = null; } else updated++;
    } else {
      const { data, error } = await admin.from("team_targets")
        .insert({ project_id, task: row.task, owner_id: row.owner_id, co_owner_id: coOwner, target: row.target, frequency: row.frequency, created_by: auth.actor.userId, ...(mb ? { effective_from: mb.start } : {}) })
        .select("id").single();
      if (error || !data) { skipped++; continue; }
      index.set(key, { id: (data as { id: string }).id, task: row.task, owner_id: row.owner_id, removed_at: null });
      created++;
    }
  }

  revalidatePath(PAGE);
  return { ok: true, created, updated, restored, skipped };
}

// ---- Add / edit / remove one target ------------------------------------

const SaveInput = z.object({
  project_id: ID,
  id: ID.optional(),
  ...TargetFields,
  // Round 3: a 2nd co-owner, and one-time deliverables with a deadline + detail.
  co_owner_2_id: ID.nullable().optional(),
  one_time: z.boolean().optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-30.").nullable().optional(),
  detail: z.string().trim().max(2000, "The detail note is too long (2000 characters at most).").nullable().optional(),
  /** TT-27: the month being managed (YYYY-MM). Changes apply from this month on; earlier months keep theirs. */
  month: z.string().refine(isMonthKey, "Pick a month.").optional(),
});

export async function saveTeamTarget(input: z.infer<typeof SaveInput>): Promise<Result> {
  const parsed = SaveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, id, task, owner_id, co_owner_id, target, frequency, co_owner_2_id, one_time, due_date, detail, month } = parsed.data;
  const auth = await authorizeAdmin(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };
  if (month) return saveForMonth(auth.actor, parsed.data as SaveForMonth);

  const memberIds = new Set((await loadMembers()).map((m) => m.id));
  const coOwner = co_owner_id && co_owner_id !== owner_id ? co_owner_id : null;
  // A 2nd co-owner must be a real member and different from both the owner and
  // the first co-owner (no duplicates); anything else is dropped to null.
  const coOwner2 = co_owner_2_id && co_owner_2_id !== owner_id && co_owner_2_id !== coOwner ? co_owner_2_id : null;
  if (!memberIds.has(owner_id)) return { ok: false, error: "Pick an owner from the team." };
  if (coOwner && !memberIds.has(coOwner)) return { ok: false, error: "Pick a co-owner from the team, or leave it empty." };
  if (coOwner2 && !memberIds.has(coOwner2)) return { ok: false, error: "Pick a second co-owner from the team, or leave it empty." };

  const existing = await loadExistingTargets(project_id);
  if (existing.error) return { ok: false, error: existing.error };
  const clash = indexTargets(existing.targets ?? []).get(targetKey(task, owner_id));
  const admin = createAdminClient();
  const now = new Date().toISOString();
  // The round-3 columns; stripped and retried if the migration isn't applied yet.
  const extra = { co_owner_2_id: coOwner2, one_time: !!one_time, due_date: due_date || null, detail: detail?.trim() || null };

  if (id) {
    if (clash && clash.id !== id && !clash.removed_at) return { ok: false, error: "That owner already has a target with this task name." };
    const base = { task, owner_id, co_owner_id: coOwner, target, frequency, updated_at: now };
    let r = await admin.from("team_targets").update({ ...base, ...extra }).eq("id", id).eq("project_id", project_id).select("id");
    if (r.error && isMissingColumn(r.error.message)) r = await admin.from("team_targets").update(base).eq("id", id).eq("project_id", project_id).select("id");
    if (r.error) return { ok: false, error: "Could not save that target." };
    if (!r.data?.length) return { ok: false, error: "That target was not found." };
  } else if (clash) {
    if (!clash.removed_at) return { ok: false, error: "That owner already has a target with this task name." };
    // Same task and owner as a removed one: bring it back with its history.
    const base = { co_owner_id: coOwner, target, frequency, removed_at: null, updated_at: now };
    let r = await admin.from("team_targets").update({ ...base, ...extra }).eq("id", clash.id).eq("project_id", project_id);
    if (r.error && isMissingColumn(r.error.message)) r = await admin.from("team_targets").update(base).eq("id", clash.id).eq("project_id", project_id);
    if (r.error) return { ok: false, error: "Could not save that target." };
  } else {
    const base = { project_id, task, owner_id, co_owner_id: coOwner, target, frequency, created_by: auth.actor.userId };
    let r = await admin.from("team_targets").insert({ ...base, ...extra });
    if (r.error && isMissingColumn(r.error.message)) r = await admin.from("team_targets").insert(base);
    if (r.error) return { ok: false, error: "Could not save that target." };
  }

  revalidatePath(PAGE);
  return { ok: true };
}

const RemoveInput = z.object({
  project_id: ID,
  target_id: ID,
  /** TT-27: remove from this month on (YYYY-MM); earlier months keep it. */
  month: z.string().refine(isMonthKey, "Pick a month.").optional(),
});

// Hides the target. Every number reported against it stays in the database, and
// adding the same task for the same owner again brings it back.
export async function removeTeamTarget(input: z.infer<typeof RemoveInput>): Promise<Result> {
  const parsed = RemoveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, target_id, month } = parsed.data;
  const auth = await authorizeAdmin(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const admin = createAdminClient();
  if (month) {
    // In effect before this month: end it the day before, so past months keep it.
    const ms = monthBounds(month).start;
    const { data: row, error: rErr } = await admin.from("team_targets").select("id, effective_from, removed_at")
      .eq("id", target_id).eq("project_id", project_id).maybeSingle();
    if (rErr) return { ok: false, error: isMissingTable(rErr) ? MIGRATION_NOTICE : "Could not remove that target." };
    const r0 = row as { id: string; effective_from: string | null; removed_at: string | null } | null;
    if (!r0 || r0.removed_at) return { ok: false, error: "That target was not found." };
    if (!r0.effective_from || r0.effective_from < ms) {
      const { error: uErr } = await admin.from("team_targets").update({ effective_to: addDays(ms, -1), updated_at: new Date().toISOString() })
        .eq("id", target_id).eq("project_id", project_id);
      if (uErr) return { ok: false, error: "Could not remove that target." };
      revalidatePath(PAGE);
      return { ok: true };
    }
  }
  const { data, error } = await admin.from("team_targets")
    .update({ removed_at: new Date().toISOString() }).eq("id", target_id).eq("project_id", project_id).select("id");
  if (error) return { ok: false, error: isMissingTable(error) ? MIGRATION_NOTICE : "Could not remove that target." };
  if (!data?.length) return { ok: false, error: "That target was not found." };

  revalidatePath(PAGE);
  return { ok: true };
}

// ---- TT-27: managing targets month by month ----------------------------
//
// A target row is one VERSION, in effect from effective_from to effective_to
// (null = open). Changing or removing a target "from month M" never touches the
// months before M: a version that started earlier is ended the day before M and
// a new version starts on M - its logs dated M or later move with it.

type SaveForMonth = z.infer<typeof SaveInput> & { month: string };

interface FullTarget {
  id: string; project_id: string; task: string; owner_id: string | null; co_owner_id: string | null; co_owner_2_id: string | null;
  target: number; frequency: TargetFrequency; log_mode: "link" | "count"; is_volume: boolean;
  one_time: boolean; due_date: string | null; detail: string | null;
  effective_from: string | null; effective_to: string | null; removed_at: string | null;
}
const FULL_COLS = "id, project_id, task, owner_id, co_owner_id, co_owner_2_id, target, frequency, log_mode, is_volume, one_time, due_date, detail, effective_from, effective_to, removed_at";

type Patch = Partial<Pick<FullTarget, "task" | "owner_id" | "co_owner_id" | "co_owner_2_id" | "target" | "frequency" | "one_time" | "due_date" | "detail">>;
const PATCH_KEYS = ["task", "owner_id", "co_owner_id", "co_owner_2_id", "target", "frequency", "one_time", "due_date", "detail"] as const;
const changes = (t: FullTarget, p: Patch) => PATCH_KEYS.some((k) => p[k] !== undefined && (p[k] ?? null) !== (t[k] ?? null));

/**
 * Start a new version of `t` on `from` with `patch` applied; the old one ends
 * the day before. Logs dated `from` or later move to the new version.
 */
async function splitVersion(admin: ReturnType<typeof createAdminClient>, t: FullTarget, from: string, patch: Patch, actorId: string): Promise<string | null> {
  const { id: _id, removed_at: _r, ...copy } = t;
  void _id; void _r;
  const { data: created, error } = await admin.from("team_targets")
    .insert({ ...copy, ...patch, effective_from: from, effective_to: t.effective_to, created_by: actorId })
    .select("id").single();
  if (error || !created) return null;
  const newId = (created as { id: string }).id;
  const { error: eErr } = await admin.from("team_targets")
    .update({ effective_to: addDays(from, -1), updated_at: new Date().toISOString() }).eq("id", t.id);
  if (eErr) { await admin.from("team_targets").delete().eq("id", newId); return null; }
  await admin.from("team_target_logs").update({ target_id: newId }).eq("target_id", t.id).gte("log_date", from);
  return newId;
}

async function saveForMonth(actor: Actor, input: SaveForMonth): Promise<Result> {
  const { project_id, id, task, owner_id, co_owner_id, target, frequency, co_owner_2_id, one_time, due_date, detail, month } = input;
  const ms = monthBounds(month).start;
  const memberIds = new Set((await loadMembers()).map((m) => m.id));
  const coOwner = co_owner_id && co_owner_id !== owner_id ? co_owner_id : null;
  const coOwner2 = co_owner_2_id && co_owner_2_id !== owner_id && co_owner_2_id !== coOwner ? co_owner_2_id : null;
  if (!memberIds.has(owner_id)) return { ok: false, error: "Pick an owner from the team." };
  if (coOwner && !memberIds.has(coOwner)) return { ok: false, error: "Pick a co-owner from the team, or leave it empty." };
  if (coOwner2 && !memberIds.has(coOwner2)) return { ok: false, error: "Pick a second co-owner from the team, or leave it empty." };
  const patch: Patch = {
    task, owner_id, co_owner_id: coOwner, co_owner_2_id: coOwner2, target, frequency,
    one_time: !!one_time, due_date: one_time && due_date ? due_date : null, detail: detail?.trim() || null,
  };

  const admin = createAdminClient();
  const { data: allData, error: aErr } = await admin.from("team_targets").select(FULL_COLS).eq("project_id", project_id).is("removed_at", null);
  if (aErr) return { ok: false, error: isMissingTable(aErr) ? MIGRATION_NOTICE : "Could not read the existing targets. Has the Dec 1 database update been applied?" };
  const all = (allData ?? []) as unknown as FullTarget[];
  const row = id ? all.find((t) => t.id === id) : undefined;
  if (id && !row) return { ok: false, error: "That target was not found." };

  // The range the saved version will cover.
  const split = !!row && (!row.effective_from || row.effective_from < ms);
  const range = !row ? { from: ms, to: null } : split ? { from: ms, to: row.effective_to } : { from: row.effective_from, to: row.effective_to };
  const key = targetKey(task, owner_id);
  const clash = all.find((t) => t.id !== id && t.owner_id && targetKey(t.task, t.owner_id) === key && overlaps(t, range));
  if (clash) return { ok: false, error: `That person already has "${task}" in ${monthLabel(month)}. Edit that one instead.` };

  const now = new Date().toISOString();
  if (!row) {
    const { error } = await admin.from("team_targets").insert({ project_id, ...patch, created_by: actor.userId, effective_from: ms });
    if (error) return { ok: false, error: "Could not save that target." };
  } else if (!changes(row, patch)) {
    return { ok: true };
  } else if (split) {
    if (!(await splitVersion(admin, row, ms, patch, actor.userId))) return { ok: false, error: "Could not save that target." };
  } else {
    const { error } = await admin.from("team_targets").update({ ...patch, updated_at: now }).eq("id", row.id).eq("project_id", project_id);
    if (error) return { ok: false, error: "Could not save that target." };
  }
  revalidatePath(PAGE);
  return { ok: true };
}

const NextMonthInput = z.object({
  project_id: ID,
  /** The month being copied FROM (YYYY-MM); targets are set up for the month after it. */
  month: z.string().refine(isMonthKey, "Pick a month."),
  rows: z.array(z.object({
    source_id: ID,
    keep: z.boolean(),
    task: TargetFields.task,
    target: TargetFields.target,
    frequency: TargetFields.frequency,
    one_time: z.boolean(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.").nullable(),
    detail: z.string().trim().max(2000, "The detail note is too long (2000 characters at most).").nullable(),
  })).max(500, "Too many rows."),
});

export interface NextMonthResult { ok: boolean; error?: string; carried?: number; changed?: number; added?: number; dropped?: number; skipped?: number }

/**
 * TT-27: set up next month from this month's targets. Kept + unchanged targets
 * that already run on simply carry over; kept + edited ones get a new version
 * from the 1st; ones that ended this month are copied; dropped ones end on the
 * last day of this month. A task the person already has next month is skipped.
 */
export async function copyTargetsToNextMonth(input: z.infer<typeof NextMonthInput>): Promise<NextMonthResult> {
  const parsed = NextMonthInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, month, rows } = parsed.data;
  const auth = await authorizeAdmin(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const me = monthBounds(month).end;
  const ns = monthBounds(addMonths(month, 1)).start;
  const admin = createAdminClient();
  const { data: allData, error: aErr } = await admin.from("team_targets").select(FULL_COLS).eq("project_id", project_id).is("removed_at", null);
  if (aErr) return { ok: false, error: isMissingTable(aErr) ? MIGRATION_NOTICE : "Could not read the existing targets." };
  const all = (allData ?? []) as unknown as FullTarget[];
  const byId = new Map(all.map((t) => [t.id, t]));

  let carried = 0, changed = 0, added = 0, dropped = 0, skipped = 0;
  for (const r of rows) {
    const src = byId.get(r.source_id);
    if (!src || !overlaps(src, { from: me, to: me })) { skipped++; continue; }
    const runsOn = !src.effective_to || src.effective_to > me;
    if (!r.keep) {
      if (runsOn) {
        const { error } = await admin.from("team_targets").update({ effective_to: me, updated_at: new Date().toISOString() }).eq("id", src.id);
        if (error) { skipped++; continue; }
      }
      dropped++;
      continue;
    }
    const patch: Patch = {
      task: r.task, target: r.target, frequency: r.frequency, one_time: r.one_time,
      due_date: r.one_time ? r.due_date : null, detail: r.detail?.trim() || null,
    };
    const key = src.owner_id ? targetKey(r.task, src.owner_id) : null;
    const taken = key && all.some((t) => t.id !== src.id && t.owner_id && targetKey(t.task, t.owner_id) === key && overlaps(t, { from: ns, to: null }));
    if (taken) { skipped++; continue; }
    if (runsOn && !changes(src, patch)) { carried++; continue; }
    if (runsOn) {
      if (await splitVersion(admin, src, ns, patch, auth.actor.userId)) changed++; else skipped++;
      continue;
    }
    const { id: _id, removed_at: _r, ...copy } = src;
    void _id; void _r;
    const { error } = await admin.from("team_targets")
      .insert({ ...copy, ...patch, effective_from: ns, effective_to: null, created_by: auth.actor.userId });
    if (error) skipped++; else added++;
  }
  revalidatePath(PAGE);
  return { ok: true, carried, changed, added, dropped, skipped };
}

// ---- Logging an achievement (one by one, or bulk) ----------------------

interface TargetWrite {
  id: string; owner_id: string | null; co_owner_id: string | null; log_mode: "link" | "count"; removed_at: string | null;
  co_owner_2_id?: string | null; effective_from?: string | null; effective_to?: string | null;
}

function canLog(actor: Actor, t: TargetWrite): boolean {
  return actor.isAdmin || actor.userId === t.owner_id || actor.userId === t.co_owner_id || actor.userId === t.co_owner_2_id;
}

// The targets a person may log against: their own (and co-owned); admins, all.
async function loadLoggableTargets(projectId: string, actor: Actor): Promise<{ id: string; task: string; owner_id: string | null; co_owner_id: string | null; log_mode: "link" | "count"; ownerName: string | null }[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("team_targets").select("id, task, owner_id, co_owner_id, log_mode")
    .eq("project_id", projectId).is("removed_at", null).order("task");
  const rows = (data ?? []) as { id: string; task: string; owner_id: string | null; co_owner_id: string | null; log_mode: "link" | "count" }[];
  const mine = actor.isAdmin ? rows : rows.filter((r) => r.owner_id === actor.userId || r.co_owner_id === actor.userId);
  const ids = [...new Set(mine.map((r) => r.owner_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: profs } = await supabase.from("profiles").select("id, name").in("id", ids);
    for (const p of (profs ?? []) as { id: string; name: string }[]) names.set(p.id, p.name);
  }
  return mine.map((r) => ({ ...r, ownerName: r.owner_id ? names.get(r.owner_id) ?? null : null }));
}

const AddLogInput = z.object({
  project_id: ID,
  target_id: ID,
  log_date: z.string(),
  link: z.string().trim().max(2000, "That link is too long.").optional(),
  quantity: z.number().int("Enter a whole number.").min(1, "Enter at least 1.").max(1_000_000, "That number is too large.").optional(),
  note: z.string().trim().max(1000, "The note is too long (1000 characters at most).").optional(),
});

export interface AddLogResult { ok: boolean; error?: string; logId?: string; checkable?: boolean; duplicate?: boolean }

export async function addTeamTargetLog(input: z.infer<typeof AddLogInput>): Promise<AddLogResult> {
  const parsed = AddLogInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, target_id, log_date, link, quantity, note } = parsed.data;
  const auth = await authorize(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };
  const { actor } = auth;

  const supabase = await createClient();
  const tSel = (cols: string) => supabase.from("team_targets").select(cols).eq("id", target_id).eq("project_id", project_id).maybeSingle();
  let tRes = await tSel("id, owner_id, co_owner_id, co_owner_2_id, log_mode, removed_at, effective_from, effective_to");
  if (tRes.error && isMissingColumn(tRes.error.message)) tRes = await tSel("id, owner_id, co_owner_id, log_mode, removed_at");
  const { data: tRow, error: tErr } = tRes;
  if (tErr) return { ok: false, error: isMissingTable(tErr) ? MIGRATION_NOTICE : "Could not read that target." };
  const t = tRow as unknown as TargetWrite | null;
  if (!t || t.removed_at) return { ok: false, error: "That target was not found." };
  if (!canLog(actor, t)) return { ok: false, error: "Only the owner, co-owner or an admin can log this." };

  const date = normalizeLogDate(log_date);
  if (!date) return { ok: false, error: "That date is not valid." };
  if (date > todayIst()) return { ok: false, error: "You can't log a date in the future." };
  // TT-9: a target version only takes work dated while it's in effect.
  if ((t.effective_from && date < t.effective_from) || (t.effective_to && date > t.effective_to)) {
    return { ok: false, error: `This target runs ${t.effective_from ? `from ${t.effective_from} ` : ""}${t.effective_to ? `until ${t.effective_to}` : "onwards"} - pick a date in that range, or log it on this month's version.` };
  }

  let storedLink: string | null = null;
  let key: string | null = null;
  let qty = 1;
  let kind: "count" | null = null;

  if (t.log_mode === "count") {
    if (quantity == null) return { ok: false, error: "Enter how many you did." };
    qty = quantity;
    kind = "count"; // a number can't be AI-checked; the owner verifies it
    if (link) {
      storedLink = toExternalUrl(link) ?? null;
      if (!storedLink) return { ok: false, error: "That proof link doesn't look like a web address." };
      key = linkKey(link);
    }
  } else if (link) {
    storedLink = toExternalUrl(link) ?? null;
    if (!storedLink) return { ok: false, error: "That link doesn't look like a web address." };
    key = linkKey(link);
  } else {
    // TT-30: Lawrance's and Soumya's tasks can be logged without a link.
    const ids = [t.owner_id, actor.userId].filter((x): x is string => !!x);
    const { data: profs } = await supabase.from("profiles").select("id, name").in("id", ids);
    const nameOf = (id: string | null) => ((profs ?? []) as { id: string; name: string }[]).find((p) => p.id === id)?.name ?? null;
    const optional = isLinkOptionalTask({
      ownerName: nameOf(t.owner_id), loggerName: nameOf(actor.userId),
      loggerIsCoOwner: actor.userId === t.co_owner_id || actor.userId === t.co_owner_2_id,
    });
    if (!optional) return { ok: false, error: "Paste the link to what you did." };
  }

  const admin = createAdminClient();
  if (key) {
    const { data: dup } = await admin.from("team_target_logs").select("id").eq("target_id", target_id).eq("link_key", key).maybeSingle();
    if (dup) return { ok: false, error: "That link is already logged for this target.", duplicate: true };
  }

  // TT-8: a logged task counts straight away - no "awaiting" step. (Re-check
  // stays available on the log for anyone who wants an AI look at a link.)
  const nowIso = new Date().toISOString();
  const { data: created, error } = await admin.from("team_target_logs").insert({
    target_id, project_id, log_date: date, link: storedLink, link_key: key, quantity: qty,
    note: note || null, verification_status: "owner_verified", verification_kind: kind,
    verification_reason: LOGGED_REASON, verified_by: actor.userId, verified_at: nowIso, reported_by: actor.userId,
  }).select("id").single();
  if (error || !created) return { ok: false, error: "Could not save that." };

  revalidatePath(PAGE);
  return { ok: true, logId: (created as { id: string }).id, checkable: false };
}

// Bulk: parse + match to targets (step 1), then commit the reviewed rows (step 2).

const LogPreviewInput = z.object({
  project_id: ID,
  pasted_text: z.string().min(1, "Paste your rows first.").max(200_000, "That paste is too large."),
});

export interface PreviewLogRow { tempId: string; taskText: string; date: string; link: string; note: string; targetId: string | null }
export interface LogTargetOption { value: string; label: string }
export interface PreviewLogsResult { ok: boolean; error?: string; rows?: PreviewLogRow[]; options?: LogTargetOption[]; skipped?: SkippedLine[] }

export async function previewTeamLogsImport(input: z.infer<typeof LogPreviewInput>): Promise<PreviewLogsResult> {
  const parsed = LogPreviewInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, pasted_text } = parsed.data;
  const auth = await authorize(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const { rows, skipped } = parseLogPaste(pasted_text);
  if (!rows.length) return { ok: false, skipped, error: "No usable rows found. Each row needs a Task, a Date and a Link." };

  const targets = await loadLoggableTargets(project_id, auth.actor);
  const options: LogTargetOption[] = targets.map((t) => ({ value: t.id, label: t.ownerName ? `${t.task} - ${t.ownerName}` : t.task }));
  const byName = new Map<string, string[]>();
  for (const t of targets) { const k = t.task.trim().toLowerCase(); byName.set(k, [...(byName.get(k) ?? []), t.id]); }

  const preview = rows.map((r, i): PreviewLogRow => {
    const hits = byName.get(r.taskText.trim().toLowerCase()) ?? [];
    return { tempId: `log-${i}`, taskText: r.taskText, date: r.date, link: r.link, note: r.note, targetId: hits.length === 1 ? hits[0] : null };
  });
  return { ok: true, rows: preview, options, skipped };
}

const LogCommitInput = z.object({
  project_id: ID,
  rows: z.array(z.object({
    target_id: ID,
    log_date: z.string(),
    link: z.string().trim().min(1).max(2000),
    note: z.string().trim().max(1000).optional(),
  })).min(1, "There is nothing to import.").max(500, "Import at most 500 rows at a time."),
});

export interface CommitLogsResult { ok: boolean; error?: string; created?: number; skipped?: number; logIds?: string[] }

export async function commitTeamLogsImport(input: z.infer<typeof LogCommitInput>): Promise<CommitLogsResult> {
  const parsed = LogCommitInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, rows } = parsed.data;
  const auth = await authorize(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const loggable = await loadLoggableTargets(project_id, auth.actor);
  const byId = new Map(loggable.map((t) => [t.id, t]));
  const admin = createAdminClient();
  let created = 0, skipped = 0;
  const logIds: string[] = [];
  const seenKeys = new Set<string>();

  for (const row of rows) {
    const t = byId.get(row.target_id);
    if (!t) { skipped++; continue; }                   // not a target this person may log against
    const date = normalizeLogDate(row.log_date);
    const storedLink = toExternalUrl(row.link);
    const key = linkKey(row.link);
    if (!date || date > todayIst() || !storedLink || !key) { skipped++; continue; }
    if (seenKeys.has(`${row.target_id}|${key}`)) { skipped++; continue; }  // duplicate within this paste
    seenKeys.add(`${row.target_id}|${key}`);

    const { data: dup } = await admin.from("team_target_logs").select("id").eq("target_id", row.target_id).eq("link_key", key).maybeSingle();
    if (dup) { skipped++; continue; }

    const kind = t.log_mode === "count" ? "count" : null;
    const { data: ins, error } = await admin.from("team_target_logs").insert({
      target_id: row.target_id, project_id, log_date: date, link: storedLink, link_key: key, quantity: 1,
      note: row.note || null, verification_status: "owner_verified", verification_kind: kind,
      verification_reason: LOGGED_REASON, verified_by: auth.actor.userId, verified_at: new Date().toISOString(),
      reported_by: auth.actor.userId,
    }).select("id").single();
    if (error || !ins) { skipped++; continue; }
    created++;  // counts straight away (TT-8) - nothing to auto-check
  }

  revalidatePath(PAGE);
  return { ok: true, created, skipped, logIds };
}

// ---- AI verification + owner manual verify -----------------------------

const LogIdInput = z.object({ project_id: ID, log_id: ID });

interface LogWithTarget {
  id: string; link: string | null; link_key: string | null; verification_status: string; reported_by: string | null;
  target: { owner_id: string | null; co_owner_id: string | null; log_mode: "link" | "count"; task: string } | null;
}

async function loadLog(projectId: string, logId: string): Promise<{ log?: LogWithTarget; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_target_logs")
    .select("id, link, link_key, verification_status, reported_by, target:team_targets(owner_id, co_owner_id, log_mode, task)")
    .eq("id", logId).eq("project_id", projectId).maybeSingle();
  if (error) return { error: isMissingTable(error) ? MIGRATION_NOTICE : "Could not read that log." };
  if (!data) return { error: "That log was not found." };
  return { log: data as unknown as LogWithTarget };
}

export interface VerifyLogResult { ok: boolean; error?: string; status?: string; reason?: string }

// Open the link and decide: our own site -> is the page live; a third-party site
// -> fetch it and let the platform LLM judge whether it is real and on-topic. A
// blocked/login-walled page is "unreachable" (couldn't check), never "not found".
export async function verifyTeamTargetLog(input: z.infer<typeof LogIdInput>): Promise<VerifyLogResult> {
  const parsed = LogIdInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, log_id } = parsed.data;
  const auth = await authorize(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const { log, error } = await loadLog(project_id, log_id);
  if (error) return { ok: false, error };
  const l = log!;
  if (!l.target) return { ok: false, error: "That target was not found." };
  if (!canLog(auth.actor, { id: "", owner_id: l.target.owner_id, co_owner_id: l.target.co_owner_id, log_mode: l.target.log_mode, removed_at: null }))
    return { ok: false, error: "Only the owner, co-owner or an admin can check this." };
  if (l.target.log_mode === "count" || !l.link) return { ok: false, error: "This one has no link to check. The owner verifies it by hand." };

  const task = l.target.task;
  const linkHost = hostFromUrl(l.link);
  let ownDomain = "";
  {
    const supabase = await createClient();
    const { data: proj } = await supabase.from("projects").select("domain").eq("id", project_id).maybeSingle();
    ownDomain = hostFromUrl((proj as { domain?: string } | null)?.domain ?? "");
  }
  const isOwn = !!ownDomain && (linkHost === ownDomain || linkHost.endsWith(`.${ownDomain}`));

  let status: VerifyLogResult["status"];
  let reason: string;
  let kind: "own_site" | "third_party";
  try {
    const { fetchPage } = await import("@/lib/seo-skills/fetch");
    const page = await fetchPage(l.link, 12000);
    if (isOwn) {
      kind = "own_site";
      if (page.statusCode >= 400) { status = "not_found"; reason = `The page returned HTTP ${page.statusCode}.`; }
      else { status = "ai_verified"; reason = "The page is live on our site."; }
    } else {
      kind = "third_party";
      if (page.statusCode >= 400) { status = "not_found"; reason = `The page returned HTTP ${page.statusCode}.`; }
      else {
        const body = page.$("body").text().replace(/\s+/g, " ").trim().slice(0, 6000);
        if (body.length < 200) {
          status = "unreachable";
          reason = "The page loaded but returned almost no readable text (likely a login wall or needs JavaScript). Check it by hand.";
        } else {
          const { callPlatformLLM } = await import("@/lib/ai/platform-llm");
          const result = await callPlatformLLM({
            model: "sonnet", jsonMode: true, maxTokens: 300,
            prompt: `Someone logged this live page as proof of the task "${task}". Below is the visible text scraped from it. Decide whether the page is a real published page that substantively relates to that task (not a 404, a parked page, or an unrelated page).\n\nReply with ONLY this JSON: {"real": boolean, "note": "one short sentence"}\n\nPage text:\n"""\n${body}\n"""`,
          });
          const parsedLlm = JSON.parse(result.text) as { real?: boolean; note?: string };
          status = parsedLlm.real ? "ai_verified" : "mismatch";
          reason = parsedLlm.note?.trim() || (parsedLlm.real ? "Confirmed by AI." : "The page does not appear to match this task.");
        }
      }
    }
  } catch (e) {
    kind = isOwn ? "own_site" : "third_party";
    status = "unreachable";
    reason = `Could not fetch the link (${e instanceof Error ? e.message : "unknown error"}). Check it by hand.`;
  }

  const admin = createAdminClient();
  await admin.from("team_target_logs")
    .update({ verification_status: status, verification_reason: reason, verification_kind: kind, checked_at: new Date().toISOString() })
    .eq("id", log_id).eq("project_id", project_id);

  revalidatePath(PAGE);
  return { ok: true, status, reason };
}

// The owner (super_admin) hand-verifies what the AI couldn't (count logs, or a
// link the AI couldn't reach) - never a log they reported themselves.
export async function ownerVerifyTeamTargetLog(input: z.infer<typeof LogIdInput>): Promise<Result> {
  const parsed = LogIdInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, log_id } = parsed.data;
  const auth = await authorizeOwner(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const { log, error } = await loadLog(project_id, log_id);
  if (error) return { ok: false, error };
  const l = log!;
  if (l.reported_by === auth.actor.userId) return { ok: false, error: "You can't verify something you logged yourself." };
  if (l.verification_status === "ai_verified" || l.verification_status === "owner_verified") return { ok: false, error: "This is already verified." };

  const admin = createAdminClient();
  await admin.from("team_target_logs")
    .update({ verification_status: "owner_verified", verified_by: auth.actor.userId, verified_at: new Date().toISOString() })
    .eq("id", log_id).eq("project_id", project_id);

  revalidatePath(PAGE);
  return { ok: true };
}

// Remove a miskeyed log (the person who logged it, or an admin).
export async function deleteTeamTargetLog(input: z.infer<typeof LogIdInput>): Promise<Result> {
  const parsed = LogIdInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const { project_id, log_id } = parsed.data;
  const auth = await authorize(project_id);
  if ("error" in auth) return { ok: false, error: auth.error };

  const { log, error } = await loadLog(project_id, log_id);
  if (error) return { ok: false, error };
  if (log!.reported_by !== auth.actor.userId && !auth.actor.isAdmin) return { ok: false, error: "Only the person who logged it, or an admin, can remove it." };

  const admin = createAdminClient();
  await admin.from("team_target_logs").delete().eq("id", log_id).eq("project_id", project_id);
  revalidatePath(PAGE);
  return { ok: true };
}
