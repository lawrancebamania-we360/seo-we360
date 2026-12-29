"use client";

// BP-1: create or edit a Backlinks Plan (name, target URL, start and end date). Admins only.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { saveBacklinkPlan } from "@/lib/actions/backlink-plans";

export interface PlanFormValues { name: string; targetUrl: string; startDate: string; endDate: string }

export function PlanFormDialog({ projectId, plan }: { projectId: string; plan?: PlanFormValues & { id: string } }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<PlanFormValues>({ name: "", targetUrl: "", startDate: "", endDate: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof PlanFormValues, val: string) => setV((p) => ({ ...p, [k]: val }));

  const openDialog = () => {
    setV(plan ? { name: plan.name, targetUrl: plan.targetUrl, startDate: plan.startDate, endDate: plan.endDate } : { name: "", targetUrl: "", startDate: "", endDate: "" });
    setError(null);
    setOpen(true);
  };
  const ok = v.name.trim() && v.targetUrl.trim() && v.startDate && v.endDate;

  const save = async () => {
    if (!ok || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await saveBacklinkPlan({ project_id: projectId, plan_id: plan?.id, name: v.name, target_url: v.targetUrl, start_date: v.startDate, end_date: v.endDate });
      if (!r.ok || !r.id) { setError(r.error ?? "Could not save the plan."); return; }
      toast.success(plan ? "Plan saved." : "Plan created. Add its keywords next.");
      setOpen(false);
      if (plan) router.refresh(); else router.push(`/dashboard/link-building/plans/${r.id}`);
    } finally { setBusy(false); }
  };

  return (
    <>
      {plan
        ? <Button size="sm" variant="outline" className="gap-1.5" onClick={openDialog}><Pencil className="size-3.5" /> Edit plan</Button>
        : <Button size="sm" variant="brand" className="gap-1.5" onClick={openDialog}><Plus className="size-3.5" /> New plan</Button>}
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{plan ? "Edit plan" : "New backlinks plan"}</DialogTitle>
            <DialogDescription>Backlinks count toward the plan when they point to this URL with one of the plan&apos;s keywords as link text, from the start date on.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field label="Plan name"><Input value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Plan for Ranking Employee Monitoring Keyword" maxLength={200} /></Field>
            <Field label="Target URL"><Input value={v.targetUrl} onChange={(e) => set("targetUrl", e.target.value)} placeholder="https://www.we360.ai/solutions/employee-monitoring/" maxLength={2000} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start date"><Input type="date" value={v.startDate} onChange={(e) => set("startDate", e.target.value)} /></Field>
              <Field label="End date (deadline)"><Input type="date" value={v.endDate} min={v.startDate || undefined} onChange={(e) => set("endDate", e.target.value)} /></Field>
            </div>
            <p className="text-[11.5px] text-muted-foreground">Links built after the end date still count; the end date is the deadline.</p>
            {error && <p className="text-xs text-error-600">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button variant="brand" onClick={save} disabled={!ok || busy} className="gap-1.5">{busy && <Loader2 className="size-3.5 animate-spin" />} {plan ? "Save" : "Create plan"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>{children}</label>;
}
