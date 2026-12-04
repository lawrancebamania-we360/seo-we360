// Team Targets: shared value types and the dashboard DTOs. Kept apart from the
// server-action and data files (which import server-only Supabase) so client
// components can import these freely without dragging server code into the
// browser bundle.

import type { Period, TargetStatus } from "@/lib/team-targets/period";

export type TargetFrequency = "daily" | "weekly" | "monthly";
export type EntryStatus = "pending" | "verified" | "sent_back";
export type LogMode = "link" | "count";

// A logged item's verification state. Verified counts toward "done"; awaiting is
// logged-but-unchecked; everything else is a failed/couldn't-check outcome.
// These live here (not in lib/data) so client components can use the helpers
// without dragging the server-only data module into the browser bundle.
export type LogVerification =
  | "pending" | "ai_verified" | "owner_verified" | "not_found" | "mismatch" | "unreachable" | "failed";

const VERIFIED: LogVerification[] = ["ai_verified", "owner_verified"];
const AWAITING: LogVerification[] = ["pending", "unreachable"];
export const isVerified = (s: LogVerification) => VERIFIED.includes(s);
export const isAwaiting = (s: LogVerification) => AWAITING.includes(s);
export const isFailed = (s: LogVerification) => !isVerified(s) && !isAwaiting(s);

export const FREQUENCY_LABEL: Record<TargetFrequency, string> = {
  daily: "per day",
  weekly: "per week",
  monthly: "per month",
};

export const STATUS_LABEL: Record<EntryStatus, string> = {
  pending: "Awaiting verification",
  verified: "Verified",
  sent_back: "Sent back",
};

// ---- Dashboard DTOs (shape of what lib/data/team-targets returns) ----------

export interface TargetLog {
  id: string;
  logDate: string;
  link: string | null;
  quantity: number;
  note: string | null;
  status: LogVerification;
  reason: string | null;
  kind: "own_site" | "third_party" | "count" | null;
  reportedBy: string | null;
  reportedByName: string | null;
  reportedAt: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
  /** Counted automatically from another dashboard page (Backlinks, Backlink
   *  Submissions, Reddit Citations, Influencer Collabs, Blog Clusters), not a
   *  manual log: read-only in the drawer - edit or remove it on that page. */
  auto?: boolean;
  /** The page an auto log comes from ("Backlink Submissions", "Reddit Citations"...). */
  autoSource?: string | null;
}

// TT-22: one post's ranking (Google + AI) in a person's owned clusters.
export type RankingStatus = "ranking" | "moving" | "not_yet" | "not_live";
export interface RankingPost {
  itemId: string;
  title: string;
  clusterName: string;
  /** The live page, or null when it isn't live (staging only sees internal visitors). */
  url: string | null;
  status: RankingStatus;
  /** Reached Ranking at some point in the period - stays counted. */
  counted: boolean;
  reachedOn: string | null;
  /** Google avg position, latest 30 days (null = no Google data). */
  position: number | null;
  /** Position on the first snapshot of the period. */
  baselinePosition: number | null;
  bestQuery: { query: string; position: number } | null;
  clicks: number;
  aiVisits: number;
  gettingTraffic: boolean;
  /** The person's remarks on this post (manual logs with its link). */
  remarks: { date: string; note: string | null; link: string | null; by: string | null }[];
}

export interface DashboardTarget {
  id: string;
  task: string;
  ownerId: string | null;
  ownerName: string | null;
  coOwnerId: string | null;
  coOwnerName: string | null;
  /** A second co-owner (some tasks are shared three ways). */
  coOwner2Id: string | null;
  coOwner2Name: string | null;
  target: number;
  frequency: TargetFrequency;
  /** true = a one-off deliverable of `target` by dueDate, not a recurring cadence. */
  oneTime: boolean;
  /** Deadline (YYYY-MM-DD) for a one-time deliverable; null otherwise. */
  dueDate: string | null;
  /** Free-text qualifier shown under the task (ranges, quality rules, notes). */
  detail: string | null;
  logMode: LogMode;
  isVolume: boolean;
  doneVerified: number;
  awaiting: number;
  failed: number;
  expectedPeriod: number;
  expectedToDate: number;
  remaining: number;
  /** done / expectedPeriod, capped at 1; null when nothing is expected this period. */
  completion: number | null;
  /** expectedToDate / expectedPeriod, capped at 1; the pace position. null when none expected. */
  paceCompletion: number | null;
  status: TargetStatus;
  needsAttention: number;
  logs: TargetLog[];
  /** TT-24: for a "Get your ... posts ranked" target - the person's posts and how each ranks. */
  ranking?: RankingPost[];
}

export interface PersonRollup {
  personId: string;
  name: string;
  targetCount: number;
  onPace: number;
  doneVerified: number;
  awaiting: number;
  failed: number;
  completion: number;
  paceCompletion: number;
  status: TargetStatus;
}

export interface BurnupPoint { date: string; done: number; ideal: number }

export interface DashboardTotals {
  completion: number;
  paceCompletion: number;
  contentDone: number;
  contentExpected: number;
  contentRemaining: number;
  volumeDone: number;
  volumeExpected: number;
  volumeRemaining: number;
  awaiting: number;
  failed: number;
  behindCount: number;
  needsAttention: number;
  targetCount: number;
}

export interface LoggableTarget {
  id: string; task: string; ownerName: string | null; logMode: LogMode;
  /** TT-28: who it belongs to, so the log dialog can pick a person first. */
  ownerId?: string | null;
  coOwners?: { id: string; name: string }[];
  /** TT-30: the log can be saved without a link (Lawrance's and Soumya's tasks). */
  linkOptional?: boolean;
}

/** TT-27: one target version, as the Manage targets dialog edits it. */
export interface ManageTarget {
  id: string; task: string;
  ownerId: string | null; ownerName: string | null;
  coOwnerId: string | null; coOwnerName: string | null;
  coOwner2Id: string | null; coOwner2Name: string | null;
  target: number; frequency: TargetFrequency; oneTime: boolean; dueDate: string | null; detail: string | null;
  logMode: LogMode;
  /** Inclusive dates this version is in effect; null = open. */
  effectiveFrom: string | null; effectiveTo: string | null;
}

export interface TeamTargetsDashboard {
  ready: boolean;          // false until the migration is applied
  ended: boolean;          // the period has finished (judge against full goal)
  period: Period;
  targets: DashboardTarget[];
  people: PersonRollup[];
  totals: DashboardTotals;
  burnup: BurnupPoint[];
}
