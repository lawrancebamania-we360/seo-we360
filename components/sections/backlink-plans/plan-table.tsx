"use client";

// BP-4 / BP-5: the plan table, written to be read cold. One row per keyword:
// what we planned, what's been built (guest posts and existing-article links,
// each split free / paid), what's still needed, anything built beyond the
// plan and who built it. Owner rows sit under each keyword once a split is
// set. Keyword column frozen; the rest scrolls sideways. Admins edit keywords
// and owner splits here.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ExternalLink, Loader2, Pencil, Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { deleteBacklinkPlanKeyword, saveBacklinkPlanKeyword, saveBacklinkPlanSplit } from "@/lib/actions/backlink-plans";
import type { BacklinkPlanDetail, PlanBuilt, PlanKeywordRow, PlanLink } from "@/lib/data/backlink-plans";

type Member = { id: string; name: string };
const NUM = new Intl.NumberFormat("en-US");
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// Frozen Keyword column (same pattern as Blog rankings, BC-16).
const PIN = "sticky left-0 shadow-[inset_-1px_0_0_var(--border),8px_0_10px_-8px_rgb(0_0_0/0.18)]";
const TH = "border-b border-border bg-muted px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground";
const TD = "px-3 py-3 align-top";
const GROUP = "border-l border-border";

const STATUS: Record<PlanKeywordRow["status"], { label: string; cls: string }> = {
  done: { label: "Done", cls: "bg-success-500/15 text-success-700 dark:text-success-400" },
  in_progress: { label: "In progress", cls: "bg-[#5B45E0]/10 text-[#5B45E0] dark:text-[#9C88FF]" },
  not_started: { label: "Not started", cls: "bg-muted text-muted-foreground" },
};

