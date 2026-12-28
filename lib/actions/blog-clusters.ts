"use server";

// Blog Clusters (Ticket 2): paste-import from a content-planning spreadsheet
// (Google Sheets / Excel) straight into the existing topic_clusters /
// topic_cluster_items tables - reusing the same tables the AI "Plan topic
// cluster" flow writes to (see app/api/topic-cluster/generate/route.ts),
// tagged source='import' instead of 'ai_generated'.
//
// Paste format: the FIRST row is a header row (tab-separated column names),
// every row after is one planned blog post. Column order doesn't matter -
// headers are matched by name (case-insensitive). "Supporting Keyword N" /
// "Volume N" pairs (N = 1..15) are collected into supporting_keywords.
// Semicolon-separated cells (H2 Candidates, FAQ Candidates, Interlinks
// To/From) are split into arrays. This is a straightforward tab+newline
// split, not full RFC4180 CSV parsing - a cell containing a literal newline
// would misalign rows, an accepted limitation for a paste tool (the sample
// data this was built against never has one).

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isMissingColumn } from "@/lib/ai-citation/run-state";
import { parseGscQueries } from "@/lib/blog-clusters/export-rows";
import { lastSegment, normalizeKeyword } from "@/lib/blog-clusters/query-match";
import { usagesFromLegacy } from "@/lib/blog-clusters/query-insights";
import type { PostGscQuery } from "@/lib/types/cluster-gsc";
import { matchColumn } from "@/lib/blog-clusters/columns";

const ImportInput = z.object({
  project_id: z.string().uuid(),
  cluster_name: z.string().trim().min(1).max(160),
  pasted_text: z.string().min(1),
  // Whether this is a Blog cluster or a Guide cluster (guides have a separate
  // URL section). Optional so an old caller still works; defaults to blog.
  kind: z.enum(["blog", "guide"]).optional(),
});

export interface ImportClusterResult {
  ok: boolean;
  error?: string;
  clusterId?: string;
  itemsCreated?: number;
  itemsSkipped?: number;
}

// Canonical header -> normalized key. Matched case-insensitively, trimmed.
const HEADER_MAP: Record<string, string> = {
  "content title": "title",
  "category": "category",
  "blog category": "blog_category", // read for cross-check only, not stored (cluster comes from the caller's own cluster_name)
  "funnel stage": "funnel_stage",
  "content type": "content_type",
  "primary keyword": "primary_keyword",
  "vol/mo": "vol_mo",
  "serp verdict": "serp_verdict",
  "h2 candidates": "h2_candidates",
  "faq candidates": "faq_candidates",
  "interlinks to (slugs)": "interlinks_to",
  "interlinks from (slugs)": "interlinks_from",
  "meta description": "meta_description",
  "url slug": "url_slug",
  "primary cta": "primary_cta",
  // GSC queries + anchors (the cluster export writes these; bulk paste reads them back).
  "gsc queries": "gsc_queries",
  "link to hub anchor": "to_hub_anchor",
  "hub link anchor": "from_hub_anchor",
  "anchor variants": "anchor_variants",
};

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, " ");
}

function splitSemicolon(v: string | undefined): string[] {
  if (!v) return [];
  return v.split(";").map((s) => s.trim()).filter(Boolean);
}

function parseVolume(v: string | undefined): number | null {
  if (!v) return null;
  const n = parseInt(v.replace(/[,\s]/g, ""), 10);
  return Number.isFinite(n) ? n : null;
}

interface ParsedRow {
  title: string;
  category: string | null;
  funnel_stage: string | null;
  content_type: string | null;
  target_keyword: string | null;
  vol_mo: number | null;
  serp_verdict: string | null;
  supporting_keywords: Array<{ keyword: string; volume: number | null }>;
  outline: string[]; // H2 candidates
  faq_candidates: string[];
  interlinks_to: string[];
  interlinks_from: string[];
  meta_description: string | null;
  url_slug: string | null;
  primary_cta: string | null;
  // Raw cells for the GSC/anchor columns (bulk paste only; the importer ignores them).
  gsc_queries_raw: string | null;
  to_hub_anchor: string | null;
  from_hub_anchor: string | null;
  anchor_variants: string[];
  /** Canonical keys that have a non-empty cell in this row (so bulk paste never blanks a field). */
  filled: Set<string>;
}

