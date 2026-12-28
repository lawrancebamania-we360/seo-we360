"use client";

// BC-6 / BC-7: the paste dialogs' "Download format" button and the column
// mapping panel - every column from the pasted header row, with the dashboard
// field it goes to (matched automatically, changeable, or Ignore).

import { useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { applyMapping, formatCsv, isKnownExtra, mappingOptions, pastedHeaders, resolveMapping, unrecognisedColumns } from "@/lib/blog-clusters/columns";

const OPTIONS = mappingOptions();

export function DownloadFormatButton({ className }: { className?: string }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([`\uFEFF${formatCsv()}`], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "blog-cluster-format.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Button type="button" variant="outline" size="sm" className={cn("gap-1.5", className)} onClick={download}>
      <Download className="size-3.5" /> Download format
    </Button>
  );
}

/**
 * State for one paste box: the person's mapping choices, kept only while the
 * header row stays the same (a new paste starts from the automatic match).
 */
export function useColumnMapping(text: string, opts: { slugIsEnough?: boolean } = {}) {
  const headers = pastedHeaders(text);
  const key = headers.join("\t");
  const [choice, setChoice] = useState<{ key: string; map: Record<number, string> }>({ key: "", map: {} });
  const overrides = choice.key === key ? choice.map : {};
  const mapping = resolveMapping(headers, overrides);
  const hasRows = text.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim()).length > 1;
  return {
    headers,
    mapping,
    hasRows,
    /** Import can run: the Content Title (or, for bulk paste, the URL Slug) has a column. */
    titleMapped: mapping.includes("content title") || (!!opts.slugIsEnough && mapping.includes("url slug")),
    slugIsEnough: !!opts.slugIsEnough,
    set: (i: number, value: string) => setChoice({ key, map: { ...overrides, [i]: value } }),
    /** The paste to send to the server, with the header row rewritten to the mapping. */
    mappedText: () => applyMapping(text, mapping),
  };
}

export function ColumnMapper({ state }: { state: ReturnType<typeof useColumnMapping> }) {
  const { headers, mapping, hasRows, titleMapped, slugIsEnough, set } = state;
  const [showAll, setShowAll] = useState(false);
  if (!headers.length || !hasRows) return null;
  // BC-8: only columns we couldn't place are shown; the rest sit behind "Show all columns".
  const unknown = unrecognisedColumns(headers);
  const needsLook = unknown.length > 0 || !titleMapped;
  const used = mapping.filter(Boolean).length;
  const unused = headers.length - used;
  const rows = showAll ? headers.map((_, i) => i) : unknown;

  return (
    <div className="mt-3 rounded-lg border border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-3 py-2">
        {needsLook ? (
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-warning-800 dark:text-warning-300">
            <AlertTriangle className="size-3.5" />
            {unknown.length ? `${unknown.length} column${unknown.length === 1 ? "" : "s"} not recognised - pick where ${unknown.length === 1 ? "it goes" : "they go"}` : "Columns need a look"}
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
            <Check className="size-3.5 text-success-600" /> All columns matched
            <span className="font-normal text-muted-foreground">· {used} used{unused ? `, ${unused} not needed` : ""}</span>
          </span>
        )}
        <button type="button" onClick={() => setShowAll((v) => !v)}
          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5B45E0] hover:underline dark:text-[#7B62FF]">
          {showAll ? <>Hide all columns <ChevronUp className="size-3" /></> : <>Show all columns ({headers.length}) <ChevronDown className="size-3" /></>}
        </button>
      </div>
      {!titleMapped && (
        <p className="flex items-center gap-1.5 border-t border-border bg-warning-50 px-3 py-1.5 text-[12px] font-medium text-warning-800 dark:bg-warning-500/10 dark:text-warning-300">
          <AlertTriangle className="size-3.5" /> Pick which column is the Content Title{slugIsEnough ? " (or URL Slug)" : ""} to import.{!showAll && !unknown.length ? " Click Show all columns." : ""}
        </p>
      )}
      {rows.length > 0 && (
        <div className="max-h-64 overflow-y-auto border-t border-border">
          <table className="w-full text-[12.5px]">
            <thead className="sticky top-0 bg-background text-[10.5px] uppercase tracking-wider text-muted-foreground">
              <tr><th className="px-3 py-1.5 text-left font-semibold">Your column</th><th className="px-3 py-1.5 text-left font-semibold">Goes to</th></tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map((i) => {
                const h = headers[i];
                return (
                  <tr key={i} className={cn(unknown.includes(i) && showAll && "bg-warning-50/60 dark:bg-warning-500/5")}>
                    <td className="px-3 py-1.5 text-foreground [overflow-wrap:anywhere]">
                      {h || <span className="text-muted-foreground">(empty header)</span>}
                      {!mapping[i] && isKnownExtra(h) && <span className="ml-1.5 text-[11px] text-muted-foreground">not needed</span>}
                    </td>
                    <td className="px-3 py-1.5">
                      <select value={mapping[i]} onChange={(e) => set(i, e.target.value)} aria-label={`Field for column ${h}`}
                        className={cn("h-8 w-full rounded-md border border-border bg-background px-2 text-[12.5px] outline-none focus:border-primary/40", !mapping[i] && "text-muted-foreground")}>
                        <option value="">Ignore</option>
                        {OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
