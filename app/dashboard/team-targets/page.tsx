import { getUserContext } from "@/lib/auth/get-user";
import { getTeamTargetsDashboard, getLoggableTargets, getManageTargets } from "@/lib/data/team-targets";
import { getTeamMembers } from "@/lib/data/tasks";
import { MIGRATION_NOTICE } from "@/lib/team-targets/db";
import { monthFromParams, monthPeriod, isBehindStatus } from "@/lib/team-targets/period";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyProjectState } from "@/components/dashboard/empty-project";
import { Card } from "@/components/ui/card";
import { DashboardFilters } from "@/components/sections/team-targets/dashboard-filters";
import { KpiTiles } from "@/components/sections/team-targets/kpi-tiles";
import { CompletionByPersonChart } from "@/components/sections/team-targets/completion-by-person-chart";
import { BurnupChart } from "@/components/sections/team-targets/burnup-chart";
import { TargetsTable } from "@/components/sections/team-targets/targets-table";
import { AddLogDialog } from "@/components/sections/team-targets/add-log-dialog";
import { ManageTargetsMenu } from "@/components/sections/team-targets/manage-targets-menu";
import { VerificationFloater } from "@/components/sections/team-targets/verification-floater";

export const metadata = { title: "Team Targets" };

export default async function TeamTargetsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; period?: string; start?: string; end?: string; person?: string }>;
}) {
  const ctx = await getUserContext();
  if (!ctx.activeProject) return <EmptyProjectState canCreate={ctx.canManageProjects} />;
  const project = ctx.activeProject;
  const isAdmin = ctx.canManageTeam;
  const isOwner = ctx.profile.role === "super_admin";

  const sp = await searchParams;
  // TT-26: always one whole month (old period/start/end links map to their month).
  const month = monthFromParams(sp);
  const period = monthPeriod(month);
  const person = sp.person && sp.person !== "all" ? sp.person : null;

  const [dashboard, loggable, members, manageTargets] = await Promise.all([
    getTeamTargetsDashboard(project.id, period, new Date(), person),
    getLoggableTargets(project.id, ctx.userId, isAdmin),
    getTeamMembers(),
    isAdmin ? getManageTargets(project.id) : Promise.resolve([]),
  ]);
  const memberOptions = members.map((m) => ({ id: m.id, name: m.name }));

  const behindNames = dashboard.targets.filter((t) => isBehindStatus(t.status)).map((t) => t.task);
  const openCount = dashboard.targets.filter((t) => t.remaining > 0).length;
  const burnTitle = `Progress · ${period.label}`;

  return (
    <div className="flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-10 space-y-5 max-w-[1800px] w-full mx-auto">
      <PageHeader
        title="Team Targets"
        description="What each person owns, and how much is done this period. Log your work and it counts straight away; work added on Backlinks, Backlink Submissions, Reddit Citations, Influencer Collabs and Blog Clusters counts on its own."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DashboardFilters month={month} person={person ?? "all"} people={memberOptions} />
            {dashboard.ready && <AddLogDialog projectId={project.id} targets={loggable} currentUserId={ctx.userId} />}
            {dashboard.ready && isAdmin && <ManageTargetsMenu projectId={project.id} members={memberOptions} month={month} targets={manageTargets} />}
          </div>
        }
      />

      {!dashboard.ready ? (
        <Card className="border-dashed p-10 text-center text-sm text-muted-foreground">{MIGRATION_NOTICE}</Card>
      ) : dashboard.targets.length === 0 ? (
        <Card className="border-dashed p-10 text-center text-sm text-muted-foreground">
          No targets {person ? "for this person" : "yet"}. {isAdmin ? "Use Manage targets to add or import them." : "An admin will set them up."}
        </Card>
      ) : (
        <>
          <KpiTiles totals={dashboard.totals} ended={dashboard.ended} openCount={openCount} behindNames={behindNames} />
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5"><CompletionByPersonChart people={dashboard.people} /></div>
            <div className="lg:col-span-7"><BurnupChart points={dashboard.burnup} title={burnTitle} /></div>
          </div>
          <TargetsTable targets={dashboard.targets} projectId={project.id} isAdmin={isAdmin} isOwner={isOwner} currentUserId={ctx.userId} ended={dashboard.ended} />
        </>
      )}

      <VerificationFloater />
    </div>
  );
}