function parsePastedRows(pastedText: string): { rows: ParsedRow[]; skipped: number } {
  const lines = pastedText.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { rows: [], skipped: 0 };

  // BC-5/BC-7: each header is recognised by its canonical name or a common
  // alternative ("Vol/mo (US)", "Search volume", "Keyword"...); the paste
  // dialogs rewrite the header row to the person's own column mapping.
  const headerCells = lines[0].split("\t").map((h) => matchColumn(h) ?? normalizeHeader(h));
  // Map column index -> canonical key (or a "Supporting Keyword N" / "Volume N" slot).
  const colKey: Array<{ key: string; n?: number } | null> = headerCells.map((h) => {
    if (HEADER_MAP[h]) return { key: HEADER_MAP[h] };
    const skMatch = h.match(/^supporting keyword (\d+)$/);
    if (skMatch) return { key: "supporting_keyword", n: parseInt(skMatch[1], 10) };
    const volMatch = h.match(/^volume (\d+)$/);
    if (volMatch) return { key: "volume", n: parseInt(volMatch[1], 10) };
    return null; // unrecognized column - ignored, not an error (tolerates extra columns)
  });

  const rows: ParsedRow[] = [];
  let skipped = 0;
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split("\t");
    const get = (key: string): string | undefined => {
      const idx = colKey.findIndex((c) => c?.key === key);
      return idx >= 0 ? cells[idx]?.trim() : undefined;
    };
    const title = get("title");
    if (!title) { skipped++; continue; }

    const skByN = new Map<number, string>();
    const volByN = new Map<number, string>();
    colKey.forEach((c, idx) => {
      if (c?.key === "supporting_keyword" && c.n != null) { const v = cells[idx]?.trim(); if (v) skByN.set(c.n, v); }
      if (c?.key === "volume" && c.n != null) { const v = cells[idx]?.trim(); if (v) volByN.set(c.n, v); }
    });
    const supporting_keywords = [...skByN.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([n, keyword]) => ({ keyword, volume: parseVolume(volByN.get(n)) }));

    const filled = new Set<string>();
    colKey.forEach((c, idx) => { if (c && cells[idx]?.trim()) filled.add(c.key); });

    rows.push({
      title,
      category: get("category") || null,
      funnel_stage: get("funnel_stage") || null,
      content_type: get("content_type") || null,
      target_keyword: get("primary_keyword") || null,
      vol_mo: parseVolume(get("vol_mo")),
      serp_verdict: get("serp_verdict") || null,
      supporting_keywords,
      outline: splitSemicolon(get("h2_candidates")),
      faq_candidates: splitSemicolon(get("faq_candidates")),
      interlinks_to: splitSemicolon(get("interlinks_to")),
      interlinks_from: splitSemicolon(get("interlinks_from")),
      meta_description: get("meta_description") || null,
      url_slug: get("url_slug") || null,
      primary_cta: get("primary_cta") || null,
      gsc_queries_raw: get("gsc_queries") || null,
      to_hub_anchor: get("to_hub_anchor") || null,
      from_hub_anchor: get("from_hub_anchor") || null,
      anchor_variants: splitSemicolon(get("anchor_variants")),
      filled,
    });
  }
  return { rows, skipped };
}