export function PlanTable({ plan, canEdit, members, subtitle, actions }: {
  plan: BacklinkPlanDetail; canEdit: boolean; members: Member[];
  /** BP-6: one line under the title (URL, dates, progress). */
  subtitle?: React.ReactNode;
  /** BP-6: Edit plan / Delete, shown beside the table controls. */
  actions?: React.ReactNode;
}) {
  const [showOwners, setShowOwners] = useState(true);
  const [editing, setEditing] = useState<PlanKeywordRow | "new" | null>(null);
  const [splitFor, setSplitFor] = useState<PlanKeywordRow | null>(null);
  const [linksFor, setLinksFor] = useState<PlanKeywordRow | null>(null);
  const t = plan.totals;
  const hasOwners = plan.rows.some((r) => r.owners.length);

  return (
    <div className="space-y-3">
      {/* BP-6: title, one line of context and every control above the line - the table gets the rest. */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border pb-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{plan.name}</h1>
          {subtitle && <p className="text-[13px] text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasOwners && (
            <label className="mr-1 inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] text-muted-foreground">
              <input type="checkbox" checked={showOwners} onChange={(e) => setShowOwners(e.target.checked)} className="size-3.5 accent-[#5B45E0]" />
              Show each owner&apos;s share
            </label>
          )}
          {canEdit && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing("new")}><Plus className="size-3.5" /> Add keyword</Button>}
          {actions}
        </div>
      </div>

      <div className="overflow-auto rounded-xl border border-border" style={{ maxHeight: "calc(100vh - 160px)" }}>
        <table className="w-full min-w-[1500px] border-separate border-spacing-0 text-[13px]">
          <thead className="sticky top-0 z-20">
            <tr>
              <th rowSpan={2} className={cn(TH, PIN, "z-30 min-w-[280px] text-left")}>Keyword (link text)</th>
              <th rowSpan={2} className={cn(TH, "text-right")} title="How many times a month people in the US search this. Click a built number to see the links.">Monthly searches</th>
              <th colSpan={3} className={cn(TH, GROUP, "text-center text-foreground")}>Planned</th>
              <th colSpan={6} className={cn(TH, GROUP, "text-center text-foreground")}>Built so far</th>
              <th rowSpan={2} className={cn(TH, GROUP, "text-right")}>Still needed</th>
              <th rowSpan={2} className={cn(TH, "text-left")} title="Links built beyond the planned total, and who built them">Extra built</th>
              <th rowSpan={2} className={cn(TH, "text-left")}>Status</th>
              {canEdit && <th rowSpan={2} className={TH} />}
            </tr>
            <tr>
              <th className={cn(TH, GROUP, "text-right")} title="New articles on other sites">Guest posts</th>
              <th className={cn(TH, "text-right")} title="Our link added into an article that already exists">Links in existing articles</th>
              <th className={cn(TH, "text-right")}>Total</th>
              <th className={cn(TH, GROUP, "text-right")} title="Guest post = a new article on another site">Guest posts<br /><span className="normal-case tracking-normal">free</span></th>
              <th className={cn(TH, "text-right")}>Guest posts<br /><span className="normal-case tracking-normal">paid</span></th>
              <th className={cn(TH, "text-right")} title="Existing article = our link added into an article that's already live">Existing articles<br /><span className="normal-case tracking-normal">free</span></th>
              <th className={cn(TH, "text-right")}>Existing articles<br /><span className="normal-case tracking-normal">paid</span></th>
              <th className={cn(TH, "text-right")} title="Saved as just Free or Paid, so we can't tell guest post from existing article. Edit the backlink's link type to move it.">Type not set</th>
              <th className={cn(TH, "text-right")}>Total built</th>
            </tr>
          </thead>
          <tbody>
            {plan.rows.length === 0 && (
              <tr><td colSpan={canEdit ? 15 : 14} className="px-3 py-10 text-center text-sm text-muted-foreground">No keywords yet.{canEdit ? " Use Add keyword." : ""}</td></tr>
            )}
            {plan.rows.map((r) => (
              <KeywordRows key={r.id} r={r} showOwners={showOwners} canEdit={canEdit}
                onEdit={() => setEditing(r)} onSplit={() => setSplitFor(r)} onLinks={() => setLinksFor(r)} planId={plan.id} />
            ))}
          </tbody>
          {plan.rows.length > 0 && (
            <tfoot className="sticky bottom-0 z-20">
              <tr className="font-semibold [&>td]:border-t-2 [&>td]:border-border [&>td]:bg-muted">
                <td className={cn(TD, PIN, "z-30")}>Total ({plan.rows.length} keywords)</td>
                <td className={TD} />
                <Num v={t.guestTarget} group /><Num v={t.existingTarget} /><Num v={t.total} />
                <BuiltCells b={t.built} total={t.builtTotal} />
                <Num v={t.left} group />
                <td className={TD}>{t.extra ? `+${t.extra}` : "—"}</td>
                <td className={TD}>{t.total ? `${Math.min(100, Math.round(((t.total - t.left) / t.total) * 100))}% done` : ""}</td>
                {canEdit && <td className={TD} />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {editing && <KeywordDialog planId={plan.id} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {splitFor && <SplitDialog planId={plan.id} row={splitFor} members={members} onClose={() => setSplitFor(null)} />}
      {linksFor && <LinksDialog row={linksFor} onClose={() => setLinksFor(null)} />}
    </div>
  );
}

function KeywordRows({ r, showOwners, canEdit, onEdit, onSplit, onLinks, planId }: {
  r: PlanKeywordRow; showOwners: boolean; canEdit: boolean; onEdit: () => void; onSplit: () => void; onLinks: () => void; planId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const pct = r.total ? Math.min(100, Math.round((r.builtTotal / r.total) * 100)) : 0;
  const remove = async () => {
    if (busy || !confirm(`Remove "${r.keyword}" from this plan? Its owner split goes too. Backlinks themselves are not touched.`)) return;
    setBusy(true);
    const res = await deleteBacklinkPlanKeyword({ plan_id: planId, keyword_id: r.id });
    setBusy(false);
    if (!res.ok) toast.error(res.error ?? "Could not remove it."); else { toast.success("Keyword removed."); router.refresh(); }
  };

  return (
    <>
      <tr className="group/row hover:bg-muted/30 [&>td]:border-b [&>td]:border-border/60">
        <td className={cn(TD, PIN, "z-10 bg-background group-hover/row:bg-[color-mix(in_oklab,var(--muted)_30%,var(--background))]")}>
          <div className="font-medium text-foreground">{r.keyword}</div>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", r.status === "done" ? "bg-success-500" : "bg-[#5B45E0]")} style={{ width: `${pct}%` }} /></div>
            <span className="text-[11px] text-muted-foreground">{r.builtTotal} of {r.total}</span>
          </div>
        </td>
        <td className={cn(TD, "text-right font-mono tabular-nums text-muted-foreground")}>{r.usVolume != null ? NUM.format(r.usVolume) : "—"}</td>
        <Num v={r.guestTarget} group /><Num v={r.existingTarget} /><Num v={r.total} bold />
        <BuiltCells b={r.built} total={r.builtTotal} onClick={r.builtTotal ? onLinks : undefined} />
        <td className={cn(TD, GROUP, "text-right font-mono tabular-nums", r.left ? "font-semibold text-foreground" : "text-muted-foreground")}>{r.left || "—"}</td>
        <td className={TD}>
          {r.extra ? (
            <div className="text-[12.5px]">
              <span className="font-semibold text-success-700 dark:text-success-400">+{r.extra}</span>
              <div className="text-[11.5px] text-muted-foreground">{r.extraBy.map((e) => `${e.name.split(" ")[0]} ${e.count}`).join(", ")}</div>
            </div>
          ) : <span className="text-muted-foreground">—</span>}
        </td>
        <td className={TD}><span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold", STATUS[r.status].cls)}>{STATUS[r.status].label}</span></td>
        {canEdit && (
          <td className={cn(TD, "whitespace-nowrap text-right")}>
            <button type="button" onClick={onSplit} title="Split between owners" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Users className="size-3.5" /></button>
            <button type="button" onClick={onEdit} title="Edit keyword" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-3.5" /></button>
            <button type="button" onClick={remove} disabled={busy} title="Remove keyword" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-error-600">{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}</button>
          </td>
        )}
      </tr>
      {showOwners && r.owners.map((o) => (
        <tr key={o.profileId} className="bg-muted/10 text-[12.5px] [&>td]:border-b [&>td]:border-border/40">
          <td className={cn("px-3 py-2 align-top", PIN, "z-10 bg-[color-mix(in_oklab,var(--muted)_15%,var(--background))]")}>
            <span className="pl-4 text-muted-foreground">↳ {o.name}</span>
            {!o.hasShare && <span className="ml-1.5 text-[11px] text-muted-foreground">(no share set)</span>}
            {o.overShare > 0 && <span className="ml-1.5 rounded-full bg-success-500/15 px-1.5 py-px text-[10.5px] font-semibold text-success-700 dark:text-success-400">+{o.overShare} over share</span>}
          </td>
          <td className="px-3 py-2" />
          <OwnerNum v={o.hasShare ? o.guestTarget : null} group /><OwnerNum v={o.hasShare ? o.existingTarget : null} /><OwnerNum v={o.hasShare ? o.guestTarget + o.existingTarget : null} />
          <OwnerNum v={o.built.guestFree} group /><OwnerNum v={o.built.guestPaid} /><OwnerNum v={o.built.existingFree} /><OwnerNum v={o.built.existingPaid} /><OwnerNum v={o.built.unset} /><OwnerNum v={o.builtTotal} />
          <OwnerNum v={o.hasShare ? Math.max(0, o.guestTarget + o.existingTarget - o.builtTotal) : null} group />
          <td className="px-3 py-2" colSpan={canEdit ? 3 : 2} />
        </tr>
      ))}
    </>
  );
}

function Num({ v, group, bold }: { v: number; group?: boolean; bold?: boolean }) {
  return <td className={cn(TD, "text-right font-mono tabular-nums", group && GROUP, bold && "font-semibold", !v && "text-muted-foreground")}>{v || "—"}</td>;
}
function OwnerNum({ v, group }: { v: number | null; group?: boolean }) {
  return <td className={cn("px-3 py-2 text-right font-mono tabular-nums text-muted-foreground", group && GROUP)}>{v ? v : "—"}</td>;
}
function BuiltCells({ b, total, onClick }: { b: PlanBuilt; total: number; onClick?: () => void }) {
  const cell = (v: number, group = false, strong = false) => (
    <td className={cn(TD, "text-right font-mono tabular-nums", group && GROUP, strong && "font-semibold", !v && "text-muted-foreground")}>
      {v && onClick ? <button type="button" onClick={onClick} className="hover:text-[#5B45E0] hover:underline dark:hover:text-[#9C88FF]">{v}</button> : v || "—"}
    </td>
  );
  return <>{cell(b.guestFree, true)}{cell(b.guestPaid)}{cell(b.existingFree)}{cell(b.existingPaid)}{cell(b.unset)}{cell(total, false, true)}</>;
}

// ---- dialogs -------------------------------------------------------------

function KeywordDialog({ planId, row, onClose }: { planId: string; row: PlanKeywordRow | null; onClose: () => void }) {
  const router = useRouter();
  const [keyword, setKeyword] = useState(row?.keyword ?? "");
  const [volume, setVolume] = useState(row?.usVolume != null ? String(row.usVolume) : "");
  const [guest, setGuest] = useState(String(row?.guestTarget ?? 0));
  const [existing, setExisting] = useState(String(row?.existingTarget ?? 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const int = (s: string) => Math.max(0, parseInt(s.replace(/[,\s]/g, ""), 10) || 0);

  const save = async () => {
    if (!keyword.trim() || busy) return;
    setBusy(true); setError(null);
    const r = await saveBacklinkPlanKeyword({ plan_id: planId, keyword_id: row?.id, keyword, us_volume: volume.trim() ? int(volume) : null, guest_target: int(guest), existing_target: int(existing) });
    setBusy(false);
    if (!r.ok) { setError(r.error ?? "Could not save."); return; }
    toast.success(row ? "Keyword saved." : "Keyword added.");
    onClose(); router.refresh();
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{row ? "Edit keyword" : "Add keyword"}</DialogTitle>
          <DialogDescription>A backlink counts when its link text is exactly this keyword (capital letters don&apos;t matter).</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <L label="Keyword (link text)"><Input value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={300} /></L>
          <L label="Monthly searches (US)"><Input value={volume} onChange={(e) => setVolume(e.target.value)} inputMode="numeric" placeholder="Optional" /></L>
          <div className="grid grid-cols-2 gap-3">
            <L label="Guest posts planned"><Input value={guest} onChange={(e) => setGuest(e.target.value)} inputMode="numeric" /></L>
            <L label="Existing-article links planned"><Input value={existing} onChange={(e) => setExisting(e.target.value)} inputMode="numeric" /></L>
          </div>
          {error && <p className="text-xs text-error-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="brand" onClick={save} disabled={busy || !keyword.trim()} className="gap-1.5">{busy && <Loader2 className="size-3.5 animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SplitDialog({ planId, row, members, onClose }: { planId: string; row: PlanKeywordRow; members: Member[]; onClose: () => void }) {
  const router = useRouter();
  const initial = Object.fromEntries(row.owners.filter((o) => o.hasShare).map((o) => [o.profileId, { g: String(o.guestTarget), e: String(o.existingTarget) }]));
  const [shares, setShares] = useState<Record<string, { g: string; e: string }>>(initial);
  const [busy, setBusy] = useState(false);
  const int = (s: string | undefined) => Math.max(0, parseInt((s ?? "").replace(/[,\s]/g, ""), 10) || 0);
  const totalG = members.reduce((s, m) => s + int(shares[m.id]?.g), 0);
  const totalE = members.reduce((s, m) => s + int(shares[m.id]?.e), 0);
  const setOne = (id: string, k: "g" | "e", v: string) => setShares((p) => ({ ...p, [id]: { g: p[id]?.g ?? "", e: p[id]?.e ?? "", [k]: v } }));

  const save = async () => {
    setBusy(true);
    const r = await saveBacklinkPlanSplit({ plan_id: planId, keyword_id: row.id, shares: members.map((m) => ({ profile_id: m.id, guest_target: int(shares[m.id]?.g), existing_target: int(shares[m.id]?.e) })) });
    setBusy(false);
    if (!r.ok) { toast.error(r.error ?? "Could not save the split."); return; }
    toast.success("Split saved.");
    onClose(); router.refresh();
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Split &ldquo;{row.keyword}&rdquo;</DialogTitle>
          <DialogDescription>Planned: {row.guestTarget} guest posts + {row.existingTarget} existing-article links = {row.total}. Leave someone at 0 to leave them out.</DialogDescription>
        </DialogHeader>
        <table className="w-full text-[13px]">
          <thead className="text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr><th className="py-1.5 text-left font-semibold">Owner</th><th className="py-1.5 text-right font-semibold">Guest posts</th><th className="py-1.5 text-right font-semibold">Existing articles</th></tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {members.map((m) => (
              <tr key={m.id}>
                <td className="py-1.5 text-foreground">{m.name}</td>
                <td className="py-1.5"><Input value={shares[m.id]?.g ?? ""} onChange={(e) => setOne(m.id, "g", e.target.value)} inputMode="numeric" placeholder="0" className="ml-auto h-8 w-20 text-right" /></td>
                <td className="py-1.5"><Input value={shares[m.id]?.e ?? ""} onChange={(e) => setOne(m.id, "e", e.target.value)} inputMode="numeric" placeholder="0" className="ml-auto h-8 w-20 text-right" /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="pt-2">Split so far</td>
              <td className={cn("pt-2 text-right", totalG !== row.guestTarget && "text-warning-700 dark:text-warning-300")}>{totalG} of {row.guestTarget}</td>
              <td className={cn("pt-2 text-right", totalE !== row.existingTarget && "text-warning-700 dark:text-warning-300")}>{totalE} of {row.existingTarget}</td>
            </tr>
          </tfoot>
        </table>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="brand" onClick={save} disabled={busy} className="gap-1.5">{busy && <Loader2 className="size-3.5 animate-spin" />} Save split</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinksDialog({ row, onClose }: { row: PlanKeywordRow; onClose: () => void }) {
  const kind = (l: PlanLink) => (l.kind === "guest" ? "Guest post" : l.kind === "existing" ? "Existing article" : "Type not set");
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[720px] [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Links built for &ldquo;{row.keyword}&rdquo;</DialogTitle>
          <DialogDescription>{row.builtTotal} of {row.total} planned{row.extra ? `, ${row.extra} extra` : ""}. Oldest first; the ones after the planned total are the extra ones.</DialogDescription>
        </DialogHeader>
        <table className="w-full text-[12.5px]">
          <thead className="text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr><th className="py-1.5 text-left font-semibold">#</th><th className="py-1.5 text-left font-semibold">Date</th><th className="py-1.5 text-left font-semibold">Site</th><th className="py-1.5 text-left font-semibold">Type</th><th className="py-1.5 text-left font-semibold">Owner</th></tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {row.links.map((l, i) => (
              <tr key={l.id} className={cn(i >= row.total && "bg-success-500/5")}>
                <td className="py-1.5 text-muted-foreground">{i + 1}</td>
                <td className="py-1.5 whitespace-nowrap">{fmtDate(l.date)}</td>
                <td className="py-1.5 [overflow-wrap:anywhere]"><a href={l.backlinkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[#5B45E0] hover:underline dark:text-[#7B62FF]">{l.website}<ExternalLink className="size-3 shrink-0" /></a></td>
                <td className="py-1.5">{kind(l)} · {l.paid ? "Paid" : "Free"}</td>
                <td className="py-1.5">{l.ownerName ?? "—"}{i >= row.total && <span className="ml-1 text-[11px] font-semibold text-success-700 dark:text-success-400">extra</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DialogContent>
    </Dialog>
  );
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>{children}</label>;
}
