-- BL-3/BL-5 (2026-12-07). Apply MANUALLY in Supabase (Vercel does not run migrations).
--
-- 1. BL-5: We360 and Airtask get SEPARATE Backlink Submission platform lists.
--    backlink_websites.site says which list a platform is on. Every existing
--    platform is copied to the Airtask list (removed ones stay removed), so both
--    lists look exactly as they do today; from then on adding / removing on one
--    never touches the other. Airtask submissions are moved onto the Airtask
--    copies. Nothing is deleted.
-- 2. BL-3: optional collaborator details on a backlink (earned_backlinks):
--    contact name, LinkedIn profile, website category, country.
-- 3. BL-3: link types tidied to the team's four - Free, Paid, Guest Post,
--    Link Exchange. Entries with no type use the amount paid / "free" flag; unclear ones stay blank.

begin;

-- 1. Platform lists per site -------------------------------------------------
alter table public.backlink_websites
  add column if not exists site text not null default 'we360';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'backlink_websites_site_check') then
    alter table public.backlink_websites
      add constraint backlink_websites_site_check check (site in ('we360', 'airtask'));
  end if;
end $$;

-- One platform name per list (was: one per project).
alter table public.backlink_websites drop constraint if exists backlink_websites_project_id_domain_key;
create unique index if not exists backlink_websites_project_site_domain_uniq
  on public.backlink_websites (project_id, site, domain);

-- Copy today's shared list to Airtask (same dates and removed state).
insert into public.backlink_websites (project_id, domain, site, created_by, created_at, removed_at)
select w.project_id, w.domain, 'airtask', w.created_by, w.created_at, w.removed_at
from public.backlink_websites w
where w.site = 'we360'
  and not exists (
    select 1 from public.backlink_websites a
    where a.project_id = w.project_id and a.domain = w.domain and a.site = 'airtask'
  );

-- Airtask submissions now point at the Airtask copy of their platform.
update public.backlink_submissions s
set website_id = a.id
from public.backlink_websites w, public.backlink_websites a
where s.website = 'airtask'
  and s.website_id = w.id
  and w.site = 'we360'
  and a.project_id = w.project_id and a.domain = w.domain and a.site = 'airtask';

-- 2. Collaborator details ----------------------------------------------------
alter table public.earned_backlinks
  add column if not exists contact_name text,
  add column if not exists linkedin_url text,
  add column if not exists website_category text,
  add column if not exists country text;

-- 3. Link types -> Free / Paid / Guest Post / Link Exchange -------------------
update public.earned_backlinks set link_type = case lower(trim(link_type))
    when 'link exchange' then 'Link Exchange'
    when 'exchange' then 'Link Exchange'
    when 'guest post' then 'Guest Post'
    when 'guest posting' then 'Guest Post'
    when 'paid' then 'Paid'
    when 'free' then 'Free'
    else link_type
  end
where link_type is not null;

-- No type yet: an amount paid -> Paid, marked free -> Free. Rows with neither
-- (not free, nothing paid) are left blank for the team to set - not guessed.
update public.earned_backlinks
set link_type = case when coalesce(amount_paid, 0) > 0 then 'Paid' else 'Free' end
where (link_type is null or trim(link_type) = '')
  and (coalesce(amount_paid, 0) > 0 or is_free = true);

commit;
