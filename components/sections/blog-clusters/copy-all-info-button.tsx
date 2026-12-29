"use client";

// BC-12: the single "Copy All Info" button for one post. The text is built
// only when clicked (lib/blog-clusters/copy-all-info).

import { useState } from "react";
import { toast } from "sonner";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CopyAllInfoButton({ text, compact, disabled, disabledReason, label = "Copy All Info", title, copiedText = "Copied all info for this post. Paste it into Claude." }: {
  text: () => string;
  /** Button text (full mode). */
  label?: string;
  /** Hover text when enabled. */
  title?: string;
  /** Toast after copying. */
  copiedText?: string;
  /** Icon only (table rows). */
  compact?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [done, setDone] = useState(false);
  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    try {
      await navigator.clipboard.writeText(text());
      setDone(true);
      setTimeout(() => setDone(false), 1500);
      toast.success(copiedText);
    } catch {
      toast.error("Couldn't copy - try again.");
    }
  };
  if (compact) {
    return (
      <button type="button" onClick={copy} disabled={disabled} title={disabled ? disabledReason : title ?? "Copy All Info: everything about this post, ready for Claude"}
        className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40">
        {done ? <Check className="size-3.5 text-success-600" /> : <Copy className="size-3.5" />}
      </button>
    );
  }
  return (
    <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={copy} disabled={disabled} title={disabled ? disabledReason : title}>
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {label}
    </Button>
  );
}
