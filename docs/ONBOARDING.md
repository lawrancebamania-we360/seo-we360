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

### Overview

**What it's for.** The home screen — a single health read on the site across the five pillars
(SEO, AEO, GEO, SXO, AIO), plus the headline numbers: open tasks, critical issues, tracked
keywords, and recent wins. It's the "how are we doing right now?" page.

![The Overview tab: headline counts and five pillar score cards](/docs-assets/overview.jpg)

**What you can do here**

- See the **average health score** and a **score per pillar**, each with its top issues.
- Glance at **open tasks, critical issues, tracked keywords, and 30-day wins**.
- Tap a pillar card for the detail behind its score.

**Under the hood**

```mermaid
flowchart TD
  You[You open Overview] --> Page[Overview page]
  Page -->|reads| Scores[(Pillar scores + audit findings)]
  Page -->|live| GSC[Google Search Console]
  Page --> Cards[Health score + 5 pillar cards + headline counts]
```

The page combines your stored audit/pillar scores with live Search Console data into one health
snapshot for the selected project.

### Timeline

**What it's for.** A calendar-style planning view of all work (web and blog tasks) by month —
handy for seeing what's scheduled and spotting gaps. Filter by kind, assignee, and date range.

![The Timeline tab: monthly planning view with filters](/docs-assets/timeline.jpg)

**What you can do here**

- See tasks laid out over time; **filter** by kind, assignee, or date range.
- **Expand/collapse** to zoom in or out, and click a task to open its details.

**Under the hood**

```mermaid
flowchart TD
  You[You open Timeline] --> Page[Timeline page]
  Page -->|reads| Tasks[(Tasks)]
  Page --> View[Tasks arranged by date, filterable]
```

It reads the same tasks as the Web Tasks and Blog Sprint boards and simply arranges them on a
timeline.

### Web Tasks

**What it's for.** A Kanban board for website/technical work — the fixes and improvements that
aren't blog posts (speed, schema, redirects, etc.). Cards move across *Open → In progress →
Done*.

![The Web Tasks tab: a Kanban board with Open, In progress and Done columns](/docs-assets/tasks.jpg)

**What you can do here**

- **Drag cards** between columns as work progresses; click any card for details.
- **Filter** by pillar, priority, assignee, or date; filters are shareable via the URL.
- **Add a task** and assign it to someone.

**Under the hood**

```mermaid
flowchart TD
  You[You open Web Tasks] --> Page[Web Tasks board]
  Page -->|reads and writes| Tasks[(Tasks)]
  Page --> Cols[Open / In progress / Done columns]
```

A straightforward board over the tasks table, scoped to the project.

### Keywords

**What it's for.** The tracked-keyword list with each keyword's rank, cluster, and competition.
Sources are an Apify pull (Mondays), a Google Keyword Planner upload, or manual entry.

![The Keywords tab: a table of tracked keywords with rank and cluster](/docs-assets/keywords.jpg)

**What you can do here**

- See every tracked keyword with **rank, cluster, target, and trend**.
- **Upload** keywords from GKP, or add them manually; **search** across them.
- Hit **Write** to turn a keyword into a content task.

**Under the hood**

```mermaid
flowchart TD
  You[You open Keywords] --> Page[Keywords page]
  Page -->|reads| KW[(Keywords + rankings)]
  Weekly[Apify rank pull - Mondays] --> KW
  Upload[GKP upload / manual] --> KW
```

The table reads your stored keywords and their latest ranks; a weekly Apify job and manual
uploads keep it fresh.

### Competitors

**What it's for.** A head-to-head view of how you stack up against named competitors across the
metrics that matter — visibility, share of voice, AI citations, domain rating, and site health
— plus keyword gaps and their top pages.

![The Competitors tab: a head-to-head scorecard against competitors](/docs-assets/competitors.jpg)

**What you can do here**

- Compare yourself to each competitor on a **scorecard** (green marks the category leader).
- **Add a competitor** and pick the date range.
- Dig into **keyword gaps** and a competitor's **top pages**.

**Under the hood**

```mermaid
flowchart TD
  You[You open Competitors] --> Page[Competitors page]
  Page -->|reads| DB[(Competitors + gaps + top pages)]
  Page -->|on demand| Ahrefs[Ahrefs / Apify]
  Page --> Score[Scorecard + gaps + top pages]
```

