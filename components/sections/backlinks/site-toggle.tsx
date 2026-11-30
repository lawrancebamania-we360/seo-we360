"use client";

// TT-15: We360 / Airtask toggle on Backlink Submissions. Sets ?site= (keeping
// the date filter), and the page lists only that site's submissions.

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";

const SITES = [["we360", "We360"], ["airtask", "Airtask"]] as const;

export function SiteToggle({ value }: { value: "we360" | "airtask" }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const pick = (site: "we360" | "airtask") => {
    if (site === value) return;
    const next = new URLSearchParams(searchParams.toString());
    if (site === "we360") next.delete("site"); else next.set("site", site);
    const qs = next.toString();
    startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname));
  };

  return (
    <div className="inline-flex items-center gap-1.5">
      <div role="radiogroup" aria-label="Show submissions for" className="inline-flex rounded-lg border border-border bg-background p-0.5">
        {SITES.map(([v, label]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => pick(v)}
            className={value === v
              ? "rounded-md bg-[#5B45E0] px-3 py-1 text-xs font-semibold text-white"
              : "rounded-md px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"}>
            {label}
          </button>
        ))}
      </div>
      {pending && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />}
    </div>
  );
}
