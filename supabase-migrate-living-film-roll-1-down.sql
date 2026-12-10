-- Reverses supabase-migrate-living-film-roll-1.sql.
-- New columns carry no other data, so dropping them loses only the Stage 1 fields.

drop index if exists public.hangout_logs_stamp_idx;
drop index if exists public.hangout_logs_district_idx;

alter table public.etie_profiles drop column if exists show_time_stamps;

alter table public.hangout_logs drop constraint if exists hangout_logs_time_stamp_check;
alter table public.hangout_logs drop column if exists time_stamp_id;
alter table public.hangout_logs drop column if exists district_name;
alter table public.hangout_logs drop column if exists taken_at_offset_minutes;
alter table public.hangout_logs drop constraint if exists hangout_logs_taken_at_source_check;
alter table public.hangout_logs drop column if exists taken_at_source;
