import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCronAuthorized } from "@/lib/auth/cron";
import { buildTargetsDigest } from "@/lib/slack/targets-digest";
import { todayIst } from "@/lib/team-targets/week";

// SN-3: the daily Team Targets digest to the #seo Slack channel (incoming
// webhook in SLACK_TEAM_WEBHOOK_URL). Called Mon-Fri 10:00 IST by GitHub
// Actions. Nothing is posted when nothing is behind or due, or on a weekend.
//   ?test=1  post now, labelled as a test (even on a weekend)
//   ?dry=1   build the message and return it, without posting

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const test = request.nextUrl.searchParams.get("test") === "1";
  const dry = request.nextUrl.searchParams.get("dry") === "1";
  const webhook = process.env.SLACK_TEAM_WEBHOOK_URL;
  if (!webhook && !dry) return NextResponse.json({ ok: false, error: "SLACK_TEAM_WEBHOOK_URL is not set." }, { status: 500 });

  const now = new Date();
  const weekday = new Date(`${todayIst(now)}T00:00:00Z`).getUTCDay(); // 0 Sun .. 6 Sat
  if (!test && !dry && (weekday === 0 || weekday === 6)) return NextResponse.json({ ok: true, skipped: "weekend" });

  const admin = createAdminClient();
  // The live address, never a localhost value left in the settings; any path in it is dropped.
  const configured = (() => { try { return new URL(process.env.NEXT_PUBLIC_APP_URL ?? "").origin; } catch { return ""; } })();
  const appUrl = configured && !/localhost|127\.0\.0\.1/.test(configured) ? configured : "https://seo-we360.vercel.app";
  const { data: projects } = await admin.from("team_targets").select("project_id").is("removed_at", null);
  const projectIds = [...new Set(((projects ?? []) as { project_id: string }[]).map((p) => p.project_id))];

  const results: Array<{ projectId: string; posted: boolean; behind?: number; due?: number; text?: string; error?: string }> = [];
  for (const projectId of projectIds) {
    const digest = await buildTargetsDigest(admin, projectId, appUrl, now);
    if (!digest) {
      if (test && !dry) {
        await fetch(webhook!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: ":test_tube: *Test* - Team Targets: nothing is behind or due today. :tada:" }) });
      }
      results.push({ projectId, posted: false });
      continue;
    }
    const text = test ? `:test_tube: *Test message - the real one posts Mon-Fri at 10:00 IST*\n\n${digest.text}` : digest.text;
    if (dry) { results.push({ projectId, posted: false, behind: digest.behind, due: digest.due, text }); continue; }
    const res = await fetch(webhook!, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, unfurl_links: false }),
      signal: AbortSignal.timeout(15_000),
    });
    results.push({ projectId, posted: res.ok, behind: digest.behind, due: digest.due, error: res.ok ? undefined : `Slack ${res.status}: ${(await res.text()).slice(0, 200)}` });
  }
  return NextResponse.json({ ok: true, ran_at: now.toISOString(), results });
}
