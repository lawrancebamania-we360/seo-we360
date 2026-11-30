-- Team Targets by month (TT-9) + We360/Airtask on Backlink Submissions (TT-15).
--
-- team_targets.effective_from / effective_to (inclusive dates, null = open):
--   a target counts only on the days it is in effect, so a change "from 1 Dec"
--   ends the old version on 30 Nov and starts a new one on 1 Dec - November's
--   numbers stay exactly as they were. Existing targets stay open (null/null).
--
-- backlink_submissions.website: which site the submission is for - 'we360'
-- (every existing row) or 'airtask'. Tanu's We360 and Airtask targets count
-- their own website only.
--
-- Apply MANUALLY in Supabase (Vercel does not run migrations). Idempotent.

alter table public.team_targets
  add column if not exists effective_from date,
  add column if not exists effective_to date;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'team_targets_effective_range_check') then
    alter table public.team_targets
      add constraint team_targets_effective_range_check
      check (effective_from is null or effective_to is null or effective_from <= effective_to);
  end if;
end $$;

alter table public.backlink_submissions
  add column if not exists website text not null default 'we360';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'backlink_submissions_website_check') then
    alter table public.backlink_submissions
      add constraint backlink_submissions_website_check check (website in ('we360', 'airtask'));
  end if;
end $$;

create index if not exists idx_backlink_submissions_website
  on public.backlink_submissions(project_id, website);
