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
/** TT-16: a target whose notes start with "Daily reminder" is a nudge, never "behind". */
const isReminder = (t: DashboardTarget) => /^\s*daily reminder/i.test(t.detail ?? "");
const BEHIND: DashboardTarget["status"][] = ["behind", "far_behind"];

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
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
  const reminders: Line[] = [];
  const dueSoonEnd = addDays(today, DUE_SOON_DAYS);

  for (const mt of m.targets) {
    if (!mt.ownerId) continue;
    const who = { ownerId: mt.ownerId, ownerName: mt.ownerName, coNames: [mt.coOwnerName, mt.coOwner2Name] };
    if (isReminder(mt)) { reminders.push({ ...who, text: mt.task }); continue; }

    // Due in the next 3 days (one-time, not finished) - listed here, not under "behind".
    if (mt.oneTime && mt.dueDate && mt.dueDate >= today && mt.dueDate <= dueSoonEnd) {
      const done = byIdAll.get(mt.id)?.doneVerified ?? mt.doneVerified;
      if (done < mt.target) {
        const when = mt.dueDate === today ? "due today" : `due ${dayLabel(mt.dueDate)}`;
        due.push({ ...who, text: `${mt.task} — ${fmt(done)}/${fmt(mt.target)} done. ${fmt(mt.target - done)} left · ${when}` });
      }
      continue;
    }

    // Behind pace, in the target's own period: daily/weekly -> this week, monthly/one-time -> this month.
    const t = !mt.oneTime && (mt.frequency === "daily" || mt.frequency === "weekly") ? byIdW.get(mt.id) ?? mt : mt;
    if (!BEHIND.includes(t.status)) continue;
    // Only when at least one WHOLE item is overdue - early in a month "0 of 15" is
    // technically under the pace line but nothing is actually late yet.
    const owed = Math.floor(t.expectedToDate + 1e-9);
    if (t.doneVerified >= owed) continue;
    const isWeek = t !== mt;
    if (mt.frequency === "daily" && !mt.oneTime) {
      // Daily: what should be done by the end of today (this week so far + today's share).
      const dueByToday = owed + mt.target;
      behind.push({ ...who, text: `${t.task} — ${fmt(t.doneVerified)}/${fmt(dueByToday)} done. ${fmt(dueByToday - t.doneVerified)} left · by today` });
      continue;
    }
    const left = Math.max(0, t.expectedPeriod - t.doneVerified);
    // When this target's period closes: "by Sun 6 Dec" / "by 31 Dec" / "by today".
    const end = isWeek ? addDays(weekStart, 6) : mt.oneTime && mt.dueDate ? mt.dueDate : month.end;
    const by = end === today ? "by today" : isWeek ? `by ${dayLabel(end)}` : `by ${shortDate(end)}`;
    behind.push({
      ...who,
      text: `${t.task} — ${fmt(t.doneVerified)}/${fmt(t.expectedPeriod)} done. ${fmt(left)} left · ${by}`,
    });
  }

  if (!behind.length && !due.length) return null; // reminders alone don't warrant a post

  const section = (title: string, lines: Line[]) => {
    const people = new Map<string, Line[]>();
    for (const l of lines) people.set(l.ownerId, [...(people.get(l.ownerId) ?? []), l]);
    // A blank line between people, one target per line.
    const blocks = [...people.values()].map((ls) => [
      slackMention(ls[0].ownerName),
      ...ls.map((l) => {
        const co = l.coNames.filter(Boolean).map((n) => slackMention(n));
        return `• ${l.text}${co.length ? ` _(with ${co.join(", ")})_` : ""}`;
      }),
    ].join("\n"));
    return [`*${title}*`, ...blocks].join("\n\n");
  };

  const parts = [`:clipboard: *Team Targets — ${dayLabel(today)}*`];
  if (behind.length) parts.push(section(":red_circle: Behind pace", behind));
  if (due.length) parts.push(section(`:alarm_clock: Due in the next ${DUE_SOON_DAYS} days`, due));
  if (reminders.length) {
    parts.push(`*:repeat: Daily*\n${reminders.map((r) => `${slackMention(r.ownerName)} ${r.text}`).join("\n")}`);
  }
  parts.push(`<${appUrl.replace(/\/$/, "")}/dashboard/team-targets|Open Team Targets →>`);
  return { text: parts.join("\n\n"), behind: behind.length, due: due.length };
}