export async function importClusterPaste(input: z.infer<typeof ImportInput>): Promise<ImportClusterResult> {
  const { project_id, cluster_name, pasted_text, kind } = ImportInput.parse(input);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { rows, skipped } = parsePastedRows(pasted_text);
  if (!rows.length) {
    return { ok: false, error: "No rows found. Make sure the first line is the header row (copied from the sheet) and the pasted block has at least one data row." };
  }

  // Find-or-create the named cluster. seed_keyword/pillar_title are NOT NULL
  // on topic_clusters (built for the single-pillar AI flow) - for an import,
  // use whichever row is explicitly the pillar page (content_type mentions
  // "pillar"), else the first row, else the cluster name itself.
  const { data: existing } = await supabase
    .from("topic_clusters")
    .select("id")
    .eq("project_id", project_id)
    .eq("cluster_name", cluster_name)
    .maybeSingle();

  let clusterId = (existing as { id: string } | null)?.id ?? null;

  if (!clusterId) {
    const pillarRow = rows.find((r) => r.content_type?.toLowerCase().includes("pillar")) ?? rows[0];
    const { data: created, error: createErr } = await supabase
      .from("topic_clusters")
      .insert({
        project_id,
        cluster_name,
        seed_keyword: pillarRow.target_keyword || cluster_name,
        pillar_title: pillarRow.title || cluster_name,
        pillar_slug: pillarRow.url_slug || null,
        pillar_primary_keyword: pillarRow.target_keyword || null,
        source: "import",
        generated_by: user.id,
      })
      .select("id")
      .single();
    if (createErr || !created) return { ok: false, error: createErr?.message ?? "Could not create the cluster." };
    clusterId = (created as { id: string }).id;
    // Set Blog/Guide separately so a not-yet-applied `kind` column can't break
    // the import (the cluster just defaults to blog until the migration lands).
    if (kind && kind !== "blog") await supabase.from("topic_clusters").update({ kind }).eq("id", clusterId).eq("project_id", project_id);
  }

  const itemRows = rows.map((r, i) => ({
    cluster_id: clusterId,
    project_id,
    position: i + 1,
    title: r.title,
    target_keyword: r.target_keyword,
    outline: r.outline,
    category: r.category,
    funnel_stage: r.funnel_stage,
    content_type: r.content_type,
    vol_mo: r.vol_mo,
    serp_verdict: r.serp_verdict,
    supporting_keywords: r.supporting_keywords,
    faq_candidates: r.faq_candidates,
    interlinks_to: r.interlinks_to,
    interlinks_from: r.interlinks_from,
    meta_description: r.meta_description,
    url_slug: r.url_slug,
    primary_cta: r.primary_cta,
  }));

  const { error: insertErr } = await supabase.from("topic_cluster_items").insert(itemRows);
  if (insertErr) return { ok: false, error: insertErr.message, clusterId };

  revalidatePath("/dashboard/blog-clusters");
  revalidatePath(`/dashboard/blog-clusters/${clusterId}`);
  return { ok: true, clusterId, itemsCreated: itemRows.length, itemsSkipped: skipped };
}

// ---- Ticket 5: assign a team member, promoting the row to a real task -----

const AssignInput = z.object({
  item_id: z.string().uuid(),
  team_member_id: z.string().uuid().nullable(),
});

export interface AssignClusterItemResult {
  ok: boolean;
  error?: string;
  taskId?: string;
}

/**
 * Assigns a team member to a cluster item. If the item has no task yet, this
 * CREATES one (same shape the existing "Plan topic cluster" create-tasks
 * route uses, extended with the richer imported fields packed into `brief`)
 * and links it back via topic_cluster_items.task_id - so assigning is what
 * turns a planned row into a real Sprint task, in one action. If a task
 * already exists, this just reassigns it.
 */
