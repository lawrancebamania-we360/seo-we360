import type { Metadata } from "next";
import { marked } from "marked";
import onboarding from "./onboarding.json";
import { Mermaid } from "./Mermaid";
import { Scrollspy } from "./Scrollspy";
import styles from "./docs.module.css";

export const metadata: Metadata = {
  title: "Developer Onboarding",
  description: "A map of the SEO · we360 dashboard codebase for new developers.",
};

marked.setOptions({ gfm: true, breaks: false });

function slugify(text: string, used: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^\w]+/g, "-")
      .replace(/^-+|-+$/g, "") || "section";
  const n = used.get(base) ?? 0;
  used.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

interface TocEntry {
  level: number;
  text: string;
  slug: string;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// Render the markdown, inject stable ids on h2/h3, and build the side index
// from the same slugs. Runs at build time (static page).
function render(md: string): { html: string; toc: TocEntry[] } {
  let html = marked.parse(md) as string;
  const toc: TocEntry[] = [];
  const used = new Map<string, number>();
  html = html.replace(/<h([23])>([\s\S]*?)<\/h\1>/g, (_m, lvl: string, inner: string) => {
    const text = decodeEntities(inner.replace(/<[^>]+>/g, "").trim());
    const slug = slugify(text, used);
    toc.push({ level: Number(lvl), text, slug });
    return `<h${lvl} id="${slug}">${inner}</h${lvl}>`;
  });
  return { html, toc };
}

export default function DocsPage() {
  const { html, toc } = render(onboarding.md);
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarInner}>
          <div className={styles.kicker}>
            SEO <span className={styles.brand}>we360</span>
          </div>
          <div className={styles.sidebarTitle}>Developer Onboarding</div>
          <nav className={styles.toc} aria-label="Contents">
            {toc.map((t) => (
              <a
                key={t.slug}
                href={`#${t.slug}`}
                data-slug={t.slug}
                className={t.level === 3 ? styles.tocSub : styles.tocItem}
              >
                {t.text}
              </a>
            ))}
          </nav>
        </div>
      </aside>

      <main className={styles.main}>
        <article className={styles.docs} dangerouslySetInnerHTML={{ __html: html }} />
      </main>

      <Mermaid />
      <Scrollspy />
    </div>
  );
}
