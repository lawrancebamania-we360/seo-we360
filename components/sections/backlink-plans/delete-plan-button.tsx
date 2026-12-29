"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteBacklinkPlan } from "@/lib/actions/backlink-plans";

export function DeletePlanButton({ projectId, planId, name }: { projectId: string; planId: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const del = async () => {
    if (busy || !confirm(`Delete "${name}"? Its keywords and owner splits are deleted too. Backlinks themselves are not touched.`)) return;
    setBusy(true);
    const r = await deleteBacklinkPlan({ project_id: projectId, plan_id: planId });
    setBusy(false);
    if (!r.ok) { toast.error(r.error ?? "Could not delete the plan."); return; }
    toast.success("Plan deleted.");
    router.push("/dashboard/link-building/plans");
  };
  return (
    <Button size="sm" variant="outline" className="gap-1.5 text-error-600 hover:text-error-700" onClick={del} disabled={busy}>
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Delete
    </Button>
  );
}
