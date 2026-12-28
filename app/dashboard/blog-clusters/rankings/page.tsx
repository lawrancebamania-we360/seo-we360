import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireSection } from "@/lib/auth/get-user";
import { getBlogRankings } from "@/lib/data/blog-rankings";
import { PageHeader } from "@/components/dashboard/page-header";
import { EmptyProjectState } from "@/components/dashboard/empty-project";
import { BlogRankingsTable } from "@/components/sections/blog-clusters/blog-rankings-table";

export const metadata = { title: "Blog rankings" };
// Two Search Console reports per load (page totals + keyword positions).
export const maxDuration = 60;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Today in IST and the same day 3 months earlier (BC-13 default range). */
function defaultRange(): { start: string; end: string } {
  const end = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [y, m, d] = end.split("-").map(Number);
  const s = new Date(Date.UTC(y, m - 1 - 3, 1));
  const last = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, 0)).getUTCDate();
  s.setUTCDate(Math.min(d, last));
  return { start: s.toISOString().slice(0, 10), end };
}

export default async function BlogRankingsPage({ searchParams }: { searchParams: Promise<{ start?: string; end?: string }> }) {
  const ctx = await requireSection("sprint");
  if (!ctx.activeProject) return <EmptyProjectState canCreate={ctx.canManageProjects} />;
  const sp = await searchParams;
  const def = defaultRange();
  let start = sp.start && ISO.test(sp.start) ? sp.start : def.start;
  let end = sp.end && ISO.test(sp.end) ? sp.end : def.end;
  if (start > end) [start, end] = [end, start];

  const data = await getBlogRankings(ctx.activeProject.id, { start, end });

  return (
    <div className="flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-10 space-y-5 max-w-[1900px] w-full mx-auto">
      <Link href="/dashboard/blog-clusters" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Blog Clusters
      </Link>
      <PageHeader
        title="Blog rankings"
        description={`Every live blog and guide on the site (${data.rows.length}), with its Search Console numbers for the dates you pick. Click a column to sort. The last five columns are the team's notes and can be edited.`}
      />
      <BlogRankingsTable data={data} projectId={ctx.activeProject.id} defaultRange={def} />
    </div>
  );
}
