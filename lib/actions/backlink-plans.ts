"use server";

// BP-1 / BP-4 / BP-5: create, edit and delete Backlinks Plans, their keywords
// and owner splits. Admins only (RLS enforces the same). What's been built is
// never written here - it's counted from earned_backlinks on read.

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isMissingTable } from "@/lib/team-targets/db";

type Result = { ok: boolean; error?: string; id?: string };
const PAGE = "/dashboard/link-building/plans";
const MIGRATION = "This needs the 20261229000002 migration applied in Supabase first.";
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.");
const COUNT = z.number().int().min(0).max(9999);

async function adminClient(): Promise<{ supabase: Awaited<ReturnType<typeof createClient>>; userId: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated." };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = (profile as { role?: string } | null)?.role;
  if (role !== "admin" && role !== "super_admin") return { error: "Only admins can change backlink plans." };
  return { supabase, userId: user.id };
}

const fail = (e: { message: string; code?: string } | null, fallback: string): Result =>
  ({ ok: false, error: e && isMissingTable(e) ? MIGRATION : fallback });

const PlanInput = z.object({
  project_id: z.string().uuid(),
  plan_id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "Give the plan a name.").max(200),
  target_url: z.string().trim().min(1, "Add the target URL.").max(2000),
  start_date: DATE,
  end_date: DATE,
});

export async function saveBacklinkPlan(input: z.infer<typeof PlanInput>): Promise<Result> {
  const parsed = PlanInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Those details aren't valid." };
  const { project_id, plan_id, name, target_url, start_date, end_date } = parsed.data;
  if (end_date < start_date) return { ok: false, error: "The end date is before the start date." };
  const a = await adminClient();
  if ("error" in a) return { ok: false, error: a.error };
  const row = { name, target_url, start_date, end_date, updated_at: new Date().toISOString() };
  const res = plan_id
    ? await a.supabase.from("backlink_plans").update(row).eq("id", plan_id).eq("project_id", project_id).select("id").single()
    : await a.supabase.from("backlink_plans").insert({ ...row, project_id, created_by: a.userId }).select("id").single();
  if (res.error || !res.data) return fail(res.error, "Could not save the plan.");
  revalidatePath(PAGE);
  revalidatePath(`${PAGE}/${(res.data as { id: string }).id}`);
  return { ok: true, id: (res.data as { id: string }).id };
}

const IdInput = z.object({ project_id: z.string().uuid(), plan_id: z.string().uuid() });

export async function deleteBacklinkPlan(input: z.infer<typeof IdInput>): Promise<Result> {
  const parsed = IdInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That plan wasn't found." };
  const a = await adminClient();
  if ("error" in a) return { ok: false, error: a.error };
  const { error } = await a.supabase.from("backlink_plans").delete().eq("id", parsed.data.plan_id).eq("project_id", parsed.data.project_id);
  if (error) return fail(error, "Could not delete the plan.");
  revalidatePath(PAGE);
  return { ok: true };
}

const KeywordInput = z.object({
  plan_id: z.string().uuid(),
  keyword_id: z.string().uuid().optional(),
  keyword: z.string().trim().min(1, "Enter the keyword (link text).").max(300),
  us_volume: z.number().int().min(0).nullable(),
  guest_target: COUNT,
  existing_target: COUNT,
});

export async function saveBacklinkPlanKeyword(input: z.infer<typeof KeywordInput>): Promise<Result> {
  const parsed = KeywordInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Those details aren't valid." };
  const { plan_id, keyword_id, keyword, us_volume, guest_target, existing_target } = parsed.data;
  const a = await adminClient();
  if ("error" in a) return { ok: false, error: a.error };
  const clean = keyword.replace(/\s+/g, " ");
  let res;
  if (keyword_id) {
    res = await a.supabase.from("backlink_plan_keywords").update({ keyword: clean, us_volume, guest_target, existing_target }).eq("id", keyword_id).eq("plan_id", plan_id).select("id").single();
  } else {
    const { data: last } = await a.supabase.from("backlink_plan_keywords").select("sort").eq("plan_id", plan_id).order("sort", { ascending: false }).limit(1).maybeSingle();
    res = await a.supabase.from("backlink_plan_keywords").insert({ plan_id, keyword: clean, us_volume, guest_target, existing_target, sort: ((last as { sort?: number } | null)?.sort ?? 0) + 1 }).select("id").single();
  }
  if (res.error) return res.error.code === "23505" ? { ok: false, error: "That keyword is already in this plan." } : fail(res.error, "Could not save the keyword.");
  revalidatePath(`${PAGE}/${plan_id}`);
  revalidatePath(PAGE);
  return { ok: true, id: (res.data as { id: string }).id };
}

const DeleteKeywordInput = z.object({ plan_id: z.string().uuid(), keyword_id: z.string().uuid() });

export async function deleteBacklinkPlanKeyword(input: z.infer<typeof DeleteKeywordInput>): Promise<Result> {
  const parsed = DeleteKeywordInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That keyword wasn't found." };
  const a = await adminClient();
  if ("error" in a) return { ok: false, error: a.error };
  const { error } = await a.supabase.from("backlink_plan_keywords").delete().eq("id", parsed.data.keyword_id).eq("plan_id", parsed.data.plan_id);
  if (error) return fail(error, "Could not remove the keyword.");
  revalidatePath(`${PAGE}/${parsed.data.plan_id}`);
  revalidatePath(PAGE);
  return { ok: true };
}

const SplitInput = z.object({
  plan_id: z.string().uuid(),
  keyword_id: z.string().uuid(),
  shares: z.array(z.object({ profile_id: z.string().uuid(), guest_target: COUNT, existing_target: COUNT })).max(20),
});

/** Replace a keyword's owner split (people with 0 and 0 are removed). */
export async function saveBacklinkPlanSplit(input: z.infer<typeof SplitInput>): Promise<Result> {
  const parsed = SplitInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Those numbers aren't valid." };
  const { plan_id, keyword_id, shares } = parsed.data;
  const a = await adminClient();
  if ("error" in a) return { ok: false, error: a.error };
  const del = await a.supabase.from("backlink_plan_allocations").delete().eq("keyword_id", keyword_id);
  if (del.error) return fail(del.error, "Could not save the split.");
  const keep = shares.filter((s) => s.guest_target > 0 || s.existing_target > 0);
  const unique = [...new Map(keep.map((s) => [s.profile_id, s])).values()];
  if (unique.length) {
    const ins = await a.supabase.from("backlink_plan_allocations").insert(unique.map((s) => ({ keyword_id, ...s })));
    if (ins.error) return fail(ins.error, "Could not save the split.");
  }
  revalidatePath(`${PAGE}/${plan_id}`);
  return { ok: true };
}
