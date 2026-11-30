"use client";

// Team Targets: the two global filters (timeline + person). Both live in the URL
// so a view is shareable and the page stays a plain server render; every KPI,
// chart and table row responds to them.

import { useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";

const PERIODS: { key: string; label: string }[] = [
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "last_3_months", label: "Last 3 months" },
  { key: "this_quarter", label: "This quarter" },
  { key: "this_year", label: "This year" },
  { key: "custom", label: "Custom range" },
];

// TT-10: a Month picker - each month shows that month's targets (TT-9 versions).
const FIRST_MONTH = "2026-10"; // Team Targets started in Oct 2026
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function istMonthKey(offset = 0): string {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function monthBounds(key: string): { start: string; end: string } {
  const [y, m] = key.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${key}-01`, end: `${key}-${String(last).padStart(2, "0")}` };
}
function monthOptions(): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const lastKey = istMonthKey(1); // through next month, so next month's targets can be checked
  for (let k = FIRST_MONTH; k <= lastKey; ) {
    const [y, m] = k.split("-").map(Number);
    out.push({ value: k, label: `${MONTH_NAMES[m - 1]} ${y}` });
    const n = new Date(Date.UTC(y, m, 1));
    k = `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  return out.reverse(); // newest first
}
/** The month the current filter shows, if it is exactly one whole month. */
function selectedMonth(period: string, start: string, end: string): string {
  if (period === "this_month") return istMonthKey(0);
  if (period === "last_month") return istMonthKey(-1);
  if (period === "custom" && start && end && start.endsWith("-01")) {
    const key = start.slice(0, 7);
    if (monthBounds(key).end === end) return key;
  }
  return "";
}

export function DashboardFilters({
  period, start, end, person, people,
}: {
  period: string;
  start: string;
  end: string;
  person: string;
  people: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v) next.delete(k); else next.set(k, v);
    }
    startTransition(() => router.push(`${pathname}?${next.toString()}`));
  };

  const personItems = [{ value: "all", label: "Everyone" }, ...people.map((p) => ({ value: p.id, label: p.name }))];

  const months = monthOptions();
  const month = selectedMonth(period, start, end);
  const pickMonth = (key: string) => {
    if (key === istMonthKey(0)) return update({ period: "this_month", start: null, end: null });
    const { start: s0, end: e0 } = monthBounds(key);
    update({ period: "custom", start: s0, end: e0 });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Combobox
        items={months}
        value={month}
        onValueChange={pickMonth}
        placeholder="Month"
        searchPlaceholder="Search months"
        className="h-8 w-[130px]"
      />
      <Combobox
        items={PERIODS.map((p) => ({ value: p.key, label: p.label }))}
        value={period}
        onValueChange={(v) => update(v === "custom" ? { period: v } : { period: v, start: null, end: null })}
        placeholder="This month"
        className="h-8 w-[150px]"
      />
      {period === "custom" && (
        <>
          <Input type="date" value={start} onChange={(e) => update({ period: "custom", start: e.target.value })} className="h-8 w-36 text-xs" />
          <span className="text-xs text-muted-foreground">to</span>
          <Input type="date" value={end} onChange={(e) => update({ period: "custom", end: e.target.value })} className="h-8 w-36 text-xs" />
        </>
      )}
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
