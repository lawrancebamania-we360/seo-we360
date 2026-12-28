-- BC-14 (2026-12-29). Apply MANUALLY in Supabase (Vercel does not run migrations).
--
-- The team's own decisions per live blog, edited in Blog Clusters -> Rankings:
-- Updated / Not, Action, Reason, Merge / redirect to, Priority. One row per
-- blog URL (url_key = host-less path, lower-case, no trailing slash), so the
-- values stay the same whatever dates the table shows. Nothing else changes.

create table if not exists public.blog_tracking (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  url_key text not null,
  url text not null,
  updated_status text,          -- 'updated' | 'not_updated' | null
  action text,
  reason text,
  merge_to text,
  priority text,                -- 'P1' | 'P2' | 'P3' | null
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (project_id, url_key)
);

create index if not exists idx_blog_tracking_project on public.blog_tracking(project_id);

alter table public.blog_tracking enable row level security;

do $$
begin
  execute 'drop policy if exists blog_tracking_access on public.blog_tracking;';
  execute 'create policy blog_tracking_access on public.blog_tracking for all using (public.has_project_access(project_id)) with check (public.has_project_access(project_id));';
end $$;
