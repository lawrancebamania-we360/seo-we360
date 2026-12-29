import Link from "next/link";
import { ArrowLeft, CalendarDays, ExternalLink, Target } from "lucide-react";
import { getUserContext } from "@/lib/auth/get-user";
import { getBacklinkPlans, type BacklinkPlanSummary } from "@/lib/data/backlink-plans";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyProjectState } from "@/components/dashboard/empty-project";
import { PlanFormDialog } from "@/components/sections/backlink-plans/plan-form-dialog";

export const metadata = { title: "Backlinks plans" };

const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export default async function BacklinkPlansPage() {
  const ctx = await getUserContext();
  if (!ctx.activeProject) return <EmptyProjectState canCreate={ctx.canManageProjects} />;
  const { ready, plans } = await getBacklinkPlans(ctx.activeProject.id);
  const today = todayIst();
  const active = plans.filter((p) => p.endDate >= today);
  const completed = plans.filter((p) => p.endDate < today);

  return (
    <div className="flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-10 space-y-5 max-w-[1800px] w-full mx-auto">
      <Link href="/dashboard/link-building" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Backlinks
      </Link>
      <PageHeader
        title="Backlinks plans"
        description="How many links we want for each keyword, and how many we've built so far. Backlinks added on the Backlinks page are counted automatically."
        actions={ctx.canManageTeam && ready ? <PlanFormDialog projectId={ctx.activeProject.id} /> : undefined}
      />
      {!ready && (
        <p className="rounded-lg border border-warning-300 bg-warning-50 px-4 py-3 text-[13px] text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/10 dark:text-warning-300">
          Backlinks plans need a one-time database update: apply migration 20261229000002 in Supabase.
        </p>
      )}
      {ready && !plans.length && <p className="text-sm text-muted-foreground">No plans yet.</p>}
      {active.length > 0 && <PlanGrid plans={active} today={today} />}
      {completed.length > 0 && (
        <section className="space-y-3 pt-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Completed</h2>
          <PlanGrid plans={completed} today={today} />
        </section>
      )}
    </div>
  );
}

function PlanGrid({ plans, today }: { plans: BacklinkPlanSummary[]; today: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {plans.map((p) => {
        const pct = p.planned ? Math.min(100, Math.round((p.builtTowardPlan / p.planned) * 100)) : 0;
        const left = daysBetween(today, p.endDate);
        const started = p.startDate <= today;
        return (
          <Link key={p.id} href={`/dashboard/link-building/plans/${p.id}`}
            className="group rounded-xl border border-border bg-card p-5 transition-colors hover:border-[#5B45E0]/40 hover:bg-muted/20">
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#5B45E0]/10 text-[#5B45E0] dark:text-[#9C88FF]"><Target className="size-4" /></span>
              <div className="min-w-0">
                <h3 className="font-semibold leading-snug text-foreground group-hover:text-[#5B45E0] dark:group-hover:text-[#9C88FF]">{p.name}</h3>
                <p className="mt-0.5 flex items-center gap-1 truncate text-[12px] text-muted-foreground" title={p.targetUrl}><ExternalLink className="size-3 shrink-0" /> {p.targetUrl.replace(/^https?:\/\/(www\.)?/, "")}</p>
              </div>
            </div>
            <div className="mt-4 flex items-baseline justify-between text-[13px]">
              <span><b className="text-lg text-foreground">{p.builtTowardPlan}</b> <span className="text-muted-foreground">of {p.planned} links built</span></span>
              <span className="font-mono text-[12px] text-muted-foreground">{pct}%</span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-[#5B45E0]" style={{ width: `${pct}%` }} /></div>
            {p.extra > 0 && <p className="mt-1.5 text-[12px] font-medium text-success-700 dark:text-success-400">+{p.extra} extra built beyond the plan</p>}
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
              <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" /> {fmt(p.startDate)} to {fmt(p.endDate)}</span>
              <span>{p.keywords} keywords</span>
              <span className={left < 0 ? "" : left <= 7 ? "font-medium text-warning-700 dark:text-warning-300" : ""}>
                {!started ? "Not started yet" : left < 0 ? "Ended" : left === 0 ? "Ends today" : `${left} day${left === 1 ? "" : "s"} left`}
              </span>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
