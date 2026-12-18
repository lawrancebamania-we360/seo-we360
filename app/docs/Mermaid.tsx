"use client";

import { useEffect } from "react";

/**
 * Upgrades ```mermaid fenced code blocks (rendered by marked as
 * <pre><code class="language-mermaid">) into SVG diagrams after hydration.
 * Loads mermaid lazily so it never touches SSR/the build, and leaves the raw
 * code block in place if a diagram fails to parse.
 */
export function Mermaid() {
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const blocks = Array.from(
        document.querySelectorAll<HTMLElement>("pre > code.language-mermaid"),
      );
      if (blocks.length === 0) return;

      try {
        const mermaid = (await import("mermaid")).default;
        const dark = document.documentElement.classList.contains("dark");
        mermaid.initialize({
          startOnLoad: false,
          theme: dark ? "dark" : "default",
          securityLevel: "strict",
          fontFamily: "var(--font-sans), ui-sans-serif, system-ui, sans-serif",
        });

        for (let i = 0; i < blocks.length; i++) {
          if (cancelled) return;
          const code = blocks[i];
          const pre = code.parentElement;
          if (!pre) continue;
          const source = code.textContent ?? "";
          try {
            const { svg } = await mermaid.render(`mmd-${i}-${Date.now()}`, source);
            if (cancelled) return;
            const wrap = document.createElement("div");
            wrap.className = "mermaid-rendered";
            wrap.innerHTML = svg;
            pre.replaceWith(wrap);
          } catch {
            // Leave the fenced code visible if this diagram can't be parsed.
          }
        }
      } catch {
        // mermaid failed to load — the code blocks stay readable as text.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
