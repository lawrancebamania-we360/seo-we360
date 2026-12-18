# SEO · we360 — Developer Onboarding

A map of this codebase for a developer seeing it for the first time. Read top to bottom
once; after that use it as a reference. It is accurate to the code as of this commit — when
in doubt, the code wins, and please keep this file updated when you change the shape of the
app.

> This same document is served (read-only) at **`/docs`** on the running app.

---

## 1. What this is

An **internal SEO operations dashboard** for the we360.ai marketing team. It is not a
customer-facing product — it is the team's command centre for running SEO across five
pillars (SEO, AEO, GEO, SXO, AIO): planning content, tracking rankings and backlinks,
auditing the blog, watching competitors, measuring AI-answer visibility, and holding the
team to weekly output targets.

One company, **many projects** (a "project" is a site/brand the team works on). A signed-in
user picks an **active project**; almost everything on screen is scoped to it.

## 2. Tech stack

| Layer | Choice |
|---|---|
| Framework | **Next.js 16** (App Router, React Server Components) · React 19 · TypeScript |
| Styling | **Tailwind CSS v4** · fonts Poppins (UI) + JetBrains Mono (numbers/code) · light+dark via `ThemeProvider` |
| Data & auth | **Supabase** (Postgres + Row-Level Security + Auth) |
| Hosting | **Vercel** (`seo-we360.vercel.app`) |
| Scheduled jobs | GitHub Actions + Vercel, calling cron API routes |
| External data | Google Search Console + GA4, Ahrefs/Apify, HubSpot, Anthropic Claude, OpenAI, Perplexity, Resend |

> **Read before you code:** this repo pins a Next.js whose conventions may differ from what
> you remember. See `AGENTS.md` — it points you at `node_modules/next/dist/docs/` for the
> installed version's guides. Don't assume; check.

## 3. Architecture at a glance

```mermaid
flowchart TD
  User[Team member in browser] --> App[Next.js App Router on Vercel]

  subgraph Next[Next.js app]
    Pages[Server Components: app/dashboard/*] --> DataLayer[lib/data/* read loaders]
    Pages --> Actions[lib/actions/* server actions: writes]
    API[Route handlers: app/api/*] --> Integrations[lib/* integrations]
    Cron[Cron routes: app/api/cron/*] --> Integrations
  end

  DataLayer --> SB[(Supabase Postgres + RLS)]
  Actions --> SB
  Integrations --> SB
  Integrations --> Ext[External APIs: GSC, GA4, Ahrefs/Apify, HubSpot, Claude, Resend]

  Scheduler[GitHub Actions / Vercel schedules] --> Cron
```

Three ideas carry most of the app:

1. **Pages are thin; logic lives in `lib/`.** A page under `app/dashboard/<section>` is a
   Server Component that calls a **read loader** in `lib/data/` and renders a section
   component. It rarely contains business logic itself (that's why `app/` is only ~8K lines
   while `lib/` and `components/` are ~40K each).
2. **Reads and writes are separate.** Reads go through `lib/data/*` (one file per feature).
   Writes go through **server actions** in `lib/actions/*` — validated with zod, then written
   through the RLS Supabase client.
3. **The database enforces tenancy, not just the app.** Every project-scoped table has
   Row-Level Security keyed on `has_project_access(project_id)`. Even if app code forgets a
   filter, RLS keeps one project's data out of another's reach.

