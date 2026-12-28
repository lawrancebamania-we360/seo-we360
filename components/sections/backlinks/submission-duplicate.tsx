"use client";

// BS-2 / BS-3: the ⚠ Duplicate pill on a submission whose post link was logged
// before, the box listing those earlier submissions, and the warning shown in
// the Add submission form.

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toExternalUrl } from "@/lib/url";
import type { SubmissionUse } from "@/lib/backlinks/submission-link";

const fmtDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const siteName = (s: SubmissionUse["site"]) => (s === "airtask" ? "Airtask" : "We360");

export function SubmissionDuplicatePill({ uses }: { uses: SubmissionUse[] }) {
  const [open, setOpen] = useState(false);
  if (!uses.length) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="This post link was logged before. Click to see where."
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-warning-300 bg-warning-50 px-2 py-0.5 text-[10.5px] font-semibold text-warning-700 hover:bg-warning-100 dark:border-warning-500/40 dark:bg-warning-500/15 dark:text-warning-300">
        <AlertTriangle className="size-3" /> Duplicate
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[620px] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>Duplicate submission link</DialogTitle>
            <DialogDescription>This post link was already logged {uses.length === 1 ? "once" : `${uses.length} times`} before.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2.5">
            {uses.map((u) => {
              const link = toExternalUrl(u.submissionUrl);
              return (
                <li key={u.id} className="rounded-lg border border-border p-3 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/dashboard/backlinks/${u.websiteId}?site=${u.site}`} className="font-semibold text-[#5B45E0] hover:underline dark:text-[#7B62FF]">{u.platform || "Platform"}</Link>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-semibold text-muted-foreground">{siteName(u.site)}</span>
                  </div>
                  <dl className="mt-1.5 grid grid-cols-[96px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[12.5px]">
                    <dt className="text-muted-foreground">Submitted on</dt><dd className="text-foreground">{fmtDate(u.submissionDate)}</dd>
                    <dt className="text-muted-foreground">Owner</dt><dd className="text-foreground">{u.ownerName ?? "—"}</dd>
                    <dt className="text-muted-foreground">We360 blog</dt>
                    <dd className="[overflow-wrap:anywhere]">{u.blogPostUrl
                      ? <a href={toExternalUrl(u.blogPostUrl) ?? u.blogPostUrl} target="_blank" rel="noopener noreferrer" className="text-[#5B45E0] hover:underline dark:text-[#7B62FF]">{u.blogPostLabel}</a>
                      : <span className="text-muted-foreground">NA</span>}</dd>
                    <dt className="text-muted-foreground">Post link</dt>
                    <dd className="[overflow-wrap:anywhere]">{link ? <a href={link} target="_blank" rel="noopener noreferrer" className="text-[#5B45E0] hover:underline dark:text-[#7B62FF]">{link.replace(/^https?:\/\/(www\.)?/i, "")}</a> : u.submissionUrl}</dd>
                  </dl>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The yellow warning under the link field in Add submission. */
export function SubmissionDuplicateWarning({ uses }: { uses: SubmissionUse[] }) {
  if (!uses.length) return null;
  return (
    <div className="mt-2 rounded-md border border-warning-300 bg-warning-50 px-3 py-2 text-[12.5px] text-warning-800 dark:border-warning-500/40 dark:bg-warning-500/10 dark:text-warning-300">
      <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-3.5" /> This post link was already logged {uses.length === 1 ? "once" : `${uses.length} times`}</div>
      <ul className="mt-1 space-y-0.5">
        {uses.map((u) => (
          <li key={u.id} className="[overflow-wrap:anywhere]">{fmtDate(u.submissionDate)} · {u.platform} ({siteName(u.site)}) · {u.ownerName ?? "No owner"}</li>
        ))}
      </ul>
      <p className="mt-1 text-[11.5px] opacity-80">You can still add it; it will be marked Duplicate.</p>
    </div>
  );
}
