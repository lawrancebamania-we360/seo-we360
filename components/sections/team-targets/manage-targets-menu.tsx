"use client";

// Team Targets: admin-only "Manage targets" (TT-27). One dialog for the month
// on the board: pick a person on the left, see their targets on the right (the
// ones they own, then the ones they co-own) and add / edit / remove them. A
// change applies from this month on; earlier months keep their numbers (see
// saveTeamTarget). "Set up <next month>" copies this month's list into the next
// one so it can be edited before it starts. The child dialogs are rendered
// inside this one so Base UI treats them as nested.

import { useMemo, useState } from "react";
import { CalendarPlus, FileUp, Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatDay } from "@/lib/format-datetime";
import { FREQUENCY_LABEL, type ManageTarget } from "@/lib/team-targets/types";
import { addMonths, monthBounds, monthLabel } from "@/lib/team-targets/period";
import { RemoveTargetDialog, TargetFormDialog, type MemberOption } from "@/components/sections/team-targets/target-form-dialog";
import { ImportTargetsDialog } from "@/components/sections/team-targets/import-targets-dialog";
import { NextMonthDialog } from "@/components/sections/team-targets/next-month-dialog";

type Child =
  | { kind: "add" } | { kind: "edit"; t: ManageTarget } | { kind: "remove"; t: ManageTarget }
  | { kind: "next" } | { kind: "import" } | null;

/** Versions in effect at any point in the month. */
export function targetsInMonth(targets: ManageTarget[], month: string): ManageTarget[] {
  const { start, end } = monthBounds(month);
  return targets.filter((t) => (!t.effectiveFrom || t.effectiveFrom <= end) && (!t.effectiveTo || t.effectiveTo >= start));
}

