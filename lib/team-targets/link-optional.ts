// TT-30: people whose tasks don't need a link when logged. Lawrance writes the
// page content and Soumya designs it; Dinesh uploads the page and adds the URL
// on his own task. Matched on first name (profiles.name). Client-safe.

const LINK_OPTIONAL_FIRST_NAMES = new Set(["lawrance", "soumya"]);

export function isLinkOptionalPerson(name: string | null | undefined): boolean {
  const first = (name ?? "").trim().split(/\s+/)[0]?.toLowerCase();
  return !!first && LINK_OPTIONAL_FIRST_NAMES.has(first);
}

/**
 * A log's link is optional when the task's owner is one of those people, or
 * the person logging is one of them and co-owns the task.
 */
export function isLinkOptionalTask(args: {
  ownerName: string | null | undefined;
  loggerName: string | null | undefined;
  loggerIsCoOwner: boolean;
}): boolean {
  return isLinkOptionalPerson(args.ownerName) || (args.loggerIsCoOwner && isLinkOptionalPerson(args.loggerName));
}
