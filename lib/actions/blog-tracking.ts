"use server";

// BC-14: save one of the team's decisions for a live blog in Blog Clusters ->
// Rankings (Updated / Not, Action, Reason, Merge / redirect to, Priority).
// Saved per blog URL, so the value is the same whatever dates are shown.

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isMissingTable } from "@/lib/team-targets/db";
import { blogUrlKey } from "@/lib/data/blog-rankings";

const FIELD_COLUMN = {
  updatedStatus: "updated_status",
  action: "action",
  reason: "reason",
  mergeTo: "merge_to",
  priority: "priority",
} as const;

const Input = z.object({
  project_id: z.string().uuid(),
  url: z.string().trim().min(1).max(2000),
  field: z.enum(["updatedStatus", "action", "reason", "mergeTo", "priority"]),
  value: z.string().max(2000).nullable(),
});

export async function saveBlogTracking(input: z.infer<typeof Input>): Promise<{ ok: boolean; error?: string }> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That value isn't valid." };
  const { project_id, url, field, value } = parsed.data;
  const clean = value?.trim() ? value.trim() : null;
  if (field === "updatedStatus" && clean && !["updated", "not_updated"].includes(clean)) return { ok: false, error: "Pick Updated or Not updated." };
  if (field === "priority" && clean && !["P1", "P2", "P3"].includes(clean)) return { ok: false, error: "Pick P1, P2 or P3." };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };
  const { data: access } = await supabase.rpc("has_project_access", { p_project_id: project_id });
  if (access !== true) return { ok: false, error: "You do not have access to this project." };

  const { error } = await supabase.from("blog_tracking").upsert(
    { project_id, url_key: blogUrlKey(url), url, [FIELD_COLUMN[field]]: clean, updated_by: user.id, updated_at: new Date().toISOString() },
    { onConflict: "project_id,url_key" },
  );
  if (error) {
    return { ok: false, error: isMissingTable(error) ? "This needs the 20261229000001 migration applied in Supabase first." : "Could not save that." };
  }
  revalidatePath("/dashboard/blog-clusters/rankings");
  return { ok: true };
}