export async function assignClusterItem(input: z.infer<typeof AssignInput>): Promise<AssignClusterItemResult> {
  const { item_id, team_member_id } = AssignInput.parse(input);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { data: itemData, error: itemErr } = await supabase
    .from("topic_cluster_items")
    .select(`
      id, cluster_id, project_id, title, target_keyword, outline, faq_candidates,
      supporting_keywords, serp_verdict, meta_description, url_slug, primary_cta,
      interlinks_to, interlinks_from, task_id,
      topic_clusters ( cluster_name )
    `)
    .eq("id", item_id)
    .maybeSingle();
  if (itemErr || !itemData) return { ok: false, error: itemErr?.message ?? "Item not found." };

  type ItemRow = {
    id: string; cluster_id: string; project_id: string; title: string; target_keyword: string | null;
    outline: string[] | null; faq_candidates: string[] | null;
    supporting_keywords: Array<{ keyword: string; volume: number | null }> | null;
    serp_verdict: string | null; meta_description: string | null; url_slug: string | null; primary_cta: string | null;
    interlinks_to: string[] | null; interlinks_from: string[] | null; task_id: string | null;
    topic_clusters: { cluster_name: string } | null;
  };
  const item = itemData as unknown as ItemRow;

  // Already promoted - just reassign the existing task.
  if (item.task_id) {
    const { error } = await supabase.from("tasks").update({ team_member_id }).eq("id", item.task_id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/dashboard/sprint");
    revalidatePath(`/dashboard/blog-clusters/${item.cluster_id}`);
    return { ok: true, taskId: item.task_id };
  }

  // Not yet promoted - create the task now, carrying over everything the
  // import captured, then link + assign in the same write.
  const brief = {
    h1: item.title,
    h2_outline: item.outline ?? [],
    faq_candidates: item.faq_candidates ?? [],
    supporting_keywords: item.supporting_keywords ?? [],
    serp_verdict: item.serp_verdict,
    meta_description: item.meta_description,
    url_slug: item.url_slug,
    primary_cta: item.primary_cta,
    interlinks_to: item.interlinks_to ?? [],
    interlinks_from: item.interlinks_from ?? [],
    cluster_context: { cluster_name: item.topic_clusters?.cluster_name ?? null },
  };

  const { data: created, error: createErr } = await supabase
    .from("tasks")
    .insert({
      project_id: item.project_id,
      kind: "blog_task" as const,
      title: `Write article: ${item.title}`,
      target_keyword: item.target_keyword,
      source: "manual" as const,
      priority: "medium" as const,
      brief,
      issue: `Part of the "${item.topic_clusters?.cluster_name ?? "planned"}" content cluster.`,
      impl: "Brief pre-populated from the imported cluster row - see the brief for supporting keywords, FAQ candidates, and interlink targets.",
      team_member_id,
    })
    .select("id")
    .single();
  if (createErr || !created) return { ok: false, error: createErr?.message ?? "Could not create the task." };
  const taskId = (created as { id: string }).id;

  const { error: linkErr } = await supabase.from("topic_cluster_items").update({ task_id: taskId }).eq("id", item_id);
  if (linkErr) return { ok: false, error: linkErr.message, taskId };

  revalidatePath("/dashboard/sprint");
  revalidatePath(`/dashboard/blog-clusters/${item.cluster_id}`);
  return { ok: true, taskId };
}

// ---- Delete a cluster -------------------------------------------------

const DeleteClusterInput = z.object({
  project_id: z.string().uuid(),
  cluster_id: z.string().uuid(),
});

/**
 * Deletes the cluster and every planned row in it (topic_cluster_items has
 * ON DELETE CASCADE on cluster_id). Any row already promoted to a real
 * Sprint task is left alone - deleting the plan shouldn't delete a writer's
 * in-progress work, only the item row that pointed at it.
 */
export async function deleteBlogCluster(input: z.infer<typeof DeleteClusterInput>): Promise<{ ok: boolean; error?: string }> {
  const { project_id, cluster_id } = DeleteClusterInput.parse(input);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { error } = await supabase
    .from("topic_clusters").delete().eq("id", cluster_id).eq("project_id", project_id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/dashboard/blog-clusters");
  return { ok: true };
}

// ---- Tickets 1 & 2: add a post by hand / build a cluster without pasting ----

// The structured fields for one planned post. Title / meta / slug / primary
// keyword are required (the form enforces the same); everything else is
// optional and maps to the exact columns the paste importer fills.
const PostFields = {
  title: z.string().trim().min(1, "Give the post a title.").max(300),
  meta_description: z.string().trim().min(1, "Add a meta description.").max(500),
  url_slug: z.string().trim().min(1, "Add a URL slug.").max(300),
  target_keyword: z.string().trim().min(1, "Add a primary keyword.").max(200),
  supporting_keywords: z.array(z.object({
    keyword: z.string().trim().min(1).max(200),
    volume: z.number().int().nonnegative().nullable(),
  })).max(50).optional().default([]),
  category: z.string().trim().max(200).optional().nullable(),
  funnel_stage: z.string().trim().max(50).optional().nullable(),
  content_type: z.string().trim().max(200).optional().nullable(),
  vol_mo: z.number().int().nonnegative().nullable().optional(),
  serp_verdict: z.string().trim().max(4000).optional().nullable(),
  outline: z.array(z.string().trim().min(1)).max(100).optional().default([]),
  faq_candidates: z.array(z.string().trim().min(1)).max(100).optional().default([]),
  interlinks_to: z.array(z.string().trim().min(1)).max(100).optional().default([]),
  interlinks_from: z.array(z.string().trim().min(1)).max(100).optional().default([]),
  primary_cta: z.string().trim().max(500).optional().nullable(),
};

type PostInput = {
  title: string; meta_description: string; url_slug: string; target_keyword: string;
  supporting_keywords?: Array<{ keyword: string; volume: number | null }>;
  category?: string | null; funnel_stage?: string | null; content_type?: string | null;
  vol_mo?: number | null; serp_verdict?: string | null;
  outline?: string[]; faq_candidates?: string[]; interlinks_to?: string[]; interlinks_from?: string[];
  primary_cta?: string | null;
};

function toItemInsert(clusterId: string, projectId: string, position: number, d: PostInput): Record<string, unknown> {
  return {
    cluster_id: clusterId,
    project_id: projectId,
    position,
    title: d.title,
    target_keyword: d.target_keyword,
    meta_description: d.meta_description,
    url_slug: d.url_slug,
    supporting_keywords: d.supporting_keywords ?? [],
    outline: d.outline ?? [],
    faq_candidates: d.faq_candidates ?? [],
    interlinks_to: d.interlinks_to ?? [],
    interlinks_from: d.interlinks_from ?? [],
    category: d.category || null,
    funnel_stage: d.funnel_stage || null,
    content_type: d.content_type || null,
    vol_mo: d.vol_mo ?? null,
    serp_verdict: d.serp_verdict || null,
    primary_cta: d.primary_cta || null,
  };
}

const AddItemInput = z.object({ project_id: z.string().uuid(), cluster_id: z.string().uuid(), ...PostFields });

/** Ticket 1: add one planned post to an existing cluster (appended at the end). */
export async function addClusterItem(input: z.infer<typeof AddItemInput>): Promise<{ ok: boolean; error?: string; itemId?: string }> {
  const parsed = AddItemInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Those details aren't valid." };
  const { project_id, cluster_id } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  // Append after the last post in this cluster.
  const { data: posRows } = await supabase
    .from("topic_cluster_items").select("position")
    .eq("cluster_id", cluster_id).order("position", { ascending: false }).limit(1);
  const nextPos = (((posRows as { position: number }[] | null)?.[0]?.position) ?? 0) + 1;

  const { data, error } = await supabase
    .from("topic_cluster_items").insert(toItemInsert(cluster_id, project_id, nextPos, parsed.data)).select("id").single();
  if (error) return { ok: false, error: error.message };

  revalidatePath("/dashboard/blog-clusters");
  revalidatePath(`/dashboard/blog-clusters/${cluster_id}`);
  revalidatePath("/dashboard/to-publish");
  return { ok: true, itemId: (data as { id: string }).id };
}

const CreateManualInput = z.object({
  project_id: z.string().uuid(),
  cluster_name: z.string().trim().min(1, "Give the cluster a name.").max(160),
  kind: z.enum(["blog", "guide"]).optional(),
  ...PostFields,
});

/**
 * Ticket 2: create a cluster by hand (no paste) with its first post. The pillar
 * columns on topic_clusters are NOT NULL, so they're seeded from the first post
 * exactly as the importer does. source='import' is the only non-AI value the
 * source CHECK allows, so a hand-built cluster carries the same flag.
 */
export async function createClusterManual(input: z.infer<typeof CreateManualInput>): Promise<ImportClusterResult> {
  const parsed = CreateManualInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Those details aren't valid." };
  const { project_id, cluster_name, kind } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { data: created, error: createErr } = await supabase
    .from("topic_clusters")
    .insert({
      project_id,
      cluster_name,
      seed_keyword: parsed.data.target_keyword,
      pillar_title: parsed.data.title,
      pillar_slug: parsed.data.url_slug,
      pillar_primary_keyword: parsed.data.target_keyword,
      source: "import",
      generated_by: user.id,
    })
    .select("id")
    .single();
  if (createErr || !created) return { ok: false, error: createErr?.message ?? "Could not create the cluster." };
  const clusterId = (created as { id: string }).id;

  // Set Blog/Guide separately so a not-yet-applied `kind` column can't break it.
  if (kind && kind !== "blog") await supabase.from("topic_clusters").update({ kind }).eq("id", clusterId).eq("project_id", project_id);

  const { error: insertErr } = await supabase
    .from("topic_cluster_items").insert(toItemInsert(clusterId, project_id, 1, parsed.data));
  if (insertErr) return { ok: false, error: insertErr.message, clusterId };

  revalidatePath("/dashboard/blog-clusters");
  revalidatePath(`/dashboard/blog-clusters/${clusterId}`);
  return { ok: true, clusterId, itemsCreated: 1, itemsSkipped: 0 };
}

// ---- Ticket 3: cluster owner (point of contact) ----------------------------

const OwnerInput = z.object({
  project_id: z.string().uuid(),
  cluster_id: z.string().uuid(),
  owner_id: z.string().uuid().nullable(),
});

/** Set/clear a cluster's owner (a profiles.id from the project's team). */
export async function setClusterOwner(input: z.infer<typeof OwnerInput>): Promise<{ ok: boolean; error?: string }> {
  const parsed = OwnerInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick a team member." };
  const { project_id, cluster_id, owner_id } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { error } = await supabase
    .from("topic_clusters").update({ owner_id }).eq("id", cluster_id).eq("project_id", project_id);
  if (error) {
    return { ok: false, error: isMissingColumn(error.message) ? "This needs the 20261030000001 migration applied in Supabase first." : error.message };
  }

  revalidatePath("/dashboard/blog-clusters");
  revalidatePath(`/dashboard/blog-clusters/${cluster_id}`);
  return { ok: true };
}

const ItemOwnerInput = z.object({
  project_id: z.string().uuid(),
  item_id: z.string().uuid(),
  owner_id: z.string().uuid().nullable(),
});

/** Set/clear a single post's owner (a profiles.id from the project's team). */
export async function setClusterItemOwner(input: z.infer<typeof ItemOwnerInput>): Promise<{ ok: boolean; error?: string }> {
  const parsed = ItemOwnerInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick a team member." };
  const { project_id, item_id, owner_id } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { data, error } = await supabase
    .from("topic_cluster_items").update({ owner_id }).eq("id", item_id).eq("project_id", project_id).select("cluster_id");
  if (error) {
    return { ok: false, error: isMissingColumn(error.message) ? "This needs the 20261031000001 migration applied in Supabase first." : error.message };
  }
  for (const c of new Set((data as { cluster_id: string }[] ?? []).map((r) => r.cluster_id))) revalidatePath(`/dashboard/blog-clusters/${c}`);
  revalidatePath("/dashboard/blog-clusters");
  revalidatePath("/dashboard/to-publish");
  return { ok: true };
}

// ---- GC-7: "Add details" (edit one post) + bulk paste details --------------

const UpdateItemInput = z.object({ project_id: z.string().uuid(), item_id: z.string().uuid(), ...PostFields });

/** Save a post's full brief from the "Add details" form (same fields as Add post). */
export async function updateClusterItem(input: z.infer<typeof UpdateItemInput>): Promise<{ ok: boolean; error?: string }> {
  const parsed = UpdateItemInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Those details aren't valid." };
  const { project_id, item_id, ...d } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { cluster_id: _c, project_id: _p, position: _pos, ...cols } = toItemInsert("", project_id, 0, d);
  void _c; void _p; void _pos;
  const { data, error } = await supabase
    .from("topic_cluster_items").update(cols).eq("id", item_id).eq("project_id", project_id).select("cluster_id");
  if (error) return { ok: false, error: error.message };
  for (const c of new Set(((data as { cluster_id: string }[] | null) ?? []).map((r) => r.cluster_id))) revalidatePath(`/dashboard/blog-clusters/${c}`);
  revalidatePath("/dashboard/to-publish");
  return { ok: true };
}

const BulkPasteInput = z.object({
  project_id: z.string().uuid(),
  cluster_id: z.string().uuid(),
  pasted_text: z.string().min(1),
});

export interface BulkPasteResult {
  ok: boolean;
  error?: string;
  updated?: number;
  /** Titles of pasted rows that matched no post in the cluster. */
  unmatched?: string[];
  skipped?: number;
}

/**
 * Bulk paste details into the cluster's existing posts. Same paste format as
 * the cluster import (header row + one row per post, tab-separated). Rows are
 * matched to posts by title, else by URL slug. Only non-empty cells are written,
 * so a partial paste never blanks a field. Unmatched rows are reported back.
 */
export async function bulkPasteClusterDetails(input: z.infer<typeof BulkPasteInput>): Promise<BulkPasteResult> {
  const parsed = BulkPasteInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Paste the rows first." };
  const { project_id, cluster_id, pasted_text } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { rows, skipped } = parsePastedRows(pasted_text);
  if (!rows.length) return { ok: false, error: "No rows found. The first line must be the header row (copied from the sheet), with at least one row under it." };

  const { data: itemData, error: itemErr } = await supabase
    .from("topic_cluster_items").select("id, title, url_slug, target_keyword").eq("cluster_id", cluster_id).eq("project_id", project_id);
  if (itemErr) return { ok: false, error: itemErr.message };
  const items = (itemData ?? []) as { id: string; title: string; url_slug: string | null; target_keyword: string | null }[];
  const byTitle = new Map(items.map((i) => [normalizeKeyword(i.title), i]));

  // Hub keyword + per-query metrics, to fill anchor types and query impressions.
  const { data: clusterData } = await supabase.from("topic_clusters").select("pillar_primary_keyword, seed_keyword").eq("id", cluster_id).maybeSingle();
  const hubKeyword = normalizeKeyword((clusterData as { pillar_primary_keyword: string | null; seed_keyword: string | null } | null)?.pillar_primary_keyword
    || (clusterData as { seed_keyword: string | null } | null)?.seed_keyword);
  const metrics = new Map<string, { impressions: number; position: number }>();
  const mres = await supabase.from("topic_cluster_gsc_queries").select("query, impressions, position").eq("cluster_id", cluster_id);
  if (!mres.error) for (const m of (mres.data ?? []) as { query: string; impressions: number; position: number }[]) metrics.set(normalizeKeyword(m.query), { impressions: m.impressions, position: Number(m.position) });

  let updated = 0;
  const unmatched: string[] = [];
  for (const r of rows) {
    const item = byTitle.get(normalizeKeyword(r.title))
      ?? items.find((i) => r.url_slug && lastSegment(i.url_slug) && lastSegment(i.url_slug) === lastSegment(r.url_slug));
    if (!item) { unmatched.push(r.title); continue; }

    const has = (k: string) => r.filled.has(k);
    const patch: Record<string, unknown> = {};
    if (has("category")) patch.category = r.category;
    if (has("funnel_stage")) patch.funnel_stage = r.funnel_stage;
    if (has("content_type")) patch.content_type = r.content_type;
    if (has("primary_keyword")) patch.target_keyword = r.target_keyword;
    if (has("vol_mo")) patch.vol_mo = r.vol_mo;
    if (has("serp_verdict")) patch.serp_verdict = r.serp_verdict;
    if (has("supporting_keyword")) patch.supporting_keywords = r.supporting_keywords;
    if (has("h2_candidates")) patch.outline = r.outline;
    if (has("faq_candidates")) patch.faq_candidates = r.faq_candidates;
    if (has("interlinks_to")) patch.interlinks_to = r.interlinks_to;
    if (has("interlinks_from")) patch.interlinks_from = r.interlinks_from;
    if (has("meta_description")) patch.meta_description = r.meta_description;
    if (has("url_slug")) patch.url_slug = r.url_slug;
    if (has("primary_cta")) patch.primary_cta = r.primary_cta;

    if (Object.keys(patch).length) {
      const { error } = await supabase.from("topic_cluster_items").update(patch).eq("id", item.id);
      if (error) return { ok: false, error: `${r.title}: ${error.message}`, updated, unmatched };
    }

    // GSC queries + anchors live behind migration 20261123000001; skip quietly before it.
    const gscPatch: Record<string, unknown> = {};
    if (has("gsc_queries")) {
      // Keep the options + drafts already on the post (the sheet only carries query + usage).
      const { data: curQ } = await supabase.from("topic_cluster_items").select("gsc_queries").eq("id", item.id).maybeSingle();
      const existing = new Map((((curQ as { gsc_queries: PostGscQuery[] | null } | null)?.gsc_queries) ?? []).map((q) => [normalizeKeyword(q.query), q]));
      gscPatch.gsc_queries = parseGscQueries(r.gsc_queries_raw).map((q) => {
        const prev = existing.get(normalizeKeyword(q.query));
        const usages = prev?.usages?.length && prev.usage === q.usage ? prev.usages : usagesFromLegacy(q.usage);
        return {
          ...q,
          ...(metrics.get(normalizeKeyword(q.query)) ?? { impressions: 0, position: 0 }),
          usages,
          ...(prev?.drafts ? { drafts: prev.drafts } : {}),
        };
      });
    }
    if (has("to_hub_anchor") || has("from_hub_anchor") || has("anchor_variants")) {
      const { data: cur } = await supabase.from("topic_cluster_items").select("anchor_plan").eq("id", item.id).maybeSingle();
      const plan = { ...(((cur as { anchor_plan: Record<string, unknown> | null } | null)?.anchor_plan) ?? {}) };
      const primary = normalizeKeyword((patch.target_keyword as string | null | undefined) ?? item.target_keyword);
      if (has("to_hub_anchor") && r.to_hub_anchor) plan.toHub = { type: normalizeKeyword(r.to_hub_anchor) === hubKeyword ? "exact" : "natural", text: r.to_hub_anchor };
      if (has("from_hub_anchor") && r.from_hub_anchor) plan.fromHub = { type: normalizeKeyword(r.from_hub_anchor) === primary ? "exact" : "natural", text: r.from_hub_anchor };
      if (has("anchor_variants")) plan.variants = r.anchor_variants.slice(0, 3);
      gscPatch.anchor_plan = plan;
    }
    if (Object.keys(gscPatch).length) {
      const { error } = await supabase.from("topic_cluster_items").update(gscPatch).eq("id", item.id);
      if (error && !isMissingColumn(error.message)) return { ok: false, error: `${r.title}: ${error.message}`, updated, unmatched };
    }
    if (Object.keys(patch).length || Object.keys(gscPatch).length) updated++;
  }

  revalidatePath(`/dashboard/blog-clusters/${cluster_id}`);
  revalidatePath("/dashboard/to-publish");
  return { ok: true, updated, unmatched, skipped };
}

// ---- BC-1: edit a cluster - rename it, remove a post ------------------------

const RenameClusterInput = z.object({
  project_id: z.string().uuid(),
  cluster_id: z.string().uuid(),
  cluster_name: z.string().trim().min(1, "Give the cluster a name.").max(160),
});

/** Rename a cluster (its heading). */
export async function renameBlogCluster(input: z.infer<typeof RenameClusterInput>): Promise<{ ok: boolean; error?: string }> {
  const parsed = RenameClusterInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "That name isn't valid." };
  const { project_id, cluster_id, cluster_name } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { data, error } = await supabase
    .from("topic_clusters").update({ cluster_name }).eq("id", cluster_id).eq("project_id", project_id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "That cluster wasn't found." };

  revalidatePath("/dashboard/blog-clusters");
  revalidatePath(`/dashboard/blog-clusters/${cluster_id}`);
  revalidatePath("/dashboard/to-publish");
  return { ok: true };
}

const DeleteItemInput = z.object({
  project_id: z.string().uuid(),
  item_id: z.string().uuid(),
});

/**
 * Remove one post (blog / guide) from its cluster. A Sprint task already made
 * from it is left alone, the same as deleting a whole cluster.
 */
export async function deleteClusterItem(input: z.infer<typeof DeleteItemInput>): Promise<{ ok: boolean; error?: string }> {
  const parsed = DeleteItemInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That post wasn't found." };
  const { project_id, item_id } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not authenticated." };

  const { data, error } = await supabase
    .from("topic_cluster_items").delete().eq("id", item_id).eq("project_id", project_id).select("cluster_id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "That post wasn't found." };

  for (const c of new Set((data as { cluster_id: string }[]).map((r) => r.cluster_id))) revalidatePath(`/dashboard/blog-clusters/${c}`);
  revalidatePath("/dashboard/blog-clusters");
  revalidatePath("/dashboard/to-publish");
  return { ok: true };
}