export function ManageTargetsMenu({ projectId, members, month, targets }: {
  projectId: string; members: MemberOption[]; month: string; targets: ManageTarget[];
}) {
  const [open, setOpen] = useState(false);
  const [child, setChild] = useState<Child>(null);
  const monthTargets = useMemo(() => targetsInMonth(targets, month), [targets, month]);

  const people = useMemo(() => {
    const owned = new Map<string, number>();
    for (const t of monthTargets) if (t.ownerId) owned.set(t.ownerId, (owned.get(t.ownerId) ?? 0) + 1);
    return members
      .map((m) => ({ ...m, count: owned.get(m.id) ?? 0 }))
      .sort((a, b) => (b.count > 0 ? 1 : 0) - (a.count > 0 ? 1 : 0) || a.name.localeCompare(b.name));
  }, [members, monthTargets]);
  const [personId, setPersonId] = useState<string>("");
  const selected = personId || people.find((p) => p.count > 0)?.id || people[0]?.id || "";
  const person = people.find((p) => p.id === selected);

  const owned = monthTargets.filter((t) => t.ownerId === selected).sort((a, b) => a.task.localeCompare(b.task));
  const coOwned = monthTargets.filter((t) => t.ownerId !== selected && (t.coOwnerId === selected || t.coOwner2Id === selected))
    .sort((a, b) => a.task.localeCompare(b.task));
  const next = addMonths(month, 1);
  const close = () => setChild(null);

  return (
    <>
      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOpen(true)}>
        <Settings2 className="size-3.5" /> Manage targets
      </Button>
      <Dialog open={open} onOpenChange={(v) => { if (!v && !child) setOpen(false); }}>
        <DialogContent className="max-h-[88vh] gap-3 overflow-hidden sm:max-w-[1000px]">
          <DialogHeader>
            <DialogTitle>Manage targets · {monthLabel(month)}</DialogTitle>
            <DialogDescription>
              Each person&apos;s targets for {monthLabel(month)}. Adding, editing or removing applies from {monthLabel(month)} on; earlier months keep their targets and numbers.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="brand" className="gap-1.5" onClick={() => setChild({ kind: "next" })}>
              <CalendarPlus className="size-3.5" /> Add {monthLabel(next)} targets
            </Button>
            <Button size="sm" variant="ghost" className="gap-1.5 text-muted-foreground" onClick={() => setChild({ kind: "import" })}>
              <FileUp className="size-3.5" /> Import from sheet
            </Button>
          </div>

          <div className="grid min-h-0 grid-cols-[200px_1fr] gap-3 overflow-hidden" style={{ height: "min(62vh, 620px)" }}>
            <ul className="min-h-0 space-y-0.5 overflow-y-auto rounded-lg border border-border p-1">
              {people.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => setPersonId(p.id)} aria-pressed={p.id === selected}
                    className={cn("flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px]",
                      p.id === selected ? "bg-[#5B45E0]/10 font-semibold text-[#5B45E0] dark:text-[#7B62FF]" : "hover:bg-muted",
                      p.count === 0 && p.id !== selected && "text-muted-foreground")}>
                    <span className="truncate">{p.name}</span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums">{p.count}</span>
                  </button>
                </li>
              ))}
            </ul>

            <div className="min-h-0 overflow-y-auto rounded-lg border border-border">
              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-background px-3 py-2">
                <div className="text-sm font-semibold text-foreground">
                  {person?.name ?? "Pick a person"} <span className="font-normal text-muted-foreground">· {owned.length} target{owned.length === 1 ? "" : "s"}</span>
                </div>
                {person && (
                  <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setChild({ kind: "add" })}>
                    <Plus className="size-3.5" /> Add target
                  </Button>
                )}
              </div>
              {owned.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-muted-foreground">No targets for {person?.name.split(" ")[0] ?? "this person"} in {monthLabel(month)}.</p>
              ) : (
                <TargetList rows={owned} month={month} onEdit={(t) => setChild({ kind: "edit", t })} onRemove={(t) => setChild({ kind: "remove", t })} />
              )}
              {coOwned.length > 0 && (
                <>
                  <div className="border-y border-border bg-muted/30 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Co-owner on {coOwned.length}
                  </div>
                  <TargetList rows={coOwned} month={month} coOwner onEdit={(t) => setChild({ kind: "edit", t })} onRemove={(t) => setChild({ kind: "remove", t })} />
                </>
              )}
            </div>
          </div>

          {child?.kind === "add" && <TargetFormDialog projectId={projectId} members={members} month={month} defaultOwnerId={selected} onClose={close} />}
          {child?.kind === "edit" && <TargetFormDialog projectId={projectId} members={members} month={month} target={child.t} onClose={close} />}
          {child?.kind === "remove" && <RemoveTargetDialog projectId={projectId} month={month} row={child.t} onClose={close} />}
          {child?.kind === "import" && <ImportTargetsDialog projectId={projectId} members={members} month={month} onClose={close} />}
          {child?.kind === "next" && <NextMonthDialog projectId={projectId} month={month} targets={targets} onClose={close} onDone={() => { close(); setOpen(false); }} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function rangeNote(t: ManageTarget, month: string): string | null {
  const { start, end } = monthBounds(month);
  if (t.effectiveFrom && t.effectiveFrom > start) return `from ${formatDay(t.effectiveFrom)}`;
  if (t.effectiveTo && t.effectiveTo < end) return `until ${formatDay(t.effectiveTo)}`;
  if (t.effectiveTo && t.effectiveTo === end) return `ends ${formatDay(t.effectiveTo)}`;
  return null;
}

function TargetList({ rows, month, coOwner, onEdit, onRemove }: {
  rows: ManageTarget[]; month: string; coOwner?: boolean;
  onEdit: (t: ManageTarget) => void; onRemove: (t: ManageTarget) => void;
}) {
  return (
    <ul className="divide-y divide-border/60">
      {rows.map((t) => {
        const others = [coOwner ? t.ownerName : null, t.coOwnerName, t.coOwner2Name].filter(Boolean);
        const note = rangeNote(t, month);
        return (
          <li key={t.id} className="flex items-start justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[13px] font-medium text-foreground">{t.task}</span>
                {coOwner && <span className="rounded-full border border-border bg-muted/50 px-1.5 text-[10px] font-semibold text-muted-foreground">Co-owner</span>}
              </div>
              <div className="text-[11.5px] text-muted-foreground">
                <span className="font-mono text-foreground">{t.target.toLocaleString()}</span>{" "}
                {t.oneTime ? (t.dueDate ? `by ${formatDay(t.dueDate)}` : "one-time") : FREQUENCY_LABEL[t.frequency]}
                {others.length > 0 && <> · {coOwner ? `owner ${t.ownerName ?? "—"}` : `with ${others.join(", ")}`}</>}
                {note && <> · {note}</>}
              </div>
              {t.detail && <div className="truncate text-[11px] text-muted-foreground/80" title={t.detail}>{t.detail}</div>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${t.task}`} title="Edit" onClick={() => onEdit(t)}><Pencil className="size-3.5" /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${t.task}`} title="Remove" onClick={() => onRemove(t)} className="text-muted-foreground hover:text-error-600"><Trash2 className="size-3.5" /></Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
