"use client";

// Team Targets: "Log a task" - pick the person, then tick one or more of their
// tasks (TT-28: owned + co-owned), and log one link (or a quantity for the count
// tasks) against each. A "Bulk import" link inside pastes many rows and shows a
// review step before saving.

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { safely } from "@/lib/team-targets/safely";
import {
  addTeamTargetLog, commitTeamLogsImport, previewTeamLogsImport,
  type LogTargetOption, type PreviewLogRow,
} from "@/lib/actions/team-targets";
import { dispatchVerify } from "@/components/sections/team-targets/verification-floater";
import type { LoggableTarget } from "@/lib/team-targets/types";

type View = "form" | "paste" | "review";
interface ReviewRow extends PreviewLogRow { skip: boolean }
const todayLocal = () => new Date().toLocaleDateString("en-CA");

export function AddLogDialog({
  projectId, targets, defaultTargetId, triggerLabel = "Log a task", triggerVariant = "brand", triggerClassName, currentUserId,
}: {
  projectId: string;
  targets: LoggableTarget[];
  /** Preselects this person when they have tasks (people logging their own work). */
  currentUserId?: string;
  /** Preselect this target (used when opened from a target's drawer). */
  defaultTargetId?: string;
  triggerLabel?: string;
  triggerVariant?: "brand" | "outline";
  triggerClassName?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // TT-28: everyone who owns or co-owns a loggable task, and each one's tasks.
  const people = useMemo(() => {
    const names = new Map<string, string>();
    for (const t of targets) {
      if (t.ownerId) names.set(t.ownerId, t.ownerName ?? "Someone");
      for (const c of t.coOwners ?? []) names.set(c.id, c.name);
    }
    return [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [targets]);
  const defaultPerson = () => {
    const d = defaultTargetId ? targets.find((t) => t.id === defaultTargetId) : undefined;
    if (d?.ownerId) return d.ownerId;
    if (currentUserId && people.some((p) => p.id === currentUserId)) return currentUserId;
    return people.length === 1 ? people[0].id : "";
  };

  // single form
  const [personId, setPersonId] = useState(defaultPerson);
  const [picked, setPicked] = useState<string[]>(defaultTargetId ? [defaultTargetId] : []);
  const [failures, setFailures] = useState<{ task: string; error: string }[]>([]);
  const [date, setDate] = useState(todayLocal());
  const [link, setLink] = useState("");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");

  // bulk
  const [text, setText] = useState("");
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [options, setOptions] = useState<LogTargetOption[]>([]);

  // Untagged tasks have no owner info (older callers): list them for everyone.
  const personTasks = useMemo(() => {
    const own = targets.filter((t) => !t.ownerId || t.ownerId === personId).sort((a, b) => a.task.localeCompare(b.task));
    const co = targets.filter((t) => t.ownerId && t.ownerId !== personId && (t.coOwners ?? []).some((c) => c.id === personId))
      .sort((a, b) => a.task.localeCompare(b.task));
    return [...own.map((t) => ({ t, co: false })), ...co.map((t) => ({ t, co: true }))];
  }, [targets, personId]);
  const selectedTargets = targets.filter((t) => picked.includes(t.id));
  const hasLink = selectedTargets.some((t) => t.logMode !== "count");
  // TT-30: the link is only required when a ticked link task needs one.
  const needsLink = selectedTargets.some((t) => t.logMode !== "count" && !t.linkOptional);
  const hasCount = selectedTargets.some((t) => t.logMode === "count");
  const personItems = people.map((p) => ({ value: p.id, label: p.name }));
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...new Set([...p, id])] : p.filter((x) => x !== id)));

  const reset = () => {
    setView("form"); setError(null); setPersonId(defaultPerson()); setPicked(defaultTargetId ? [defaultTargetId] : []); setFailures([]); setDate(todayLocal());
    setLink(""); setQuantity(""); setNote(""); setText(""); setRows([]); setOptions([]);
  };
  const allowBulk = targets.length > 1;  // bulk is pointless when logging one known target
  const close = () => { if (!busy) { setOpen(false); reset(); } };

  const formValid = picked.length > 0 && date
    && (!hasCount || (/^\d+$/.test(quantity.trim()) && Number(quantity) > 0))
    && (!needsLink || link.trim().length > 0);

  // One log per ticked task, same link / date / note. Tasks that fail stay
  // ticked with their reason; the rest are done.
  const submitOne = async () => {
    if (!formValid || busy) return;
    setBusy(true); setError(null); setFailures([]);
    const failed: { id: string; task: string; error: string }[] = [];
    let done = 0;
    for (const t of selectedTargets) {
      const isCount = t.logMode === "count";
      const r = await safely(addTeamTargetLog({
        project_id: projectId, target_id: t.id, log_date: date,
        link: link.trim() || undefined,
        quantity: isCount ? Number(quantity.trim()) : undefined,
        note: note.trim() || undefined,
      }));
      if (r.ok) {
        done++;
        if (r.checkable && r.logId) dispatchVerify({ projectId, logIds: [r.logId] });
      } else failed.push({ id: t.id, task: t.task, error: r.error ?? "Could not save that." });
    }
    setBusy(false);
    if (done) router.refresh();
    if (failed.length) {
      setPicked(failed.map((f) => f.id));
      setFailures(failed);
      if (done) toast.success(`Logged to ${done} task${done === 1 ? "" : "s"}.`);
      return;
    }
    toast.success(done === 1 ? "Logged." : `Logged to ${done} tasks.`);
    setOpen(false); reset();
  };

  const runPreview = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setError(null);
    const r = await safely(previewTeamLogsImport({ project_id: projectId, pasted_text: text }));
    setBusy(false);
    if (!r.ok || !r.rows) { setError(r.error ?? "Could not read that paste."); return; }
    setOptions(r.options ?? []);
    setRows(r.rows.map((row) => ({ ...row, skip: false })));
    setView("review");
  };

  const importable = rows.filter((r) => !r.skip && r.targetId);
  const commit = async () => {
    if (!importable.length || busy) return;
    setBusy(true); setError(null);
    const r = await safely(commitTeamLogsImport({
      project_id: projectId,
      rows: importable.map((row) => ({ target_id: row.targetId!, log_date: row.date, link: row.link, note: row.note || undefined })),
    }));
    setBusy(false);
    if (!r.ok) { setError(r.error ?? "Could not import those."); return; }
    if (r.logIds?.length) dispatchVerify({ projectId, logIds: r.logIds });
    toast.success(`Imported ${r.created ?? 0}${r.skipped ? `, ${r.skipped} skipped` : ""}. Checking links now.`);
    setOpen(false); reset(); router.refresh();
  };

  const patch = (tempId: string, change: Partial<ReviewRow>) => setRows((p) => p.map((r) => (r.tempId === tempId ? { ...r, ...change } : r)));

  return (
    <>
      <Button size="sm" variant={triggerVariant} className={`gap-1.5 ${triggerClassName ?? ""}`} onClick={() => setOpen(true)} disabled={!targets.length}>
        <Plus className="size-3.5" /> {triggerLabel}
      </Button>
      <Dialog open={open} onOpenChange={(v) => { if (!v) close(); else setOpen(true); }}>
        <DialogContent className={view === "review" ? "sm:max-w-[760px]" : "sm:max-w-[460px]"}>
          {view === "form" && (
            <>
              <DialogHeader>
                <DialogTitle>Log what you did</DialogTitle>
                <DialogDescription>Pick the person, tick the tasks this work counts for, and paste the link. It counts on each task you tick.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                {people.length > 1 && (
                  <Field label="Person">
                    <Combobox items={personItems} value={personId} onValueChange={(v) => { setPersonId(v); setPicked([]); setFailures([]); setError(null); }}
                      placeholder="Pick a person" searchPlaceholder="Search people" className="h-9 w-full" />
                  </Field>
                )}
                {(personId || people.length <= 1) && (
                  <Field label={`Tasks${picked.length ? ` · ${picked.length} picked` : ""}`}>
                    {personTasks.length === 0 ? (
                      <p className="rounded-md border border-dashed border-border px-3 py-3 text-center text-xs text-muted-foreground">No tasks to log for this person right now.</p>
                    ) : (
                      <ul className="max-h-[220px] divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
                        {personTasks.map(({ t, co }) => {
                          const on = picked.includes(t.id);
                          return (
                            <li key={t.id}>
                              <label className={cn("flex cursor-pointer items-center gap-2.5 px-2.5 py-2 text-[13px] hover:bg-muted/50", on && "bg-[#5B45E0]/5")}>
                                <Checkbox checked={on} onCheckedChange={(v) => { toggle(t.id, !!v); setError(null); }} />
                                <span className="min-w-0 flex-1 truncate text-foreground" title={t.task}>{t.task}</span>
                                {co && <span className="shrink-0 rounded-full border border-border bg-muted/50 px-1.5 text-[10px] font-semibold text-muted-foreground" title={`Owned by ${t.ownerName ?? "someone else"}`}>Co-owner{t.ownerName ? ` · ${t.ownerName.split(" ")[0]}` : ""}</span>}
                                {t.logMode === "count" && <span className="shrink-0 text-[10.5px] text-muted-foreground">count</span>}
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </Field>
                )}
                <Field label="Date">
                  <Input type="date" max={todayLocal()} value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
                </Field>
                {hasCount && (
                  <Field label={hasLink ? "How many (for the count tasks)" : "How many"}>
                    <Input type="number" inputMode="numeric" min={1} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="e.g. 120" className="h-9" />
                  </Field>
                )}
                <Field label={needsLink ? "Link" : hasLink ? "Link (optional)" : "Proof link (optional)"}>
                  <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder={hasLink ? "https://..." : "Sheet or folder link"} className="h-9" />
                </Field>
                <Field label="Note (optional)">
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
                </Field>
                <p className="text-[11px] text-muted-foreground">Counts toward each ticked task as soon as you log it.</p>
                {failures.length > 0 && (
                  <ul className="space-y-0.5 text-xs text-error-600">
                    {failures.map((f) => <li key={f.task}><span className="font-medium">{f.task}:</span> {f.error}</li>)}
                  </ul>
                )}
                {error && <p className="text-xs text-error-600">{error}</p>}
              </div>
              <DialogFooter className={allowBulk ? "sm:justify-between" : undefined}>
                {allowBulk && <button type="button" onClick={() => { setView("paste"); setError(null); }} className="text-xs font-medium text-muted-foreground hover:text-foreground">Bulk import</button>}
                <div className="flex items-center gap-2">
                  <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
                  <Button variant="brand" onClick={submitOne} disabled={!formValid || busy} className="gap-1.5">
                    {busy && <Loader2 className="size-3.5 animate-spin" />} {picked.length > 1 ? `Log to ${picked.length} tasks` : "Log"}
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}

          {view === "paste" && (
            <>
              <DialogHeader>
                <DialogTitle>Bulk import</DialogTitle>
                <DialogDescription>Paste rows from your sheet. Columns: Task, Date, Link, Note. The header row is optional. You review before anything is saved.</DialogDescription>
              </DialogHeader>
              <Textarea autoFocus rows={10} value={text} onChange={(e) => setText(e.target.value)}
                placeholder={"Task\tDate\tLink\tNote\nListicles\t19-10-2026\thttps://...\t"} className="font-mono text-xs" />
              {error && <p className="text-xs text-error-600">{error}</p>}
              <DialogFooter className="sm:justify-between">
                <button type="button" onClick={() => { setView("form"); setError(null); }} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Back</button>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
                  <Button variant="brand" onClick={runPreview} disabled={!text.trim() || busy} className="gap-1.5">{busy && <Loader2 className="size-3.5 animate-spin" />} Review</Button>
                </div>
              </DialogFooter>
            </>
          )}

          {view === "review" && (
            <>
              <DialogHeader>
                <DialogTitle>Check each row before importing</DialogTitle>
                <DialogDescription>{rows.length} row{rows.length === 1 ? "" : "s"} read. Confirm the task for each; a row with no task is left out.</DialogDescription>
              </DialogHeader>
              <div className="max-h-[380px] overflow-auto rounded-md border border-border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-2 py-2 text-left font-semibold">Task</th>
                      <th className="px-2 py-2 text-left font-semibold">Date</th>
                      <th className="px-2 py-2 text-left font-semibold">Link</th>
                      <th className="px-2 py-2 text-left font-semibold">Skip</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {rows.map((row) => (
                      <tr key={row.tempId} className={row.skip ? "opacity-45" : undefined}>
                        <td className="w-56 px-2 py-1.5">
                          <Combobox items={options} value={row.targetId ?? ""} onValueChange={(v) => patch(row.tempId, { targetId: v })} placeholder={`Pick (pasted "${row.taskText}")`} searchPlaceholder="Search tasks" className="h-7" disabled={row.skip} />
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">{row.date}</td>
                        <td className="max-w-[200px] truncate px-2 py-1.5 text-muted-foreground" title={row.link}>{row.link}</td>
                        <td className="px-2 py-1.5"><Checkbox checked={row.skip} onCheckedChange={(v) => patch(row.tempId, { skip: !!v })} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {error && <p className="text-xs text-error-600">{error}</p>}
              <DialogFooter className="sm:justify-between">
                <button type="button" onClick={() => { setView("paste"); setError(null); }} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Back</button>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
                  <Button variant="brand" onClick={commit} disabled={!importable.length || busy} className="gap-1.5">{busy && <Loader2 className="size-3.5 animate-spin" />} Import {importable.length}</Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}
