-- BP-2 (2026-12-29). Apply MANUALLY in Supabase (Vercel does not run migrations).
--
-- Backlinks Plan: a plan (name, target URL, dates) with the keywords (link
-- text) we want links for and how many guest posts / existing-article links
-- each needs, plus optional owner splits. What's been BUILT is never stored:
-- the dashboard counts it from earned_backlinks every time the plan is opened,
-- so a backlink added through Add Backlink shows up straight away.
-- Seeds "Plan for Ranking Employee Monitoring Keyword" for we360.ai.

begin;

create table if not exists public.backlink_plans (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  target_url text not null,
  start_date date not null,
  end_date date not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_backlink_plans_project on public.backlink_plans(project_id);

create table if not exists public.backlink_plan_keywords (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.backlink_plans(id) on delete cascade,
  keyword text not null,
  us_volume integer,
  guest_target integer not null default 0 check (guest_target >= 0),
  existing_target integer not null default 0 check (existing_target >= 0),
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  unique (plan_id, keyword)
);
create index if not exists idx_backlink_plan_keywords_plan on public.backlink_plan_keywords(plan_id);

create table if not exists public.backlink_plan_allocations (
  id uuid primary key default gen_random_uuid(),
  keyword_id uuid not null references public.backlink_plan_keywords(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  guest_target integer not null default 0 check (guest_target >= 0),
  existing_target integer not null default 0 check (existing_target >= 0),
  created_at timestamptz not null default now(),
  unique (keyword_id, profile_id)
);
create index if not exists idx_backlink_plan_allocations_keyword on public.backlink_plan_allocations(keyword_id);

-- Read: anyone with access to the project. Write: admins only (enforced again in the app).
alter table public.backlink_plans enable row level security;
alter table public.backlink_plan_keywords enable row level security;
alter table public.backlink_plan_allocations enable row level security;

do $$
begin
  execute 'drop policy if exists backlink_plans_read on public.backlink_plans;';
  execute 'create policy backlink_plans_read on public.backlink_plans for select using (public.has_project_access(project_id));';
  execute 'drop policy if exists backlink_plans_write on public.backlink_plans;';
  execute 'create policy backlink_plans_write on public.backlink_plans for all using (public.is_admin()) with check (public.is_admin());';

  execute 'drop policy if exists backlink_plan_keywords_read on public.backlink_plan_keywords;';
  execute 'create policy backlink_plan_keywords_read on public.backlink_plan_keywords for select using (exists (select 1 from public.backlink_plans p where p.id = plan_id and public.has_project_access(p.project_id)));';
  execute 'drop policy if exists backlink_plan_keywords_write on public.backlink_plan_keywords;';
  execute 'create policy backlink_plan_keywords_write on public.backlink_plan_keywords for all using (public.is_admin()) with check (public.is_admin());';

  execute 'drop policy if exists backlink_plan_allocations_read on public.backlink_plan_allocations;';
  execute 'create policy backlink_plan_allocations_read on public.backlink_plan_allocations for select using (exists (select 1 from public.backlink_plan_keywords k join public.backlink_plans p on p.id = k.plan_id where k.id = keyword_id and public.has_project_access(p.project_id)));';
  execute 'drop policy if exists backlink_plan_allocations_write on public.backlink_plan_allocations;';
  execute 'create policy backlink_plan_allocations_write on public.backlink_plan_allocations for all using (public.is_admin()) with check (public.is_admin());';
end $$;

-- Seed: Plan for Ranking Employee Monitoring Keyword (only once).
with proj as (
  select id from public.projects where domain ilike '%we360.ai%' order by created_at limit 1
), plan as (
  insert into public.backlink_plans (project_id, name, target_url, start_date, end_date)
  select id, 'Plan for Ranking Employee Monitoring Keyword', 'https://www.we360.ai/solutions/employee-monitoring/', date '2026-12-01', date '2027-01-31'
  from proj
  where not exists (select 1 from public.backlink_plans b where b.project_id = proj.id and b.name = 'Plan for Ranking Employee Monitoring Keyword')
  returning id
)
insert into public.backlink_plan_keywords (plan_id, keyword, us_volume, guest_target, existing_target, sort)
select plan.id, k.keyword, k.us_volume, k.guest_target, k.existing_target, k.sort
from plan, (values
  ('employee monitoring software', 2400, 11, 4, 1),
  ('monitoring software for employees', 200, 4, 1, 2),
  ('software for employee monitoring', 150, 4, 1, 3),
  ('employee monitoring', 1200, 4, 1, 4),
  ('employee computer monitoring software', 500, 4, 1, 5),
  ('computer monitoring software', 900, 4, 1, 6),
  ('employees monitoring software', 350, 3, 1, 7),
  ('employee monitoring tools', 800, 3, 1, 8),
  ('employee monitoring program', 150, 2, 1, 9),
  ('employee computer monitoring', 600, 2, 1, 10),
  ('monitoring software', 1300, 2, 1, 11),
  ('company monitoring software', 150, 1, 1, 12),
  ('monitor employee computer', 300, 2, 0, 13),
  ('ai employee monitoring software', 90, 1, 1, 14),
  ('employee activity monitoring software', 350, 2, 0, 15),
  ('employee monitoring software for mac', 250, 1, 1, 16),
  ('stealth employee monitoring software', 150, 2, 0, 17),
  ('software for monitoring employees', 80, 1, 0, 18),
  ('linux employee monitoring software', 150, 1, 0, 19),
  ('employee desktop monitoring software', 150, 1, 0, 20),
  ('cloud employee monitoring software', 150, 0, 1, 21),
  ('team monitoring software', 90, 0, 1, 22),
  ('staff computer monitoring software', 100, 0, 1, 23)
) as k(keyword, us_volume, guest_target, existing_target, sort);

commit;
