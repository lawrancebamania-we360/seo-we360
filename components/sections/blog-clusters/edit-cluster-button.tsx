"use client";

// BC-1: "Edit cluster" - rename the cluster (its heading) and add, update or
// remove its blogs / guides in one place. Each post edits with the same form as
// Add details; Blog/Guide switches in place; Remove asks first.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { KindSelect } from "@/components/sections/content-pipeline/item-controls";
import { AddClusterPostButton } from "@/components/sections/blog-clusters/add-cluster-post-button";
import { ClusterItemDetailsButton } from "@/components/sections/blog-clusters/cluster-item-details-button";
import { ConfirmDialog } from "@/components/sections/blog-clusters/confirm-dialog";
import { deleteClusterItem, renameBlogCluster } from "@/lib/actions/blog-clusters";
import type { BlogClusterItemRow } from "@/lib/data/blog-clusters";

export function EditClusterButton({ projectId, clusterId, clusterName, items }: {
  projectId: string;
  clusterId: string;
  clusterName: string;
  items: BlogClusterItemRow[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(clusterName);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<BlogClusterItemRow | null>(null);
  const [removePending, setRemovePending] = useState(false);

  const nameChanged = name.trim() !== clusterName && name.trim().length > 0;

  const saveName = async () => {
    if (!nameChanged || saving) return;
    setSaving(true);
    try {
      const r = await renameBlogCluster({ project_id: projectId, cluster_id: clusterId, cluster_name: name.trim() });
      if (!r.ok) { toast.error(r.error ?? "Could not rename the cluster."); return; }
      toast.success("Cluster renamed.");
      router.refresh();
    } catch { toast.error("Something went wrong. Try again."); }
    finally { setSaving(false); }
  };

  const remove = async () => {
    if (!removing) return;
    setRemovePending(true);
    try {
      const r = await deleteClusterItem({ project_id: projectId, item_id: removing.id });
      if (!r.ok) { toast.error(r.error ?? "Could not remove the post."); return; }
      toast.success(`Removed "${removing.title}".`);
      setRemoving(null);
      router.refresh();
    } catch { toast.error("Something went wrong. Try again."); }
    finally { setRemovePending(false); }
  };

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="gap-1.5 shrink-0" onClick={() => { setName(clusterName); setOpen(true); }}>
        <Pencil className="size-3.5" /> Edit cluster
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] gap-4 overflow-y-auto overflow-x-hidden sm:max-w-[760px] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>Edit cluster</DialogTitle>
            <DialogDescription>Rename the cluster, and add, edit or remove its blogs and guides. Changes save as you make them.</DialogDescription>
          </DialogHeader>

          <div className="space-y-1">
            <Label htmlFor="edit-cluster-name" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Heading</Label>
            <div className="flex gap-2">
              <Input id="edit-cluster-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} className="h-9 text-[13px]"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void saveName(); } }} />
              <Button type="button" variant="brand" size="sm" className="h-9 gap-1.5" onClick={saveName} disabled={!nameChanged || saving}>
                {saving && <Loader2 className="size-3.5 animate-spin" />} Save name
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Posts · {items.length}</div>
              <AddClusterPostButton projectId={projectId} clusterId={clusterId} />
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              {items.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No posts yet. Add one above.</p>}
              <ul className="divide-y divide-border/60">
                {items.map((it, i) => (
                  <li key={it.id} className="flex items-center gap-2 px-3 py-2">
                    <span className="w-6 shrink-0 text-right font-mono text-[11.5px] tabular-nums text-muted-foreground">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-foreground" title={it.title}>{it.title}</div>
                      {it.urlSlug && <div className="truncate text-[11px] text-muted-foreground">{it.urlSlug}</div>}
                    </div>
                    <KindSelect projectId={projectId} itemId={it.id} kind={it.kind} />
                    <ClusterItemDetailsButton key={it.id} projectId={projectId} item={it} label="Edit" />
                    <Button type="button" variant="ghost" size="sm" className="size-8 p-0 text-muted-foreground hover:bg-error-50 hover:text-error-600"
                      onClick={() => setRemoving(it)} aria-label={`Remove ${it.title}`} title="Remove from cluster">
                      <Trash2 className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title="Remove this post from the cluster?"
        summary={<>&ldquo;{removing?.title}&rdquo; and its brief will be deleted from this cluster. This can&apos;t be undone.</>}
        confirmLabel="Remove post"
        tone="danger"
        pending={removePending}
        onConfirm={remove}
      >
        {removing?.taskId && <p>Its Sprint task stays as it is.</p>}
      </ConfirmDialog>
    </>
  );
}
