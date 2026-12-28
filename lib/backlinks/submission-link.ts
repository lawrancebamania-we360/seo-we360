// BS-1: the same submission post link, whatever small differences it has:
// http/https, www, a trailing slash, letter case, utm/tracking parameters and
// #anchors. Other query parameters stay (some platforms put the post id there,
// e.g. ?p=123). The We360 blog a post links to is never compared. Client-safe.

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|ref|ref_src|source|share|si|igshid|mc_[a-z]+)$/i;

/** A comparison key for a submission's post link, or null when it isn't a link. */
export function submissionLinkKey(url: string | null | undefined): string | null {
  const t = (url ?? "").trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t.replace(/^\/+/, "")}`);
    if (!u.hostname.includes(".")) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "").toLowerCase();
    const params = [...u.searchParams.entries()]
      .filter(([k]) => !TRACKING.test(k))
      .map(([k, v]) => `${k.toLowerCase()}=${v}`)
      .sort();
    return `${host}${path}${params.length ? `?${params.join("&")}` : ""}`;
  } catch {
    return null;
  }
}

/** One earlier submission of the same post link, shown in the Duplicate box. */
export interface SubmissionUse {
  id: string;
  websiteId: string;
  platform: string;
  site: "we360" | "airtask";
  submissionDate: string;
  submissionUrl: string;
  blogPostLabel: string;
  blogPostUrl: string | null;
  ownerName: string | null;
  createdAt: string;
}
