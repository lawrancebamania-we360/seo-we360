import { requireSection } from "@/lib/auth/get-user";
import { getBlogClusters } from "@/lib/data/blog-clusters";
import { getTeamMembers } from "@/lib/data/tasks";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyProjectState } from "@/components/dashboard/empty-project";
import { NewClusterButton } from "@/components/sections/blog-clusters/new-cluster-button";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ExportButton } from "@/components/sections/blog-clusters/export-button";
import { ClusterList } from "@/components/sections/blog-clusters/cluster-list";

export const metadata = { title: "Blog Clusters" };

export default async function BlogClustersPage() {
  const ctx = await requireSection("sprint");
  if (!ctx.activeProject) return <EmptyProjectState canCreate={ctx.canManageProjects} />;

  const [clusters, members] = await Promise.all([
    getBlogClusters(ctx.activeProject.id),
    getTeamMembers(),
  ]);

  return (
    <div className="flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-10 space-y-5 max-w-[1800px] w-full mx-auto">
      <PageHeader
        title="Blog Clusters"
        description="Planned content grouped by topic — paste in a cluster from your planning sheet, then assign posts to writers to turn them into real Sprint tasks."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportButton href="/api/blog-clusters/export" label="Export all" />
            <Link href="/dashboard/blog-clusters/rankings" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}>
              <BarChart3 className="size-3.5" /> Rankings
            </Link>
            {ctx.canManageTeam && <NewClusterButton projectId={ctx.activeProject.id} />}
          </div>
        }
      />

      <ClusterList clusters={clusters} projectId={ctx.activeProject.id} members={members} canManage={ctx.canManageTeam} />
    </div>
  );
}
