"use client";

// BL-2: everyone we've built backlinks with - one row per website (a person's
// details repeat across their websites), filled from what the team enters when
// adding a backlink. Search, and download the list as CSV.

import { useMemo, useState } from "react";
import { Download, ExternalLink, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toExternalUrl } from "@/lib/url";
import type { BacklinkCollaborator } from "@/lib/data/earned-backlinks";

const HEADERS = ["Name", "LinkedIn Profile", "Website", "Website Category", "Link Accept Type", "Email", "Country"] as const;

function toRow(c: BacklinkCollaborator): string[] {
  return [c.name ?? "", c.linkedinUrl ?? "", c.website, c.websiteCategory ?? "", c.linkTypes.join(", "), c.email ?? "", c.country ?? ""];
}

function downloadCsv(rows: BacklinkCollaborator[]) {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = [HEADERS.join(","), ...rows.map((c) => toRow(c).map(esc).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `backlink-collaborators-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function CollaboratorsButton({ collaborators, ready }: { collaborators: BacklinkCollaborator[]; ready: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? collaborators.filter((c) => toRow(c).some((v) => v.toLowerCase().includes(t))) : collaborators;
  }, [collaborators, q]);

  return (
    <>
      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOpen(true)}>
        <Users className="size-3.5" /> Collaborators
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] gap-3 overflow-hidden sm:max-w-[1100px]">
          <DialogHeader>
            <DialogTitle>Backlink collaborators · {collaborators.length}</DialogTitle>
            <DialogDescription>
              Everyone we&apos;ve built links with (paid links left out), one row per website. Filled in from the details added with each backlink.
            </DialogDescription>
          </DialogHeader>
          {!ready && (
            <p className="text-xs text-warning-700 dark:text-warning-400">
              Name, LinkedIn, category and country need a one-time database update (migration 20261207000001). Until then only website, link type and email show.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full max-w-xs">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, website, country..." className="h-8 pl-8 text-[13px]" />
            </div>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => downloadCsv(shown)} disabled={!shown.length}>
              <Download className="size-3.5" /> Download CSV{q.trim() ? ` (${shown.length})` : ""}
            </Button>
          </div>
          <div className="min-h-0 overflow-auto rounded-md border border-border" style={{ maxHeight: "min(62vh, 640px)" }}>
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 z-10 bg-muted/80 text-[11px] uppercase tracking-wider text-muted-foreground backdrop-blur">
                <tr>
                  <th className="w-10 px-2.5 py-2 text-left font-semibold">#</th>
                  {HEADERS.map((h) => <th key={h} className="px-2.5 py-2 text-left font-semibold">{h === "Link Accept Type" ? "Link type" : h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {shown.map((c, i) => (
                  <tr key={c.website} className="align-top">
                    <td className="px-2.5 py-2 font-mono text-[11.5px] text-muted-foreground">{i + 1}</td>
                    <td className="px-2.5 py-2 text-foreground">{c.name ?? <Dash />}</td>
                    <td className="max-w-[200px] px-2.5 py-2">
                      {c.linkedinUrl ? (
                        <a href={toExternalUrl(c.linkedinUrl) ?? c.linkedinUrl} target="_blank" rel="noopener noreferrer"
                          className="inline-flex max-w-full items-center gap-1 truncate text-[#5B45E0] hover:underline dark:text-[#7B62FF]" title={c.linkedinUrl}>
                          <span className="truncate">{c.linkedinUrl.replace(/^https?:\/\/(www\.)?/, "")}</span><ExternalLink className="size-3 shrink-0" />
                        </a>
                      ) : <Dash />}
                    </td>
                    <td className="px-2.5 py-2 font-medium text-foreground">
                      {c.website}
                      <div className="text-[11px] font-normal text-muted-foreground">{c.links} link{c.links === 1 ? "" : "s"}</div>
                    </td>
                    <td className="px-2.5 py-2 text-muted-foreground">{c.websiteCategory ?? <Dash />}</td>
                    <td className="px-2.5 py-2 text-muted-foreground">{c.linkTypes.length ? c.linkTypes.join(", ") : <Dash />}</td>
                    <td className="px-2.5 py-2 text-muted-foreground">{c.email ? <a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a> : <Dash />}</td>
                    <td className="px-2.5 py-2 text-muted-foreground">{c.country ?? <Dash />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <p className="px-3 py-8 text-center text-sm text-muted-foreground">{collaborators.length ? "No one matches that search." : "No backlinks added yet."}</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Dash() {
  return <span className="text-muted-foreground/60">—</span>;
}
