"use client";

// Backlinks (Tickets 31-36): the single entry point - "+ Add submission"
// replaces the old 3-button header (Add platform / Add submission / New
// submissions). One form for a single submission (with an inline "+ Add new
// platform" escape hatch in the Website dropdown, folding in what the old
// standalone button did), a "Bulk import" link next to Cancel for pasting a
// batch, and paste is two steps: parse-only preview, then a review screen
// where every parsed row gets assigned to someone (individually, or select
// several and assign them to one person at once) before anything is saved.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus, ArrowLeft, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Combobox } from "@/components/ui/combobox";
import { addBacklinkSubmission, addBacklinkWebsite, previewBacklinksImport, commitBacklinksImport, checkSubmissionDuplicate } from "@/lib/actions/backlinks";
import { SubmissionDuplicateWarning } from "@/components/sections/backlinks/submission-duplicate";
import type { SubmissionUse } from "@/lib/backlinks/submission-link";
import type { Member } from "@/components/sections/assignee-picker";

const UNASSIGNED = "__unassigned__";
const ADD_NEW = "__add_new__";
const today = (): string => new Date().toISOString().slice(0, 10);

type Website = { id: string; domain: string };
type ParsedRow = { tempId: string; website: string; submission_date: string; submission_url: string; blog_post: string; topic_name: string; earlierUses?: SubmissionUse[]; repeatInPaste?: boolean };
type View = "form" | "paste" | "review";

