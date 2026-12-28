"use client";

// Reddit Citations detail: the prompt/thread table. A member adds rows (each
// credits their "Reddit citations" target); Leena marks a row published (credits
// her "Publish Reddit citations" target). Prompt | Source | Reddit link |
// Examples | Owner | Published.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Loader2, ExternalLink, Pencil, Trash2, Check, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toExternalUrl } from "@/lib/url";
import {
  addRedditCitation, updateRedditCitation, deleteRedditCitation, setCitationPublished, checkRedditDuplicate,
  type RedditDuplicateCheck,
} from "@/lib/actions/reddit-citations";
import type { RedditThreadUse } from "@/lib/reddit-citations/thread";
import type { RedditCitationRow } from "@/lib/data/reddit-citations";

type Member = { id: string; name: string };
const SOURCES = ["AIO", "AI Mode", "ChatGPT", "Perplexity", "Gemini", "Copilot"];

interface Draft { prompt: string; source: string; reddit_link: string; example: string; owner_id: string }
const emptyDraft = (ownerId: string): Draft => ({ prompt: "", source: "", reddit_link: "", example: "", owner_id: ownerId });

export function CitationTable({ clusterId, items, members, currentUserId, canManage }: {
  clusterId: string; items: RedditCitationRow[]; members: Member[]; currentUserId: string; canManage: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<RedditCitationRow | "new" | null>(null);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" variant="brand" className="gap-1.5" onClick={() => setEditing("new")}>
          <Plus className="size-3.5" /> Add citation
        </Button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        {/* Fixed layout + explicit widths: long links and comments wrap inside
            their own column instead of spilling into the next one. */}
        <table className="w-full min-w-[1100px] table-fixed text-sm">
          <colgroup>
            <col className="w-[200px]" />
            <col className="w-[96px]" />
            <col className="w-[240px]" />
            <col />
            <col className="w-[110px]" />
            <col className="w-[112px]" />
            <col className="w-[72px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-muted/40 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="px-3 py-2.5 font-semibold">Prompt</th>
              <th className="px-3 py-2.5 font-semibold">Source</th>
              <th className="px-3 py-2.5 font-semibold">Reddit link</th>
              <th className="px-3 py-2.5 font-semibold">Comment Content</th>
              <th className="px-3 py-2.5 font-semibold">Owner</th>
              <th className="px-3 py-2.5 font-semibold">Published</th>
              <th className="px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr><td colSpan={7} className="px-3 py-8 text-center text-[13px] text-muted-foreground">No citations yet. Add the first one.</td></tr>
            )}
            {items.map((r) => {
              const link = toExternalUrl(r.redditLink);
              return (
                <tr key={r.id} className="border-b border-border/60 align-top last:border-0 hover:bg-muted/20">
                  <td className="px-3 py-2.5 font-medium text-foreground [overflow-wrap:anywhere]">{r.prompt}</td>
                  <td className="px-3 py-2.5 text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">{r.source || "—"}</td>
                  <td className="px-3 py-2.5">
                    {link ? (
                      <a href={link} target="_blank" rel="noopener noreferrer"
                        className="text-[12.5px] leading-snug text-[#5B45E0] [overflow-wrap:anywhere] hover:underline dark:text-[#7B62FF]">
                        {link.replace(/^https?:\/\/(www\.)?reddit\.com/i, "reddit.com")}
                        <ExternalLink className="ml-1 inline size-3 align-[-1px]" />
                      </a>
                    ) : <span className="text-muted-foreground">—</span>}
                    {r.earlierUses.length > 0 && <DuplicatePill row={r} />}
                  </td>
                  <td className="px-3 py-2.5"><CommentCell text={r.example} /></td>
                  <td className="px-3 py-2.5 text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">{r.ownerName ?? "—"}</td>
                  <td className="px-3 py-2.5"><PublishCell row={r} /></td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button type="button" onClick={() => setEditing(r)} title="Edit" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-3.5" /></button>
                      {canManage && <DeleteButton itemId={r.id} onDone={() => router.refresh()} />}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editing && (
        <CitationDialog
          clusterId={clusterId}
          row={editing === "new" ? null : editing}
          members={members}
          currentUserId={currentUserId}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

// The comment, wrapped on multiple lines (URLs inside it break too). Long ones
// show 4 lines with a Show more / Show less toggle.
function CommentCell({ text }: { text: string | null }) {
  const [open, setOpen] = useState(false);
  if (!text) return <span className="text-[12.5px] text-muted-foreground">—</span>;
  const long = text.length > 220 || text.split("\n").length > 4;
  return (
    <div>
      <div className={cn("whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]", long && !open && "line-clamp-4")}>
        {text}
      </div>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-0.5 text-[11.5px] font-medium text-[#5B45E0] hover:underline dark:text-[#7B62FF]">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function DeleteButton({ itemId, onDone }: { itemId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const del = async () => {
    if (busy || !confirm("Remove this citation?")) return;
    setBusy(true);
    try {
      const r = await deleteRedditCitation({ item_id: itemId });
      if (!r.ok) { toast.error(r.error ?? "Could not remove that."); return; }
      toast.success("Removed."); onDone();
    } finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={del} disabled={busy} title="Remove" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-error-600">
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
    </button>
  );
}

// Leena flips this Yes/No. Yes logs the "Publish Reddit citations" target
// (done toward 15); No removes that log.
function PublishCell({ row }: { row: RedditCitationRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const set = async (published: boolean) => {
    if (busy || published === row.published) return;
    setBusy(true);
    try {
      const r = await setCitationPublished({ item_id: row.id, published });
      if (!r.ok) { toast.error(r.error ?? "Could not update that."); return; }
      router.refresh();
    } finally { setBusy(false); }
  };

  return (
    <div className="inline-flex overflow-hidden rounded-md border border-border text-xs">
      <button type="button" onClick={() => set(true)} disabled={busy}
        className={cn("px-2.5 py-1 transition-colors", row.published ? "bg-success-500/15 font-medium text-success-700 dark:text-success-400" : "text-muted-foreground hover:bg-muted")}>
        {busy && row.published ? <Loader2 className="size-3 animate-spin" /> : "Yes"}
      </button>
      <button type="button" onClick={() => set(false)} disabled={busy}
        className={cn("border-l border-border px-2.5 py-1 transition-colors", !row.published ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted")}>
        {busy && !row.published ? <Loader2 className="size-3 animate-spin" /> : "No"}
      </button>
    </div>
  );
}

function CitationDialog({ clusterId, row, members, currentUserId, onClose }: {
  clusterId: string; row: RedditCitationRow | null; members: Member[]; currentUserId: string; onClose: () => void;
}) {
  const router = useRouter();
  const [d, setD] = useState<Draft>(row
    ? { prompt: row.prompt, source: row.source ?? "", reddit_link: row.redditLink ?? "", example: row.example ?? "", owner_id: row.ownerId ?? currentUserId }
    : emptyDraft(currentUserId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Draft, v: string) => setD((p) => ({ ...p, [k]: v }));

  // RC-2: once a Reddit link is pasted, check every month for the same thread (warn only).
  const [dup, setDup] = useState<{ link: string; result: RedditDuplicateCheck } | null>(null);
  const linkNow = d.reddit_link.trim();
  const unchanged = !!row && linkNow === (row.redditLink ?? "").trim();
  useEffect(() => {
    if (!linkNow || unchanged || !/reddit\.com|redd\.it/i.test(linkNow)) return;
    let live = true;
    const t = setTimeout(() => {
      checkRedditDuplicate({ cluster_id: clusterId, reddit_link: linkNow, exclude_item_id: row?.id })
        .then((result) => { if (live) setDup({ link: linkNow, result }); })
        .catch(() => {});
    }, 500);
    return () => { live = false; clearTimeout(t); };
  }, [linkNow, unchanged, clusterId, row?.id]);
  const check = dup && dup.link === linkNow && !unchanged ? dup.result : null;
  const checking = !!linkNow && !unchanged && /reddit\.com|redd\.it/i.test(linkNow) && !check;
  const matches = check?.matches ?? [];

  const submit = async () => {
    if (busy || !d.prompt.trim()) { setError("Enter the prompt."); return; }
    setBusy(true); setError(null);
    try {
      const common = { prompt: d.prompt.trim(), source: d.source.trim() || undefined, reddit_link: d.reddit_link.trim() || undefined, example: d.example.trim() || undefined, owner_id: d.owner_id || undefined };
      const r = row
        ? await updateRedditCitation({ item_id: row.id, ...common })
        : await addRedditCitation({ cluster_id: clusterId, ...common });
      if (!r.ok) { setError(r.error ?? "Could not save that."); return; }
      toast.success(row ? "Saved." : "Citation added.");
      onClose(); router.refresh();
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{row ? "Edit citation" : "Add citation"}</DialogTitle>
          <DialogDescription>The prompt, where the AI answer came from, the Reddit thread, and the example comment.</DialogDescription>
        </DialogHeader>
        <datalist id="rc-sources">{SOURCES.map((s) => <option key={s} value={s} />)}</datalist>
        <div className="space-y-3">
          <Field label="Prompt">
            <Input value={d.prompt} onChange={(e) => set("prompt", e.target.value)} placeholder="e.g. Reddit Alternatives" maxLength={500} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Source">
              <Input list="rc-sources" value={d.source} onChange={(e) => set("source", e.target.value)} placeholder="AIO" maxLength={120} />
            </Field>
            <Field label="Owner">
              <Combobox
                items={members.map((m) => ({ value: m.id, label: m.name }))}
                value={d.owner_id}
                onValueChange={(v) => set("owner_id", v)}
                className="w-full"
              />
            </Field>
          </div>
          <Field label="Reddit link">
            <Input value={d.reddit_link} onChange={(e) => set("reddit_link", e.target.value)} placeholder="https://www.reddit.com/r/..." maxLength={2000} />
            {checking && <p className="mt-1 flex items-center gap-1 text-[11.5px] text-muted-foreground"><Loader2 className="size-3 animate-spin" /> Checking if this thread was used before...</p>}
            {check?.resolvedLink && <p className="mt-1 text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">Share link opens: {check.resolvedLink}</p>}
            {matches.length > 0 && (
              <div className="mt-2 rounded-md border border-warning-300 bg-warning-50 px-3 py-2 text-[12.5px] text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/10 dark:text-warning-300">
                <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-3.5" /> This thread was already used {matches.length === 1 ? "once" : `${matches.length} times`}</div>
                <ul className="mt-1 space-y-0.5">
                  {matches.map((m) => (
                    <li key={m.itemId} className="[overflow-wrap:anywhere]">{m.monthLabel} · {m.ownerName ?? "No owner"} · &ldquo;{m.prompt}&rdquo;</li>
                  ))}
                </ul>
                <p className="mt-1 text-[11.5px] opacity-80">You can still {row ? "save" : "add"} it; it will be marked Duplicate.</p>
              </div>
            )}
          </Field>
          <Field label="Comment Content">
            <textarea value={d.example} onChange={(e) => set("example", e.target.value)}
              placeholder="The comment to post on the Reddit thread, or a status note (e.g. removed by a Reddit filter)."
              className="h-32 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-primary/40" maxLength={8000} />
          </Field>
          {error && <p className="text-xs text-error-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="brand" onClick={submit} disabled={busy || !d.prompt.trim()} className="gap-1.5">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} {row ? "Save" : "Add"}{matches.length ? " anyway" : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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

// RC-3 / RC-4: a small "Duplicate" pill on a citation whose thread was used
// earlier; clicking it lists every earlier use.
function DuplicatePill({ row }: { row: RedditCitationRow }) {
  const [open, setOpen] = useState(false);
  const uses = row.earlierUses;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        title="This Reddit thread was used before. Click to see where."
        className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-warning-300 bg-warning-50 px-2 py-0.5 text-[10.5px] font-semibold text-warning-700 hover:bg-warning-100 dark:border-warning-500/40 dark:bg-warning-500/15 dark:text-warning-300">
        <AlertTriangle className="size-3" /> Duplicate
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[640px] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>Duplicate Reddit thread</DialogTitle>
            <DialogDescription>
              &ldquo;{row.prompt}&rdquo; uses a thread that was already used {uses.length === 1 ? "once" : `${uses.length} times`} before.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-2.5">
            {uses.map((u) => <UseCard key={u.itemId} use={u} />)}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

function UseCard({ use: u }: { use: RedditThreadUse }) {
  const link = toExternalUrl(u.redditLink);
  const added = new Date(u.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  return (
    <li className="rounded-lg border border-border p-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/dashboard/reddit-citations/${u.clusterId}`} className="font-semibold text-[#5B45E0] hover:underline dark:text-[#7B62FF]">{u.monthLabel}</Link>
        <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-semibold", u.published ? "bg-success-500/15 text-success-700 dark:text-success-400" : "bg-muted text-muted-foreground")}>
          {u.published ? "Published" : "Not published"}
        </span>
      </div>
      <dl className="mt-1.5 grid grid-cols-[88px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[12.5px]">
        <dt className="text-muted-foreground">Prompt</dt><dd className="text-foreground [overflow-wrap:anywhere]">{u.prompt}</dd>
        <dt className="text-muted-foreground">Owner</dt><dd className="text-foreground">{u.ownerName ?? "—"}</dd>
        <dt className="text-muted-foreground">Added on</dt><dd className="text-foreground">{added}</dd>
        <dt className="text-muted-foreground">Reddit link</dt>
        <dd className="[overflow-wrap:anywhere]">{link ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-[#5B45E0] hover:underline dark:text-[#7B62FF]">{link.replace(/^https?:\/\/(www\.)?/i, "")}</a> : "—"}</dd>
        <dt className="text-muted-foreground">Comment</dt><dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{u.example || "—"}</dd>
      </dl>
    </li>
  );
}