It reads stored competitor data and can refresh top pages/keyword gaps on demand via Ahrefs
(through Apify).

### Blog Sprint

**What it's for.** The blog production board — every planned, in-progress, and published post —
with AI review status. It's where blog writing actually gets tracked, as a board, list,
calendar, or timeline.

![The Blog Sprint tab: a board of blog tasks across Idea, In progress, Done, Published](/docs-assets/sprint.jpg)

**What you can do here**

- Move posts across **Idea → In progress → Done → Published**; switch to list/calendar/timeline.
- **Filter** by reviewer, assignee, or due window; **upload tasks** or **plan a topic cluster**.
- See **AI review** status on each card.

**Under the hood**

```mermaid
flowchart TD
  You[You open Blog Sprint] --> Page[Blog Sprint board]
  Page -->|reads and writes| Tasks[(Blog tasks)]
  Plan[Plan topic cluster] --> Tasks
  AI[AI review] --> Tasks
```

A board over the blog tasks, with an AI review step and a "plan topic cluster" shortcut that
seeds new posts.

### To Publish

**What it's for.** The hand-off queue between "written" and "live": posts whose draft is ready,
plus any calculators/tools built for them. An uploader records the live URL, which is checked
against the sitemap so you can see what's actually published.

![The To Publish tab: a list of ready posts with their draft artifact and publish action](/docs-assets/to-publish.jpg)

**What you can do here**

- See every post **ready to publish**, with its cluster, writer, and draft artifact.
- Filter to **Blogs, Guides, or Calculators**; search the queue.
- **Mark published** with the live URL — it shows *Live* once it's in the sitemap.

**Under the hood**

```mermaid
flowchart TD
  You[You open To Publish] --> Page[To Publish queue]
  Page -->|reads| Items[(Cluster posts + content tools)]
  Page -->|checks| Sitemap[Sitemap snapshot]
  Page --> Mark[Mark published with URL]
```

It reads the posts whose artifact is ready and compares recorded URLs against a daily sitemap
snapshot to confirm they're live.

### Reddit Citations

**What it's for.** A monthly plan of AI-answer prompts where you want a We360 citation inside a
Reddit thread. Contributors add the prompts and threads; a publisher posts the comment and marks
each one live — and all of it feeds Team Targets.

![The Reddit Citations tab: monthly cards showing citation and published counts](/docs-assets/reddit-citations.jpg)

**What you can do here**

- Create a **new month** and add prompts + the Reddit threads to cite in.
- Track **citations planned vs published** per month and per contributor.
- Mark each citation **published** once the comment is live.

**Under the hood**

```mermaid
flowchart TD
  You[You open Reddit Citations] --> Page[Reddit Citations page]
  Page -->|reads and writes| DB[(Reddit citation months + items)]
  Page --> TT[Credits Team Targets]
```

Monthly citation plans stored per project; completing one credits the contributor's Team Target.

### Reports

**What it's for.** Two views of the same live Google (GSC) + GA4 data: what the team *shipped*
and whether it's earning traffic, plus a per-URL **audit worklist** (prune / merge / refresh /
keep) you can turn into Sprint tasks with one click. *(The old "Blog audit" link lands here.)*

![The Reports tab: published-work view and the per-URL audit worklist](/docs-assets/reports.jpg)

**What you can do here**

- Switch between **Published work** and the **Audit worklist**.
- See per-URL recommendations — **delete, merge, or update** — backed by live GSC + GA4.
- **Open a task** from any finding to push it into the Sprint.

**Under the hood**

```mermaid
flowchart TD
  You[You open Reports] --> Page[Reports page]
  Page -->|live| Google[GSC + GA4]
  Page -->|reads| Snap[(URL snapshots + audit findings)]
  Page --> Task[Create a Sprint task from a finding]
```

It joins live Search Console and GA4 data with stored URL snapshots to recommend an action per
page, and turns any finding into a task.

### Backlink Submissions