export function AddSubmissionButton({ projectId, websites, members, defaultWebsiteId, defaultSite = "we360" }: {
  projectId: string;
  websites: Website[];
  members: Member[];
  defaultWebsiteId?: string;
  /** TT-15: which site new submissions are for (the page's We360 / Airtask toggle). */
  defaultSite?: "we360" | "airtask";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("form");
  // Platforms created from this dialog before the page has refreshed. The rest
  // always come from the `websites` prop, so a website removed from the list
  // also leaves this picker as soon as the page re-renders.
  const [addedWebsites, setAddedWebsites] = useState<Website[]>([]);
  const localWebsites = [...websites, ...addedWebsites.filter((a) => !websites.some((w) => w.id === a.id))];

  // Single-submission form state
  const [websiteId, setWebsiteId] = useState(defaultWebsiteId ?? "");
  const [addingPlatform, setAddingPlatform] = useState(false);
  const [newPlatformName, setNewPlatformName] = useState("");
  const [platformBusy, setPlatformBusy] = useState(false);
  const [date, setDate] = useState(today());
  const [link, setLink] = useState("");
  const [blogPost, setBlogPost] = useState("");
  const [topic, setTopic] = useState("");
  const [assignedTo, setAssignedTo] = useState(UNASSIGNED);
  const [site] = useState<"we360" | "airtask">(defaultSite); // follows the page toggle (BL-5)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // BS-2: once a post link is entered, check every earlier submission (both sites, any date). Warn only.
  const [dup, setDup] = useState<{ link: string; matches: SubmissionUse[] } | null>(null);
  const linkNow = link.trim();
  useEffect(() => {
    if (!open || !/\.[a-z]{2,}/i.test(linkNow)) return;
    let live = true;
    const t = setTimeout(() => {
      checkSubmissionDuplicate({ project_id: projectId, submission_url: linkNow })
        .then((r) => { if (live) setDup({ link: linkNow, matches: r.matches }); })
        .catch(() => {});
    }, 500);
    return () => { live = false; clearTimeout(t); };
  }, [open, linkNow, projectId]);
  const linkMatches = dup && dup.link === linkNow ? dup.matches : [];

  // Bulk paste + review state
  const [pastedText, setPastedText] = useState("");
  const [pasteBusy, setPasteBusy] = useState(false);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [rowAssignments, setRowAssignments] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkAssignTarget, setBulkAssignTarget] = useState(UNASSIGNED);
  const [commitBusy, setCommitBusy] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  // BS-4: rows the import left out (exact repeats etc.), shown in a box after it finishes.
  const [skippedRows, setSkippedRows] = useState<{ website: string; submission_date: string; submission_url: string; reason: string }[]>([]);

  const reset = () => {
    setView("form");
    setWebsiteId(defaultWebsiteId ?? "");
    setAddingPlatform(false); setNewPlatformName("");
    setDate(today()); setLink(""); setBlogPost(""); setTopic(""); setAssignedTo(UNASSIGNED);
    setError(null);
    setPastedText(""); setPasteError(null);
    setRows([]); setRowAssignments({}); setSelected(new Set());
    setBulkAssignTarget(UNASSIGNED); setCommitError(null);
  };

  const createPlatform = async () => {
    if (!newPlatformName.trim() || platformBusy) return;
    setPlatformBusy(true);
    const r = await addBacklinkWebsite({ project_id: projectId, name: newPlatformName.trim(), site });
    setPlatformBusy(false);
    if (!r.ok || !r.id) { toast.error(r.error ?? "Could not add that platform."); return; }
    if (!localWebsites.some((w) => w.id === r.id)) {
      setAddedWebsites((prev) => [...prev, { id: r.id!, domain: r.domain ?? newPlatformName.trim() }]);
    }
    setWebsiteId(r.id);
    setAddingPlatform(false);
    setNewPlatformName("");
    toast.success(r.restored ? `${r.domain} was removed earlier. It is back on the list with its past submissions.` : `${r.domain} added.`);
    if (r.restored) router.refresh();
  };

  const submitSingle = async () => {
    if (!websiteId || !link.trim() || busy) return;
    setBusy(true);
    setError(null);
    const r = await addBacklinkSubmission({
      project_id: projectId,
      website_id: websiteId,
      submission_date: date,
      submission_url: link.trim(),
      blog_post: blogPost.trim() || undefined,
      topic_name: topic.trim() || undefined,
      assigned_to: assignedTo === UNASSIGNED ? null : assignedTo,
      site,
    });
    setBusy(false);
    if (!r.ok) { setError(r.error ?? "Could not add that submission."); return; }
    toast.success("Submission added.");
    setOpen(false);
    reset();
    router.refresh();
  };

  const runPreview = async () => {
    if (!pastedText.trim() || pasteBusy) return;
    setPasteBusy(true);
    setPasteError(null);
    const r = await previewBacklinksImport({ project_id: projectId, pasted_text: pastedText, site });
    setPasteBusy(false);
    if (!r.ok || !r.rows) { setPasteError(r.error ?? "Could not read that paste."); return; }
    setRows(r.rows);
    setRowAssignments(Object.fromEntries(r.rows.map((row) => [row.tempId, UNASSIGNED])));
    setSelected(new Set());
    setView("review");
  };

  const toggleSelected = (tempId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) next.delete(tempId); else next.add(tempId);
      return next;
    });
  };

  const applyBulkAssign = (target: string = bulkAssignTarget) => {
    if (!selected.size) return;
    setRowAssignments((prev) => {
      const next = { ...prev };
      for (const id of selected) next[id] = target;
      return next;
    });
  };

  // Picking a name in the bulk-assign dropdown applies it immediately to
  // whatever's already checked (the natural "check rows, then pick a name"
  // order) - "Apply to selected" stays as a manual re-trigger for the
  // reverse order (pick a name first, check rows after). Previously the
  // dropdown only stored the choice and nothing happened until that
  // separate button was clicked, which read as "picking a name did nothing."
  const pickBulkTarget = (v: string) => {
    setBulkAssignTarget(v);
    applyBulkAssign(v);
  };

  const confirmImport = async () => {
    if (!rows.length || commitBusy) return;
    setCommitBusy(true);
    setCommitError(null);
    const r = await commitBacklinksImport({
      project_id: projectId,
      rows: rows.map((row) => ({
        website: row.website,
        submission_date: row.submission_date,
        submission_url: row.submission_url,
        blog_post: row.blog_post,
        topic_name: row.topic_name,
        assigned_to: rowAssignments[row.tempId] === UNASSIGNED ? null : (rowAssignments[row.tempId] ?? null),
      })),
      site,
    });
    setCommitBusy(false);
    if (!r.ok) { setCommitError(r.error ?? "Could not import that batch."); return; }
    const skippedNote = r.itemsSkipped ? ` (${r.itemsSkipped} row${r.itemsSkipped === 1 ? "" : "s"} skipped)` : "";
    const websitesNote = r.websitesCreated ? ` across ${r.websitesCreated} new website${r.websitesCreated === 1 ? "" : "s"}` : "";
    const restoredNote = r.websitesRestored ? `, and restored ${r.websitesRestored} website${r.websitesRestored === 1 ? "" : "s"} you had removed` : "";
    toast.success(`Imported ${r.itemsCreated ?? 0} submission${(r.itemsCreated ?? 0) === 1 ? "" : "s"}${websitesNote}${restoredNote}${skippedNote}.`);
    setOpen(false);
    reset();
    if (r.skippedRows?.length) setSkippedRows(r.skippedRows);
    router.refresh();
  };

  // Ticket: Select.Value only resolves a label automatically when Select.Root
  // is given an `items` map - without it, it falls back to showing the raw
  // `value` (a UUID for a member, an id for a website), which is exactly what
  // was showing up in the trigger instead of a name.
  const memberItems = [{ value: UNASSIGNED, label: "Unassigned" }, ...members.map((m) => ({ value: m.id, label: m.name }))];
  const websiteItems = [...localWebsites.map((w) => ({ value: w.id, label: w.domain })), { value: ADD_NEW, label: "+ Add new platform" }];

  return (
    <>
      <Button size="sm" variant="brand" className="gap-1.5" onClick={() => setOpen(true)}>
        <Plus className="size-3.5" /> Add submission
      </Button>
      <Dialog open={open} onOpenChange={(v) => { if (!busy && !pasteBusy && !commitBusy) { setOpen(v); if (!v) reset(); } }}>
        <DialogContent className={view === "review" ? "sm:max-w-[760px]" : "sm:max-w-[480px]"}>
          {view === "form" && (
            <>
              <DialogHeader>
                <DialogTitle>Add a submission</DialogTitle>
                <DialogDescription>For logging one submission at a time instead of pasting a batch.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <SiteNote value={site} />
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="add-submission-website">Website</label>
                  {addingPlatform ? (
                    <div className="flex items-center gap-1.5">
                      <Input
                        autoFocus
                        value={newPlatformName}
                        onChange={(e) => setNewPlatformName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); createPlatform(); } if (e.key === "Escape") setAddingPlatform(false); }}
                        placeholder="Platform name"
                        className="h-9"
                      />
                      <Button type="button" size="sm" variant="brand" disabled={platformBusy || !newPlatformName.trim()} onClick={createPlatform}>
                        {platformBusy ? <Loader2 className="size-3.5 animate-spin" /> : "Add"}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setAddingPlatform(false)} disabled={platformBusy}>Cancel</Button>
                    </div>
                  ) : (
                    <Combobox
                      id="add-submission-website"
                      items={websiteItems}
                      value={websiteId}
                      onValueChange={(v) => { if (v === ADD_NEW) setAddingPlatform(true); else setWebsiteId(v); }}
                      placeholder="Pick a platform"
                      className="h-9 w-full"
                    />
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="add-submission-date">Submission date</label>
                  <Input id="add-submission-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="add-submission-link">Submission link</label>
                  <Input id="add-submission-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://..." className="h-9" />
                  <SubmissionDuplicateWarning uses={linkMatches} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="add-submission-blog">Blog post (optional)</label>
                  <Input id="add-submission-blog" value={blogPost} onChange={(e) => setBlogPost(e.target.value)} placeholder="Matched against your sitemap, same as pasting" className="h-9" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="add-submission-topic">Topic (optional)</label>
                  <Input id="add-submission-topic" value={topic} onChange={(e) => setTopic(e.target.value)} className="h-9" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="add-submission-assignee">Assign to (optional)</label>
                  <Combobox
                    id="add-submission-assignee"
                    items={memberItems}
                    value={assignedTo}
                    onValueChange={setAssignedTo}
                    placeholder="Unassigned"
                    className="h-9 w-full"
                  />
                </div>
                {error && <p className="text-xs text-error-600">{error}</p>}
              </div>
              <DialogFooter className="sm:justify-between">
                <Button type="button" variant="outline" size="sm" onClick={() => setView("paste")}>
                  Bulk import instead
                </Button>
                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
                  <Button variant="brand" onClick={submitSingle} disabled={busy || !websiteId || !link.trim()} className="gap-1.5">
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} {linkMatches.length ? "Add anyway" : "Add"}
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}

          {view === "paste" && (
            <>
              <DialogHeader>
                <DialogTitle>Paste submissions from your tracking sheet</DialogTitle>
                <DialogDescription>
                  Select the header row + every data row in your sheet, copy, and paste below. Columns are matched by name, so order doesn&apos;t matter. Expected columns: Website, Submission Date, Submission Link, Blog Post, Topic.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <SiteNote value={site} hint="Every row in this paste is saved to this site's list." />
                <textarea
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  placeholder={"Website\tSubmission Date\tSubmission Link\tBlog Post\tTopic"}
                  className="h-64 w-full resize-y rounded-md border border-border bg-background px-3 py-2 font-mono text-[11px] leading-relaxed outline-none focus:border-primary/40"
                />
                {pasteError && <p className="text-xs text-error-600">{pasteError}</p>}
              </div>
              <DialogFooter className="sm:justify-between">
                <button type="button" onClick={() => setView("form")} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="size-3" /> Back
                </button>
                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={() => setOpen(false)} disabled={pasteBusy}>Cancel</Button>
                  <Button variant="brand" onClick={runPreview} disabled={pasteBusy || !pastedText.trim()} className="gap-1.5">
                    {pasteBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Import
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}

          {view === "review" && (
            <>
              <DialogHeader>
                <DialogTitle>Assign before importing</DialogTitle>
                <DialogDescription>{rows.length} submission{rows.length === 1 ? "" : "s"} parsed - assign each one, or select several and assign them to one person at once. Nothing is saved until you confirm.</DialogDescription>
                {rows.some((r) => r.earlierUses?.length || r.repeatInPaste) && (
                  <p className="flex items-center gap-1.5 text-[12px] font-medium text-warning-700 dark:text-warning-300">
                    <AlertTriangle className="size-3.5" /> {rows.filter((r) => r.earlierUses?.length || r.repeatInPaste).length} link(s) were already logged. They can still be imported and will be marked Duplicate. Hover the pill for details.
                  </p>
                )}
              </DialogHeader>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2">
                  <span className="text-xs font-medium text-muted-foreground">{selected.size} selected</span>
                  <Combobox items={memberItems} value={bulkAssignTarget} onValueChange={pickBulkTarget} placeholder="Unassigned" className="h-7 w-44" />
                  <Button type="button" size="sm" variant="outline" disabled={!selected.size} onClick={() => applyBulkAssign()} title="Re-apply the picked name to whatever's currently checked">
                    Apply to selected
                  </Button>
                </div>
                <div className="max-h-[360px] overflow-y-auto rounded-md border border-border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="w-8 px-2 py-2">
                          <Checkbox
                            checked={rows.length > 0 && selected.size === rows.length}
                            onCheckedChange={(v) => setSelected(v ? new Set(rows.map((r) => r.tempId)) : new Set())}
                          />
                        </th>
                        <th className="px-2 py-2 text-left font-semibold">Website</th>
                        <th className="px-2 py-2 text-left font-semibold">Date</th>
                        <th className="px-2 py-2 text-left font-semibold">Link</th>
                        <th className="px-2 py-2 text-left font-semibold">Assign</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {rows.map((row) => (
                        <tr key={row.tempId}>
                          <td className="px-2 py-1.5"><Checkbox checked={selected.has(row.tempId)} onCheckedChange={() => toggleSelected(row.tempId)} /></td>
                          <td className="max-w-[110px] truncate px-2 py-1.5 font-medium text-foreground" title={row.website}>{row.website}</td>
                          <td className="px-2 py-1.5 text-muted-foreground">{row.submission_date}</td>
                          <td className="max-w-[180px] px-2 py-1.5 text-muted-foreground">
                            <div className="truncate" title={row.submission_url}>{row.submission_url}</div>
                            {(row.earlierUses?.length || row.repeatInPaste) ? (
                              <span className="mt-0.5 inline-flex items-center gap-1 rounded-full border border-warning-300 bg-warning-50 px-1.5 py-px text-[10px] font-semibold text-warning-700 dark:border-warning-500/40 dark:bg-warning-500/15 dark:text-warning-300"
                                title={row.earlierUses?.length
                                  ? `Already logged: ${row.earlierUses.map((u) => `${u.submissionDate} on ${u.platform}${u.ownerName ? ` (${u.ownerName})` : ""}`).join("; ")}`
                                  : "This link appears earlier in this paste"}>
                                <AlertTriangle className="size-2.5" /> Duplicate
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-1.5">
                            <Combobox
                              items={memberItems}
                              value={rowAssignments[row.tempId] ?? UNASSIGNED}
                              onValueChange={(v) => setRowAssignments((prev) => ({ ...prev, [row.tempId]: v }))}
                              placeholder="Unassigned"
                              className="h-7"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {commitError && <p className="text-xs text-error-600">{commitError}</p>}
              </div>
              <DialogFooter className="sm:justify-between">
                <button type="button" onClick={() => setView("paste")} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="size-3" /> Back
                </button>
                <div className="flex items-center gap-2">
                  <Button variant="outline" onClick={() => setOpen(false)} disabled={commitBusy}>Cancel</Button>
                  <Button variant="brand" onClick={confirmImport} disabled={commitBusy} className="gap-1.5">
                    {commitBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Confirm &amp; import
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={skippedRows.length > 0} onOpenChange={(v) => { if (!v) setSkippedRows([]); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[720px] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-warning-600" /> {skippedRows.length} row{skippedRows.length === 1 ? " was" : "s were"} not imported</DialogTitle>
            <DialogDescription>Everything else was saved. These rows were left out:</DialogDescription>
          </DialogHeader>
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-[12.5px]">
              <thead className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-2 text-left font-semibold">#</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Platform</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Date</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Link</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Why</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {skippedRows.map((s, i) => (
                  <tr key={i} className="align-top">
                    <td className="px-2.5 py-2 text-muted-foreground">{i + 1}</td>
                    <td className="px-2.5 py-2 font-medium text-foreground">{s.website}</td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-muted-foreground">{s.submission_date}</td>
                    <td className="max-w-[240px] px-2.5 py-2 text-muted-foreground [overflow-wrap:anywhere]">{s.submission_url}</td>
                    <td className="px-2.5 py-2 text-warning-700 dark:text-warning-300">{s.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <DialogFooter>
            <Button variant="brand" onClick={() => setSkippedRows([])}>OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * TT-15 / BL-5: which site the submission is for. Each site has its own
 * platform list, so this follows the page's We360 / Airtask toggle (switch it
 * there) instead of being changed inside the dialog.
 */
function SiteNote({ value, hint }: { value: "we360" | "airtask"; hint?: string }) {
  return (
    <div>
      <span className="mb-1 block text-xs font-medium text-muted-foreground">For</span>
      <span className="inline-flex rounded-md bg-[#5B45E0] px-3 py-1 text-xs font-semibold text-white">{value === "airtask" ? "Airtask" : "We360"}</span>
      <p className="mt-1 text-[11px] text-muted-foreground">{hint ?? "To log for the other site, switch We360 / Airtask at the top of the page."}</p>
    </div>
  );
}
