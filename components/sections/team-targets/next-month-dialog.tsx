"use client";

// Team Targets (TT-27): set up next month's targets. "Import from <this month>"
// lists every target in effect on this month's last day, ready to edit - keep
// or drop each one, change the goal, cadence, name or due date. "Start empty"
// drops them all, so next month starts blank and targets are added per person.
// Nothing changes until "Save". Earlier months are never touched (see
// copyTargetsToNextMonth).

import { useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { safely } from "@/lib/team-targets/safely";
import { copyTargetsToNextMonth } from "@/lib/actions/team-targets";
import { addMonths, currentMonthKey, monthBounds, monthLabel } from "@/lib/team-targets/period";
import type { ManageTarget, TargetFrequency } from "@/lib/team-targets/types";

type Cadence = TargetFrequency | "one_time";
interface Row {
  t: ManageTarget; keep: boolean; task: string; goal: string; cadence: Cadence; due: string;
  /** Another version with this task + owner already runs next month. */
  alreadySet: boolean;
  /** It was set to end this month, so it starts unticked. */
  endsNow: boolean;
}
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function NextMonthDialog({ projectId, month, targets, onClose, onDone }: {
  projectId: string; month: string; targets: ManageTarget[]; onClose: () => void; onDone: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const next = addMonths(month, 1);
  const monthEnd = monthBounds(month).end;
  const nextStart = monthBounds(next).start;
  const nextEnd = monthBounds(next).end;

  // Built once when the dialog opens.
  const [rows, setRows] = useState<Row[]>(() => {
    const source = targets.filter((t) => (!t.effectiveFrom || t.effectiveFrom <= monthEnd) && (!t.effectiveTo || t.effectiveTo >= monthEnd));
    const nextKeys = new Set(targets
      .filter((t) => (!t.effectiveTo || t.effectiveTo >= nextStart) && t.effectiveFrom && t.effectiveFrom >= nextStart)
      .map((t) => `${norm(t.task)}|${t.ownerId}`));
    return source
      .map((t) => {
        const alreadySet = nextKeys.has(`${norm(t.task)}|${t.ownerId}`);
        const endsNow = !!t.effectiveTo && t.effectiveTo <= monthEnd;
        return {
          t, alreadySet, endsNow, keep: !alreadySet && !t.oneTime && !endsNow, task: t.task, goal: String(t.target),
          cadence: (t.oneTime ? "one_time" : t.frequency) as Cadence, due: t.oneTime ? nextEnd : "",
        };
      })
      .sort((a, b) => (a.t.ownerName ?? "~").localeCompare(b.t.ownerName ?? "~") || a.t.task.localeCompare(b.t.task));
  });

  const [mode, setMode] = useState<"import" | "empty">("import");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (id: string, change: Partial<Row>) => setRows((p) => p.map((r) => (r.t.id === id ? { ...r, ...change } : r)));

  const editable = rows.filter((r) => !r.alreadySet);
  const kept = mode === "import" ? editable.filter((r) => r.keep) : [];
  const invalid = kept.filter((r) => !r.task.trim() || !/^\d+$/.test(r.goal.trim()) || Number(r.goal) < 1 || (r.cadence === "one_time" && !r.due));

  const save = async () => {
    if (busy || invalid.length) return;
    setBusy(true); setError(null);
    const r = await safely(copyTargetsToNextMonth({
      project_id: projectId, month,
      rows: editable.map((row) => {
        const keep = mode === "import" && row.keep;
        return {
          source_id: row.t.id, keep,
          task: keep ? row.task.trim() : row.t.task,
          target: keep ? Number(row.goal.trim()) : row.t.target,
          frequency: keep && row.cadence !== "one_time" ? row.cadence : row.t.frequency,
          one_time: keep ? row.cadence === "one_time" : row.t.oneTime,
          due_date: keep && row.cadence === "one_time" ? row.due : row.t.dueDate,
          detail: row.t.detail,
        };
      }),
    }));
    setBusy(false);
    if (!r.ok) { setError(r.error ?? "Could not set up next month."); return; }
    const parts = [
      r.carried ? `${r.carried} carried over` : null, r.changed ? `${r.changed} changed` : null,
      r.added ? `${r.added} copied` : null, r.dropped ? `${r.dropped} dropped` : null, r.skipped ? `${r.skipped} skipped` : null,
    ].filter(Boolean);
    toast.success(`${monthLabel(next)} targets set: ${parts.join(", ") || "nothing changed"}.`);
    const qs = new URLSearchParams(searchParams.toString());
    for (const k of ["period", "start", "end"]) qs.delete(k);
    if (next === currentMonthKey()) qs.delete("month"); else qs.set("month", next);
    onDone();
    router.push(qs.toString() ? `${pathname}?${qs}` : pathname);
    router.refresh();
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
      <DialogContent className="max-h-[88vh] gap-3 overflow-hidden sm:max-w-[920px]">
        <DialogHeader>
          <DialogTitle>Add {monthLabel(next)} targets</DialogTitle>
          <DialogDescription>
            Start from {monthLabel(month)}&apos;s targets and edit them, or start empty and add each person&apos;s targets yourself. {monthLabel(month)} and earlier keep their numbers.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-2">
          {([["import", `Import from ${monthLabel(month)}`], ["empty", "Start empty"]] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setMode(k)} aria-pressed={mode === k}
              className={cn("rounded-md border px-3 py-1.5 text-[13px] font-medium",
                mode === k ? "border-[#5B45E0]/40 bg-[#5B45E0]/10 text-[#5B45E0] dark:text-[#7B62FF]" : "border-border text-muted-foreground hover:bg-muted")}>
              {label}
            </button>
          ))}
        </div>

        {mode === "empty" ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {editable.length} target{editable.length === 1 ? "" : "s"} from {monthLabel(month)} will stop at the end of {monthLabel(month)}, so {monthLabel(next)} starts blank.
            Then add each person&apos;s targets from Manage targets in {monthLabel(next)}.
          </p>
        ) : (
          <div className="min-h-0 overflow-auto rounded-md border border-border" style={{ maxHeight: "min(56vh, 560px)" }}>
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted/80 text-[11px] uppercase tracking-wider text-muted-foreground backdrop-blur">
                <tr>
                  <th className="w-10 px-2 py-2 text-left font-semibold">Keep</th>
                  <th className="px-2 py-2 text-left font-semibold">Task</th>
                  <th className="w-20 px-2 py-2 text-left font-semibold">Goal</th>
                  <th className="w-32 px-2 py-2 text-left font-semibold">How often</th>
                  <th className="w-36 px-2 py-2 text-left font-semibold">Due</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const header = i === 0 || rows[i - 1].t.ownerName !== r.t.ownerName;
                  const off = r.alreadySet || !r.keep;
                  return (
                    <FragmentRows key={r.t.id} header={header ? (r.t.ownerName ?? "No owner") : null}>
                      <tr className={cn("border-t border-border/50", off && "opacity-50")}>
                        <td className="px-2 py-1.5">
                          <Checkbox checked={r.keep && !r.alreadySet} disabled={r.alreadySet} onCheckedChange={(v) => patch(r.t.id, { keep: !!v })} aria-label={`Keep ${r.t.task}`} />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input value={r.task} onChange={(e) => patch(r.t.id, { task: e.target.value })} disabled={off} className="h-7 text-[13px]" maxLength={200} />
                          {r.alreadySet ? <div className="pt-0.5 text-[11px] text-muted-foreground">Already set for {monthLabel(next)}</div>
                            : r.endsNow && <div className="pt-0.5 text-[11px] text-muted-foreground">Set to end in {monthLabel(month)}; tick to copy it</div>}
                        </td>
                        <td className="px-2 py-1.5">
                          <Input type="number" inputMode="numeric" min={1} step={1} value={r.goal} onChange={(e) => patch(r.t.id, { goal: e.target.value })} disabled={off} className="h-7 text-[13px]" />
                        </td>
                        <td className="px-2 py-1.5">
                          <select value={r.cadence} disabled={off} onChange={(e) => patch(r.t.id, { cadence: e.target.value as Cadence, due: e.target.value === "one_time" && !r.due ? nextEnd : r.due })}
                            className="h-7 w-full rounded-md border border-input bg-transparent px-1.5 text-[13px] disabled:opacity-60">
                            <option value="daily">Per day</option>
                            <option value="weekly">Per week</option>
                            <option value="monthly">Per month</option>
                            <option value="one_time">One-time</option>
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          {r.cadence === "one_time" ? (
                            <Input type="date" value={r.due} min={nextStart} onChange={(e) => patch(r.t.id, { due: e.target.value })} disabled={off} className="h-7 text-[13px]" />
                          ) : <span className="text-[11px] text-muted-foreground">—</span>}
                        </td>
                      </tr>
                    </FragmentRows>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No targets in {monthLabel(month)} to import.</p>}
          </div>
        )}

        {mode === "import" && <p className="text-[11px] text-muted-foreground">Ticked targets carry into {monthLabel(next)} as edited. One-time targets and ones set to end in {monthLabel(month)} start unticked; tick one to copy it (one-time targets need a new due date).</p>}
        {invalid.length > 0 && <p className="text-xs text-warning-700 dark:text-warning-400">{invalid.length} kept row{invalid.length === 1 ? " needs" : "s need"} a name, a goal of 1 or more, and a due date for one-time targets.</p>}
        {error && <p className="text-xs text-error-600">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="brand" onClick={save} disabled={busy || invalid.length > 0} className="gap-1.5">
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            {mode === "import" ? `Save ${kept.length} for ${monthLabel(next)}` : `Start ${monthLabel(next)} empty`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FragmentRows({ header, children }: { header: string | null; children: React.ReactNode }) {
  return (
    <>
      {header && (
        <tr className="bg-muted/30">
          <td colSpan={5} className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{header}</td>
        </tr>
      )}
      {children}
    </>
  );
}