**What it's for.** A tracker of every website you've submitted content to, and how often — paste
in submissions from your tracking sheet, then filter by date to see distribution activity for any
period. (A daily job also pulls the team's own posts off blog platforms in here.)

![The Backlink Submissions tab: a table of websites and submission counts](/docs-assets/backlink-submissions.jpg)

**What you can do here**

- See each **website, its submission count, topic, assignee, and last submission link**.
- **Add a submission** or paste a batch; filter by date range.

**Under the hood**

```mermaid
flowchart TD
  You[You open Backlink Submissions] --> Page[Backlink Submissions page]
  Page -->|reads and writes| DB[(Backlink submissions + websites)]
  Cron[Daily content-distribution job] --> DB
```

A log of where content was distributed; a daily cron adds the team's own posts automatically.

### Backlinks

**What it's for.** The backlinks the team has actually *landed* through outreach and
link-building — a full record of each link (who got it, cost, domain rating, the exchange), with
per-link GA4 traffic.

![The Backlinks tab: a table of earned backlinks with DR, cost and assignee](/docs-assets/backlinks.jpg)

**What you can do here**

- Add a backlink as you earn it, or **paste a batch**; expand a row for the full exchange record.
- **Filter** by date, cost, or assignee; see **domain rating** and **traffic** per link.

**Under the hood**

```mermaid
flowchart TD
  You[You open Backlinks] --> Page[Backlinks page]
  Page -->|reads and writes| DB[(Earned backlinks)]
  Page -->|per-link traffic| GA4[Google Analytics]
  Page --> TT[Counts toward Team Targets]
```

Each earned link is stored with its exchange details; GA4 attributes traffic per link and the
count feeds Team Targets.

### Influencer Collabs

**What it's for.** Every influencer collaboration the team has run, with the post's engagement
(LinkedIn reactions/comments/reposts, scraped for its first weeks) and attribution — visits,
demos, and deals traced back to each post.

![The Influencer Collabs tab: a table of collabs with engagement, visits, demos and deals](/docs-assets/influencer-collabs.jpg)

**What you can do here**

- Add a collab as you close it, or paste a batch; expand for detail.
- See **engagement** per post plus attributed **visits, demos, and deals**; **Refresh now** to re-scrape.

**Under the hood**

```mermaid
flowchart TD
  You[You open Influencer Collabs] --> Page[Influencer Collabs page]
  Page -->|reads and writes| DB[(Collabs + post metrics)]
  Apify[Apify LinkedIn scraper] --> DB
  Page -->|attribution| GA4HS[GA4 + HubSpot]
```

Collabs are stored per project; a scraper gathers engagement and GA4 + HubSpot attribute visits,
demos, and deals to each post.

### Team Targets

**What it's for.** What each person owns and how much is done this period. People log their work
(usually a link), an AI or a second admin verifies it, and a dashboard shows pace, burn-up, and
who's behind. Work added on other tabs (Backlinks, Reddit, Influencer, Blog Clusters) counts
automatically.

![The Team Targets tab: completion stats, per-person progress and a burn-up chart](/docs-assets/team-targets.jpg)

**What you can do here**

- See **completion %, pace vs ideal, and who is behind** for the selected month.
- **Log a task** against a target, or **manage targets** per person.
- Watch **completion by person** and a **burn-up** of done vs ideal.

**Under the hood**

```mermaid
flowchart TD
  You[You open Team Targets] --> Page[Team Targets page]
  Page -->|reads and writes| DB[(Targets + logs)]
  Others[Backlinks, Reddit, Influencer, Clusters] --> DB
  Page --> Charts[Completion, pace, burn-up]
```

Targets and logs are stored per person; several other tabs auto-credit the right target, and the
page rolls it up into pace and completion.

### Analytics

**What it's for.** How people find the site and which pages are winning or slipping — traffic by
source (GA4), demo bookings verified against the CRM (HubSpot), and content → demo funnels.

![The Analytics tab: traffic sources donut and deals-captured section](/docs-assets/analytics.jpg)

**What you can do here**

- See **traffic by source** over a chosen range, including AI-assistant visits.
- See **deals captured** from organic sources, each matched to its booking.
- Explore **content → demo** performance.

**Under the hood**

```mermaid
flowchart TD
  You[You open Analytics] --> Page[Analytics page]
  Page -->|live| GA4[Google Analytics]
  Page -->|verify| HubSpot[HubSpot CRM]
  Page --> Views[Traffic sources + deals + funnels]
```

It reads live GA4 traffic and checks bookings against HubSpot to show verified demos and funnels.

### AI Visibility

**What it's for.** Whether ChatGPT, Claude, Gemini, and Google AI Overviews recommend you for
the questions your buyers actually ask — across personas and topics, and against the competitors
who beat you. (This is the GEO pillar.)

![The AI Visibility tab: an AI-visibility score with cited and mentioned percentages](/docs-assets/ai-visibility.jpg)

**What you can do here**

- See an **AI-visibility score** plus **cited %** (used as a source) and **mentioned %** (named).
- **Run an AI-citation test** across engines; read the actual AI answers behind each number.
- Manage **personas & prompts**, and follow **recommended next steps**.

**Under the hood**

```mermaid
flowchart TD
  You[You open AI Visibility] --> Page[AI Visibility page]
  Page -->|reads| DB[(Citation runs + sources + prompts)]
  Run[Run AI-citation test] --> Engines[ChatGPT, Claude, Gemini, Google AI]
  Engines --> DB
```

It stores the results of citation tests across the AI engines and scores how often you're named
and cited.

### Executive

**What it's for.** The admin leadership view: target vs achieved on Traffic and Domain Rating
against a deadline, money spent and its effect, backlinks earned, and what the team is working
on — for the month.

![The Executive tab: traffic and domain-rating goal trackers with spend and backlinks](/docs-assets/executive.jpg)

**What you can do here**

- Track **Traffic** and **Domain Rating** vs goal and deadline, with the pace needed.
- See **money spent** and **backlinks earned** this period.
- Read it as a leadership snapshot (admin-only).

**Under the hood**

```mermaid
flowchart TD
  You[You open Executive] --> Page[Executive page]
  Page -->|reads| DB[(Goal targets + hand-entered DR)]
  Page -->|live| GA4[Google Analytics]
  Page --> Trackers[Goal trackers + spend + backlinks]
```

It combines hand-entered goals/DR with live GA4 traffic and backlink counts into goal trackers.

### Wins

**What it's for.** A week-vs-week highlight reel: what changed, what shipped, and what moved the
pillar scores — so progress is visible at a glance.

![The Wins tab: this-week-vs-last-week stats and a 12-week comparison timeline](/docs-assets/wins.jpg)

**What you can do here**

- Compare **this week vs last** — new wins, tasks closed, AI-verified closures.
- See a **12-week** throughput and pillar-score trend.

**Under the hood**

```mermaid
flowchart TD
  You[You open Wins] --> Page[Wins page]
  Page -->|reads| DB[(Wins + closed tasks)]
  Page --> View[Week-vs-week + 12-week trend]
```

It rolls up logged wins and closed tasks into a weekly comparison.

### Team

**What it's for.** Manage agency and client users. Members get granular per-section permissions
per project, so you control exactly who can see and do what.

![The Team tab: a list of users with their role and last-active time](/docs-assets/team.jpg)

**What you can do here**

- See every **user, their role, and when they were last active**.
- **Invite** people and set **per-section permissions** per project.

**Under the hood**

```mermaid
flowchart TD
  You[You open Team] --> Page[Team page]
  Page -->|reads and writes| DB[(Profiles + memberships + permissions)]
  Page --> Perms[Roles and per-section access]
```

It manages user profiles, project memberships, and the per-section permissions that gate every
other tab.

### Projects

**What it's for.** The project(s) this dashboard tracks and their connections. Each project
carries its industry, country/timezone, and its Google (GA4 + Search Console) links; you can
kick off a full audit from here.

![The Projects tab: the we360.ai project card with GA4/GSC connection status](/docs-assets/projects.jpg)

**What you can do here**

- See each project's **industry, country/TZ, GA4 id, and GSC connection**.
- **Run audit now** to kick off all the SEO checks immediately.

**Under the hood**

```mermaid
flowchart TD
  You[You open Projects] --> Page[Projects page]
  Page -->|reads| DB[(Projects + integrations)]
  Page -->|kick off| Audit[Runs the SEO audit pipeline]
```

It shows each project's configuration and connected integrations, and can trigger the audit
pipeline that feeds most other tabs.

---

*Found something out of date? This file is `docs/ONBOARDING.md`; edit it and re-run
`node docs/build-onboarding-json.mjs` so the `/docs` page picks up the change.*