**Rendering model (why there's barely an API layer).** Pages and section components are
**React Server Components** by default: they run on the server, call the data layer directly,
and send finished HTML to the browser. Only the bits that need interactivity (forms, menus,
charts) are marked `"use client"`. So a page doesn't `fetch()` its own API — it just calls a
function in `lib/data/`. That's why `app/api/` is small and mostly crons/exports (§7).

**Where does new code go?** The one table to remember:

| You want to… | Put it in |
|---|---|
| Read data to show on a page | `lib/data/<feature>.ts` (RLS client) |
| Change data from a form/button | `lib/actions/<feature>.ts` (server action, zod-validated) |
| Build or change UI | `components/sections/<feature>/` |
| Add a page/route | `app/dashboard/<feature>/page.tsx` (thin — calls the loader) |
| A scheduled job, file export, OAuth, or external webhook | `app/api/...` route handler |
| Add a DB table or column | `supabase/migrations/` (see §6, §8) |
| Talk to an external service | `lib/<service>/` (`google`, `hubspot`, `apify`, `email`) |

## 4. How one request flows

Example: opening **Blog Clusters**.

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as app/dashboard/blog-clusters/page.tsx
  participant A as lib/auth/get-user
  participant D as lib/data/blog-clusters
  participant S as Supabase (RLS)

  B->>P: GET /dashboard/blog-clusters
  P->>A: getUserContext()
  A->>S: auth.getUser() + profile + projects
  A-->>P: user, activeProject, permissions
  P->>D: getBlogClusters(activeProject.id)
  D->>S: select ... (RLS: has_project_access)
  S-->>D: rows for this project only
  D-->>P: typed data
  P-->>B: rendered server component
```

A **mutation** (e.g. approving a GSC query) instead calls a **server action** in
`lib/actions/*`: it re-reads the user, validates input with zod, writes through the RLS
client scoped by `project_id`, and the page re-renders.

## 5. Repository map

```
app/
  layout.tsx            root layout (fonts, theme, noindex)
  page.tsx              redirects to /dashboard or /login
  login/ dev-login/     public auth entry points
  auth/                 auth callback handling
  dashboard/            THE APP — one folder per section (see §9), gated by its layout
  admin/                platform-admin screens
  api/                  route handlers: exports, cron jobs, OAuth, webhooks (see §7)
  docs/                 this document, served at /docs (public)

components/
  dashboard/            shell: sidebar, nav, user menu, theme
  sections/<feature>/   the big per-feature UI (mirrors dashboard sections)
  ui/                   shared primitives (buttons, dialogs, tables…)

lib/
  data/                 READ loaders, one file per feature (RLS client)
  actions/              WRITE server actions (zod + RLS client)
  auth/                 getUserContext, permissions, section-permissions, cron auth
  supabase/             client.ts (browser) · server.ts (RLS) · admin.ts (service role)
  google/ hubspot/ apify/ email/   external integrations
  <feature>/            feature logic (blog-clusters, ai-citation, backlinks, …)
  types/                shared TypeScript types (database, domain)
  env.ts                typed access to environment variables

supabase/migrations/    the schema, applied in timestamp order (see §6, §8)
```

## 6. The data layer in detail

**Three Supabase clients — pick the right one:**

| Client | File | Respects RLS? | Use for |
|---|---|---|---|
| Browser | `lib/supabase/client.ts` | yes | client components |
| Server (RLS) | `lib/supabase/server.ts` | yes | **default** — pages, loaders, server actions |
| Admin (service role) | `lib/supabase/admin.ts` | **no — bypasses RLS** | only cron jobs / trusted server tasks; every query must still filter by `project_id` |

Rule of thumb: reach for `server.ts`. Only use `admin.ts` when there is no signed-in user
(a cron) or you genuinely must bypass RLS — and then filter by project yourself.

**Three ways data moves — know which you need:**

| Need | Use | Lives in |
|---|---|---|
| Show data on a page | a **data loader** (read) | `lib/data/*`, called by a server component |
| A user changes data | a **server action** (write) | `lib/actions/*` (zod-validated), called from a form/button |
| Scheduled job, export, OAuth, or an external call | an **API route** | `app/api/*` (see §7) |

Most features only use the first two. The HTTP API in §7 is mainly crons, exports,
integrations, and a few on-demand AI actions — it is **not** how the pages load their data.

**Degrade-before-migrate:** migrations are applied **by hand** against the database, often
after the code that uses them is already live. So loaders are written to tolerate a missing
table/column and fall back (helpers: `isMissingColumn`, `isMissingTable`). Don't be surprised
by the tiered `select` fallbacks — that's why.

## 7. API reference

The HTTP API is the **minority** of the app (remember §6: pages load data directly, not via
these). It's here for crons, file exports, OAuth, and a few on-demand AI jobs. All handlers
live in `app/api/*` and return **JSON** unless noted. `[id]` in a path is a URL parameter.

**Who can call it (the "Auth" column):**

| Label | Means |
|---|---|
| **public** | no sign-in needed |
| **session** | any signed-in `@we360.ai` user |
| **admin** | an `admin` / `super_admin` (or platform-admin) user |
| **cron** | server-to-server: `Authorization: Bearer <CRON_SECRET>` |

> Several AI endpoints take `provider` (`claude`/`openai`) and an **optional** `apiKey`. Pass a
> key to use your own (BYOK); omit it to use the server's keys.

**On-demand actions** (a button in the UI, or a manual call):

| Method & path | Auth | What it does · key inputs |
|---|---|---|
| `POST /api/articles/generate` | session | Generate an article outline or full draft. Body: `targetKeyword`, `mode` (`outline`\|`full`), `secondaryKeywords[]`, `provider`, `apiKey?` |
| `POST /api/topic-cluster/generate` | admin | Build a topic cluster from a seed. Body: `seedKeyword`, `projectId`, `provider`, `apiKey` |
| `POST /api/topic-cluster/[id]/create-tasks` | admin | Turn a cluster's posts into Sprint tasks |
| `POST /api/keywords/suggest` | session | AI keyword ideas. Body: `domain`, `industry`, `count` (5–30), `provider`, `apiKey` |
| `POST /api/eeat/analyze` | admin | Run an E-E-A-T analysis. Body: `projectId`, `provider`, `apiKey` |
| `POST /api/audit/run-now` | admin | Run the blog/site audit now. Body: `project_id`, `max_urls?`, `include_blog_discovery?` |
| `POST /api/gsc/pull-opportunities` | admin | Pull GSC "striking-distance" ranking opportunities |
| `POST /api/competitors/[id]/analyze` | admin | Analyse one competitor |
| `POST /api/competitors/analyze-all` | admin | Analyse every competitor |
| `POST /api/competitors/site-health` | session | Competitor site-health check |
| `POST /api/tasks/[id]/verify` | admin | Mark a task's output verified |
| `POST\|GET /api/projects/[id]/kickoff` | admin | Run the new-project kickoff pipeline. Query: `phase?` (it calls itself per phase) |
| `GET /api/projects/[id]/ai-visibility/run-status` | admin | Poll an AI-visibility run. Query: `job_id?` |
| `POST /api/projects/[id]/refresh-competitor-keywords` | cron/admin | Refresh competitor keyword data |
| `POST /api/projects/[id]/refresh-intelligence` | cron/admin | Refresh competitor/market intelligence |

**Exports** (return a file download, not JSON):

| Method & path | Auth | What it does |
|---|---|---|
| `GET /api/blog-clusters/export` | session | Whole-project keyword workbook (xlsx) |
| `GET /api/blog-clusters/[id]/export` | session | One cluster's keywords (xlsx) |
| `GET /api/blog-clusters/[id]/gsc-queries/export` | session | A cluster's GSC queries + plan (xlsx) |
| `GET /api/profile/export` | session | Export the signed-in user's data |

**OAuth** (Google, per project):

| Method & path | Auth | What it does |
|---|---|---|
| `GET /api/oauth/google/start` | public | Begins the Google consent flow (redirects to Google) |
| `GET /api/oauth/google/callback` | public | Google returns here (`code`, `state`); stores the project's tokens |

**Admin & profile:**

| Method & path | Auth | What it does · key inputs |
|---|---|---|
| `PATCH /api/admin/settings` | admin | Platform settings. Body: `signup_open?`, `trial_enabled?`, `trial_days?`, `maintenance_mode?`, `internal_email_domains[]?` |
| `POST /api/admin/users/[id]/platform-admin` | admin | Grant/revoke platform-admin. Body: `platform_admin` (bool) |
| `PATCH /api/profile/preferences` | session | Set your preferred AI model. Body: `preferred_ai_model` |
| `POST /api/profile/delete` | session | Delete your account. Body: `confirm_email` |

**Cron jobs** (`app/api/cron/*`) — the scheduled backbone. Each checks the `CRON_SECRET`
bearer, uses the **admin client**, and loops over projects. They're triggered by GitHub
Actions / Vercel schedules (§ external), not called by hand.

| Cron route | Does |
|---|---|
| `GET\|POST /api/cron/daily-audit` | runs the blog/site audit |
| `GET\|POST /api/cron/url-metrics` | daily sitemap + URL snapshot (feeds the "is it live?" check) |
| `GET\|POST /api/cron/content-distribution` | pulls the team's own posts off blog platforms into Backlink Submissions |
| `GET\|POST /api/cron/influencer-posts` | scrapes LinkedIn collab engagement (Apify) |
| `GET\|POST /api/cron/cluster-gsc-queries` | pulls Search Console queries per cluster, routes them. Query: `?since=<ISO>` |
| `GET /api/cron/cluster-gsc-plan` | reads pages + Google top 3, plans title/meta per page (Claude). Query: `?since=<ISO>` |
| `GET\|POST /api/cron/monthly-intelligence` | monthly competitor/market intelligence refresh |
| `GET\|POST /api/cron/blog-discovery` | discovers new blog posts |
| `GET /api/cron/slack-targets` | posts Team Target status to Slack |

## 8. Auth, roles & multi-project

- **Auth** is Supabase Auth — Google OAuth and email/password — restricted to **`@we360.ai`**
  accounts. `lib/auth/get-user.ts#getUserContext()` is the entry point: it loads the user,
  their `profile`, their `projects`, the **active project** (from the `we360.active_project_id`
  cookie), and their permissions; it redirects to `/login` if there's no session.
- **There is no global middleware gate.** Protection is per-segment: `app/dashboard/layout.tsx`
  calls `getUserContext()`, so everything under `/dashboard` requires a session. Top-level
  routes like `/login` and `/docs` are public by virtue of *not* being under that layout.
- **Roles:** `super_admin` / `admin` (full access), `member`, `client`. Admins bypass
  per-section checks; members and clients are gated by **per-section permissions**
  (`can_view / add / edit / complete / delete`) stored in `member_permissions` and surfaced
  on `UserContext.permissions`. A separate `platform_admin` flag unlocks the `/admin` area.
- **Tenancy** is enforced in the database via RLS `has_project_access(project_id)`, backed by
  `project_memberships`.

## 9. The dashboard, section by section

Each lives at `app/dashboard/<name>` with UI in `components/sections/<name>`:

| Section | What it's for |
|---|---|
| `overview` | the home dashboard — health and headline numbers |
| `blog-clusters` | topic clusters: pillar + posts, GSC-query planning, owners, exports |
| `articles` / `to-publish` | the content pipeline: drafts, artifacts, publish queue |
| `keywords` | keyword lists, uploads, cannibalization, SERP rankings |
| `backlinks` / `link-building` | earned backlinks (link-exchange record) + submissions |
| `competitors` | competitor scorecard, keyword gaps, top pages, site health |
| `ai-visibility` | AI-answer/citation visibility (GEO) — prompts, runs, sources |
| `analytics` | traffic + demo bookings (GA4 + HubSpot) |
| `executive` | admin leadership view: traffic/DR goals, spend, team completion |
| `reddit-citations` | monthly Reddit citation tracker |
| `influencer-collabs` | LinkedIn collab tracking + attribution |
| `blog-audit` / `reports` | blog audit findings and reports |
| `team` / `team-targets` | people, roles, and weekly output targets |
| `tasks` / `sprint` / `timeline` | work items and scheduling |
| `wins` | logged wins |
| `integrations` | per-project external connections (Google, etc.) |
| `profile` / `projects` | user profile and project management |

## 10. Data model

~70 tables, grouped by the feature that owns them. All project-scoped tables carry
`project_id` and RLS.

- **Core / tenancy:** `projects`, `profiles`, `project_memberships`, `member_permissions`,
  `audit_logs`, `integrations`, `cron_runs`.
- **Blog Clusters & content tools:** `topic_clusters`, `topic_cluster_items`,
  `topic_cluster_gsc_queries`, `seo_page_scans`, `content_tools`, `content_tool_items`.
- **Content pipeline / articles:** `articles`, `article_comments`, `url_metrics`,
  `url_metrics_runs`.
- **Keywords & SERP:** `keywords`, `keyword_uploads`, `keyword_cannibalization`,
  `serp_rankings`.
- **Backlinks:** `earned_backlinks`, `backlink_submissions`, `backlink_websites`,
  `backlink_profile`, `domain_authority`.
- **Competitors:** `competitors`, `competitor_keyword_gaps`, `competitor_keyword_snapshots`,
  `competitor_site_health`, `competitor_top_pages`.
- **AI visibility / GEO:** `ai_visibility_categories`, `ai_visibility_scope`,
  `ai_visibility_scores`, `ai_citation_*` (`prompts`, `runs`, `run_batches`, `snapshots`,
  `sources`, `personas`, `competitor_hits`, `question_flags`, `outreach`),
  `ai_overview_citations`.
- **Audit & SEO health:** `blog_audit`, `blog_audit_runs`, `blog_audit_dismissals`,
  `audit_findings`, `cwv_snapshots`, `gsc_index_status`, `content_freshness`, `content_gaps`,
  `seo_gaps`, `pillar_scores`, `eeat_reports`.
- **Team & work:** `team_targets`, `team_target_entries`, `team_target_logs`, `tasks`,
  `task_verifications`, `wins`, `project_kickoff_jobs`, `intelligence_runs`.
- **Other trackers:** `reddit_citation_clusters`, `reddit_citation_items`,
  `influencer_collabs`, `influencer_post_metrics`, `seo_metric_points` (executive goals).

The source of truth is `supabase/migrations/` (timestamp-ordered). Shared TypeScript types
are in `lib/types/`.

## 11. External integrations

| Service | Where | Used for |
|---|---|---|
| Google Search Console | `lib/google` | query/page performance, index status |
| Google Analytics 4 | `lib/google` | traffic, demo-booking attribution |
| Ahrefs / Apify | `lib/apify` | backlinks, competitor pages, SERP scraping, LinkedIn |
| HubSpot | `lib/hubspot` | demo bookings and deals |
| Anthropic Claude | `lib/ai`, `lib/blog-clusters` | GSC-query routing + page planning |
| OpenAI / Perplexity | `lib/ai`, `lib/geo` | AI-visibility and content tasks |
| Resend | `lib/email` | task-assignee emails |

Google credentials are **per project** (OAuth tokens via `oauth/google/*`); other services
currently use process-wide keys (`lib/env.ts`).

## 12. Local development

```bash
npm install
npm run dev     # http://localhost:3000
npm run build   # production build (the deploy gate)
npm run lint
```

> **⚠️ Important for new developers:** the default local environment connects to the **live
> production database**, not a throwaway one. Treat local like production — writes, deletions,
> and the dev-login flow affect real data. Ask the team for a safe setup and for credentials
> (never commit secrets); don't point a scratch script at it casually.

Environment variables are accessed through `lib/env.ts` (Supabase URL/keys, Google OAuth +
service account, Anthropic/OpenAI/Perplexity, Apify, HubSpot, Resend, PageSpeed, `CRON_SECRET`,
token-encryption key). Each integration self-skips when its key is absent.

## 13. Conventions & gotchas

- **Pages thin, logic in `lib/`.** Put new read logic in `lib/data/`, new writes in
  `lib/actions/` (zod-validated), UI in `components/sections/`.
- **Default to the RLS client** (`lib/supabase/server.ts`); reserve `admin.ts` for crons.
- **Migrations are applied by hand**, often after deploy — write them additive and idempotent,
  and make readers tolerate the column not existing yet.
- **This Next.js may differ from your memory** — check `node_modules/next/dist/docs/` (see
  `AGENTS.md`) before relying on a convention.
- **Brand:** Poppins + the we360 purple (`#5B45E0`). Keep it consistent.

## Product guide: the tabs in plain English

Everything above is for developers. This part is a **non-technical walkthrough of each tab** —
what it's for, what you can do there, and a simple picture of what happens behind the scenes.
Screens show live data from the app.

### Blog Clusters

**What it's for.** Blog Clusters is where planned content is organised by topic. A "cluster" is
a group of related posts around one theme (e.g. *Employee Monitoring*, *Productivity*, *Remote
Work*). You paste a planned topic and its posts in from your planning sheet, and the tab turns
that into trackable work: each post can be handed to a writer, who picks it up as a real Sprint
task. It's the bridge between "here's what we want to write" and "here's who's writing it and
how it's doing."

![The Blog Clusters tab: topic clusters shown as cards, each with its post count, owner and type](/docs-assets/blog-clusters.jpg)

**What you can do here**

- **See every topic cluster** as a card — how many posts it has, how many are assigned, who owns
  it, and whether it's a *Blog* or a *Guide*.
- **Add a cluster** — paste one in from a planning sheet ("New cluster"), or build it by hand.
- **Filter and search** — by type (Blogs / Guides), by owner, or by searching post titles.
- **Assign an owner** to a cluster and a **writer** to each post (which creates their Sprint task).
- **Open a cluster** to see its posts and work the **Search Console panel** — it pulls the real
  Google searches that cluster shows up for and suggests how to use each one (a new section, an
  FAQ, a better title), with ready-to-use wording to review and approve.
- **Export to Excel** — the whole project or a single cluster.

**Under the hood**

```mermaid
flowchart TD
  You[You open Blog Clusters] --> List[Cluster cards]
  List -->|reads| DB[(Your clusters and posts)]
  List --> Open[Open one cluster]
  Open --> Posts[Posts: assign writers, owners, types]
  Open --> Panel[Search Console panel]
  Posts -->|assign a writer| Task[Becomes a Sprint task]
  Panel -->|weekly and on demand| Google[Google Search Console]
  Panel -->|suggests where each term goes + drafts wording| AI[Claude AI]
  List --> Excel[Export to Excel]
```

In plain terms: the page reads your saved clusters and posts and shows them as cards. Opening a
cluster loads its posts plus a Search Console panel. That panel asks Google which searches the
pages already rank for, then asks Claude where each search term should go and drafts the wording
— you review and approve. Assigning a writer to a post creates a Sprint task. Everything stays
scoped to the project you have selected.

---

*Found something out of date? This file is `docs/ONBOARDING.md`; edit it and re-run
`node docs/build-onboarding-json.mjs` so the `/docs` page picks up the change.*
