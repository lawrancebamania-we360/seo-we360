import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarDays, ExternalLink } from "lucide-react";
import { getUserContext } from "@/lib/auth/get-user";
import { getBacklinkPlanDetail } from "@/lib/data/backlink-plans";
import { getTeamMembers } from "@/lib/data/tasks";
import { EmptyProjectState } from "@/components/dashboard/empty-project";
import { PlanFormDialog } from "@/components/sections/backlink-plans/plan-form-dialog";
import { DeletePlanButton } from "@/components/sections/backlink-plans/delete-plan-button";
import { PlanTable } from "@/components/sections/backlink-plans/plan-table";

const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export default async function BacklinkPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getUserContext();
  if (!ctx.activeProject) return <EmptyProjectState canCreate={ctx.canManageProjects} />;
  const [{ plan }, members] = await Promise.all([getBacklinkPlanDetail(ctx.activeProject.id, id), getTeamMembers()]);
  if (!plan) notFound();

  const today = todayIst();
  const daysLeft = Math.round((Date.parse(`${plan.endDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const pct = plan.planned ? Math.min(100, Math.round((plan.builtTowardPlan / plan.planned) * 100)) : 0;

  return (
    <div className="flex-1 px-4 py-4 sm:px-6 lg:px-8 space-y-3 max-w-[2200px] w-full mx-auto">
      <Link href="/dashboard/link-building/plans" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Backlinks plans
      </Link>
      <PlanTable
        plan={plan}
        canEdit={ctx.canManageTeam}
        members={members}
        subtitle={
          <>
            Counts links to{" "}
            <a href={plan.targetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-[#5B45E0] hover:underline dark:text-[#7B62FF]">{plan.targetUrl.replace(/^https?:\/\/(www\.)?/, "")}<ExternalLink className="size-3" /></a>
            {" "}with an exact keyword as link text · <CalendarDays className="inline size-3.5 align-[-2px]" /> {fmt(plan.startDate)} to {fmt(plan.endDate)} · {daysLeft < 0 ? "deadline passed" : daysLeft === 0 ? "deadline today" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`} · <b className="text-foreground">{plan.builtTowardPlan} of {plan.planned}</b> built ({pct}%){plan.extra ? ` · +${plan.extra} extra` : ""}
          </>
        }
        actions={ctx.canManageTeam ? (
          <>
            <PlanFormDialog projectId={ctx.activeProject.id} plan={{ id: plan.id, name: plan.name, targetUrl: plan.targetUrl, startDate: plan.startDate, endDate: plan.endDate }} />
            <DeletePlanButton projectId={ctx.activeProject.id} planId={plan.id} name={plan.name} />
          </>
        ) : null}
      />
    </div>
  );
}
