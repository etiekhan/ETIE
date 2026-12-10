-- Living Film Roll - Stage 1: taken-at provenance, time stamps, district.
-- Review and apply to a DEV project first. Never run on the live database
-- without reviewing. The app keeps working if this has not been applied yet
-- (pushHangoutLog retries without the new fields), but stamps will not persist.

-- 1. HOW taken_at WAS OBTAINED
alter table public.hangout_logs add column if not exists taken_at_source text;
alter table public.hangout_logs drop constraint if exists hangout_logs_taken_at_source_check;
alter table public.hangout_logs add constraint hangout_logs_taken_at_source_check
  check (taken_at_source is null or taken_at_source in ('camera','file_modified','upload','manual'));

-- Offset at capture (minutes east of UTC), when EXIF carries it.
alter table public.hangout_logs add column if not exists taken_at_offset_minutes integer;

-- 2. TIME STAMP (computed at write time in the capturer's time zone)
alter table public.hangout_logs add column if not exists time_stamp_id text;
alter table public.hangout_logs drop constraint if exists hangout_logs_time_stamp_check;
alter table public.hangout_logs add constraint hangout_logs_time_stamp_check
  check (time_stamp_id is null or time_stamp_id in
    ('bad_decision','early_birdy','early_hours','lunch','cuppa','happy_hour','spoons'));

-- 3. DISTRICT (used by Stage 3 tiers)
alter table public.hangout_logs add column if not exists district_name text;

-- 4. OPT-IN: show "Your rhythm" on the profile
alter table public.etie_profiles add column if not exists show_time_stamps boolean not null default false;

create index if not exists hangout_logs_district_idx on public.hangout_logs(user_id, district_name);
create index if not exists hangout_logs_stamp_idx on public.hangout_logs(user_id, time_stamp_id);
