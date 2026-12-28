// RC-1: which Reddit thread a link points to, so the same thread is caught
// whatever form the link takes (www / old / new / np / mobile reddit, http or
// https, trailing slash, ?utm, a link to one comment, redd.it short links).
// A share link (/r/<sub>/s/<code>) hides the thread: the server opens it to
// find the real link (resolveRedditShareLink, server only). Client-safe.

const REDDIT_HOST = /(^|\.)reddit\.com$/i;

function parse(url: string | null | undefined): URL | null {
  const t = (url ?? "").trim();
  if (!t) return null;
  try { return new URL(/^https?:\/\//i.test(t) ? t : `https://${t.replace(/^\/+/, "")}`); } catch { return null; }
}

/** The thread's id (e.g. "1k2y6re"), lower-case, or null when it isn't a Reddit thread link. */
export function redditThreadId(url: string | null | undefined): string | null {
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  if (host === "redd.it" || host === "www.redd.it") {
    const id = u.pathname.split("/").filter(Boolean)[0];
    return id && /^[a-z0-9]+$/i.test(id) ? id.toLowerCase() : null;
  }
  if (!REDDIT_HOST.test(host)) return null;
  const m = /\/comments\/([a-z0-9]+)(?:\/|$)/i.exec(u.pathname);
  return m ? m[1].toLowerCase() : null;
}

/** A reddit.com share link (/r/<sub>/s/<code>) - it has to be opened to find the thread. */
export function isRedditShareLink(url: string | null | undefined): boolean {
  const u = parse(url);
  return !!u && REDDIT_HOST.test(u.hostname) && /^\/r\/[^/]+\/s\/[a-z0-9]+/i.test(u.pathname);
}

/** One earlier use of the same thread, shown in the Duplicate box. */
export interface RedditThreadUse {
  itemId: string;
  clusterId: string;
  monthLabel: string;
  prompt: string;
  ownerName: string | null;
  redditLink: string | null;
  example: string | null;
  published: boolean;
  createdAt: string;
}
