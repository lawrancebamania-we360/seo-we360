"use client";

import { useEffect } from "react";

/**
 * Highlights the current section in the side index as you scroll. Purely
 * additive — the anchor links work without it; if IntersectionObserver is
 * missing or anything throws, the index still functions.
 */
export function Scrollspy() {
  useEffect(() => {
    try {
      const links = Array.from(
        document.querySelectorAll<HTMLAnchorElement>("[data-slug]"),
      );
      if (links.length === 0 || typeof IntersectionObserver === "undefined") return;

      const bySlug = new Map<string, HTMLAnchorElement>();
      const heads: HTMLElement[] = [];
      for (const link of links) {
        const slug = link.getAttribute("data-slug");
        if (!slug) continue;
        bySlug.set(slug, link);
        const h = document.getElementById(slug);
        if (h) heads.push(h);
      }
      if (heads.length === 0) return;

      let active: HTMLAnchorElement | null = null;
      const setActive = (slug: string) => {
        const link = bySlug.get(slug);
        if (!link || link === active) return;
        active?.classList.remove("toc-active");
        link.classList.add("toc-active");
        active = link;
      };

      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) setActive((entry.target as HTMLElement).id);
          }
        },
        { rootMargin: "0px 0px -72% 0px", threshold: 0 },
      );
      heads.forEach((h) => observer.observe(h));
      return () => observer.disconnect();
    } catch {
      // No-op: the index still works as plain anchor links.
    }
  }, []);

  return null;
}
