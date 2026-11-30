"use client";

// Team Targets: the two global filters - the month (TT-26: the board is always
// one whole month) and the person. Both live in the URL so a view is shareable
// and the page stays a plain server render; every KPI, chart and row follows them.

import { useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Combobox } from "@/components/ui/combobox";
import { addMonths, currentMonthKey, monthLabel } from "@/lib/team-targets/period";

const FIRST_MONTH = "2026-10"; // Team Targets started in Oct 2026

/** Oct 2026 through next month (so next month's targets can be checked), newest first. */
function monthOptions(): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const last = addMonths(currentMonthKey(), 1);
  for (let k = FIRST_MONTH; k <= last; k = addMonths(k, 1)) out.push({ value: k, label: monthLabel(k) });
  return out.reverse();
}

export function DashboardFilters({
  month, person, people,
}: {
  month: string;
  person: string;
  people: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    // Old links carried period/start/end; the month replaces them.
    for (const k of ["period", "start", "end"]) next.delete(k);
    for (const [k, v] of Object.entries(patch)) {
      if (!v) next.delete(k); else next.set(k, v);
    }
    const qs = next.toString();
    startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname));
  };

  const personItems = [{ value: "all", label: "Everyone" }, ...people.map((p) => ({ value: p.id, label: p.name }))];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Combobox
        items={monthOptions()}
        value={month}
        onValueChange={(k) => update({ month: k === currentMonthKey() ? null : k })}
        placeholder="Month"
        searchPlaceholder="Search months"
        className="h-8 w-[130px]"
      />
      <Combobox
        items={personItems}
        value={person || "all"}
        onValueChange={(v) => update({ person: v === "all" ? null : v })}
        placeholder="Everyone"
        searchPlaceholder="Search people"
        className="h-8 w-[160px]"
      />
      {pending && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
    </div>
  );
}
