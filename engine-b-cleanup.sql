-- ============================================================
-- Etie Engine B — Cleanup migration (run AFTER engine-b-up.sql)
-- Removes dead code: sidequest_votes, old challenge_reports,
-- and four legacy hangout_logs challenge columns.
-- Safe by construction: verifies each object exists before dropping.
-- Run on DEV project first, then live after review.
-- ============================================================

do $$
begin
  -- Drop dead sidequest_votes table if it exists
  if exists (select 1 from information_schema.tables
             where table_schema = 'public' and table_name = 'sidequest_votes') then
    drop table if exists public.sidequest_votes cascade;
  end if;
end $$;

do $$
begin
  -- Drop old (non-demo) challenge_reports table if it exists
  -- NOTE: demo_challenge_reports is still in active use — NOT touched.
  if exists (select 1 from information_schema.tables
             where table_schema = 'public' and table_name = 'challenge_reports') then
    drop table if exists public.challenge_reports cascade;
  end if;
end $$;

do $$
begin
  -- Drop four legacy challenge columns from hangout_logs if they exist
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'hangout_logs'
               and column_name = 'is_sidequest') then
    alter table public.hangout_logs drop column if exists is_sidequest;
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'hangout_logs'
               and column_name = 'challenge_prompt') then
    alter table public.hangout_logs drop column if exists challenge_prompt;
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'hangout_logs'
               and column_name = 'parent_challenge_id') then
    alter table public.hangout_logs drop column if exists parent_challenge_id;
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'hangout_logs'
               and column_name = 'challenge_expires_at') then
    alter table public.hangout_logs drop column if exists challenge_expires_at;
  end if;
end $$;

-- Drop leftover indexes from the removed columns
drop index if exists hangout_logs_sidequest_idx;
drop index if exists hangout_logs_parent_challenge_idx;

-- ============================================================
-- DOWN migration for cleanup (re-adds columns, data not restored)
-- ============================================================
-- do $$
-- begin
--   alter table public.hangout_logs add column if not exists is_sidequest boolean not null default false;
--   alter table public.hangout_logs add column if not exists challenge_prompt text;
--   alter table public.hangout_logs add column if not exists parent_challenge_id uuid references public.hangout_logs(id) on delete set null;
--   alter table public.hangout_logs add column if not exists challenge_expires_at timestamptz;
-- end $$;
