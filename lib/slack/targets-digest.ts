// SN-2: the daily #seo Slack digest - which Team Targets are behind pace and
// which one-time targets are due in the next 3 days, grouped by person with
// @mentions. Plain code (no AI): every number comes from the same Team Targets
// calculation the dashboard uses, so Slack and the page always agree.
// Server only.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getTeamTargetsDashboard } from "@/lib/data/team-targets";
import { resolvePeriod, type Period } from "@/lib/team-targets/period";
import { addDays, currentWeekStart, todayIst } from "@/lib/team-targets/week";
import type { DashboardTarget } from "@/lib/team-targets/types";
import { slackMention } from "@/lib/slack/members";

const DUE_SOON_DAYS = 3;
const BEHIND: DashboardTarget["status"][] = ["behind", "far_behind"];

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const fmt = (n: number) => n.toLocaleString("en-IN");

interface Line { ownerId: string; ownerName: string | null; coNames: (string | null)[]; text: string }

/** The digest text for one project, or null when nothing is behind or due. */
export async function buildTargetsDigest(
  db: SupabaseClient, projectId: string, appUrl: string, now: Date = new Date(),
): Promise<{ text: string; behind: number; due: number } | null> {
  const today = todayIst(now);
  const weekStart = currentWeekStart(now);
  const week: Period = { key: "custom", start: weekStart, end: addDays(weekStart, 6), label: "This week" };
  const month = resolvePeriod("this_month", undefined, undefined, now);
  // One-time targets: everything logged from the start of the year counts toward them.
  const sinceStart: Period = { key: "custom", start: `${today.slice(0, 4)}-01-01`, end: today, label: "To date" };

  const [w, m, all] = await Promise.all([
    getTeamTargetsDashboard(projectId, week, now, null, db),
    getTeamTargetsDashboard(projectId, month, now, null, db),
    getTeamTargetsDashboard(projectId, sinceStart, now, null, db),
  ]);
  if (!m.ready) return null;
  const byIdW = new Map(w.targets.map((t) => [t.id, t]));
  const byIdAll = new Map(all.targets.map((t) => [t.id, t]));

  const behind: Line[] = [];
  const due: Line[] = [];
  const dueSoonEnd = addDays(today, DUE_SOON_DAYS);

  for (const mt of m.targets) {
    if (!mt.ownerId) continue;
    const who = { ownerId: mt.ownerId, ownerName: mt.ownerName, coNames: [mt.coOwnerName, mt.coOwner2Name] };

    // Due in the next 3 days (one-time, not finished) - listed here, not under "behind".
    if (mt.oneTime && mt.dueDate && mt.dueDate >= today && mt.dueDate <= dueSoonEnd) {
      const done = byIdAll.get(mt.id)?.doneVerified ?? mt.doneVerified;
      if (done < mt.target) {
        due.push({ ...who, text: `${mt.task}: ${fmt(done)} of ${fmt(mt.target)} done · due ${mt.dueDate === today ? "today" : dayLabel(mt.dueDate)}` });
      }
      continue;
    }

    // Behind pace, in the target's own period: daily/weekly -> this week, monthly/one-time -> this month.
    const t = !mt.oneTime && (mt.frequency === "daily" || mt.frequency === "weekly") ? byIdW.get(mt.id) ?? mt : mt;
    if (!BEHIND.includes(t.status)) continue;
    const isWeek = t !== mt;
    const left = Math.max(0, t.expectedPeriod - t.doneVerified);
    const ends = isWeek ? `week ends ${dayLabel(addDays(weekStart, 6))}`
      : mt.oneTime && mt.dueDate ? `due ${dayLabel(mt.dueDate)}`
        : `month ends ${dayLabel(month.end)}`;
    behind.push({
      ...who,
      text: `${t.task}: ${fmt(t.doneVerified)} of ${fmt(t.expectedPeriod)} done (${fmt(left)} left · ${fmt(Math.round(t.expectedToDate))} expected by now · ${ends})`,
    });
  }

  if (!behind.length && !due.length) return null;

  const section = (title: string, lines: Line[]) => {
    const people = new Map<string, Line[]>();
    for (const l of lines) people.set(l.ownerId, [...(people.get(l.ownerId) ?? []), l]);
    const out = [`*${title}*`];
    for (const ls of people.values()) {
      out.push(`${slackMention(ls[0].ownerName)}`);
      for (const l of ls) {
        const co = l.coNames.filter(Boolean).map((n) => slackMention(n));
        out.push(`  • ${l.text}${co.length ? ` _(with ${co.join(", ")})_` : ""}`);
      }
    }
    return out.join("\n");
  };

  const parts = [`:clipboard: *Team Targets - ${dayLabel(today)}*`];
  if (behind.length) parts.push(section(`Behind pace (${behind.length})`, behind));
  if (due.length) parts.push(section(`Due in the next ${DUE_SOON_DAYS} days (${due.length})`, due));
  parts.push(`<${appUrl.replace(/\/$/, "")}/dashboard/team-targets|Open Team Targets> to log your work.`);
  return { text: parts.join("\n\n"), behind: behind.length, due: due.length };
}
