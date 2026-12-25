-- ============================================================
-- Etie Engine B — "Central" place competition
-- Month-long season revision: DOWN migration
-- Reverses engine-b-up.sql completely.
-- Safe by construction: only engine_b_* objects, the
-- engine-b-photos storage bucket, and Engine B's own storage
-- policies are touched. NO existing Etie table, view, function,
-- policy or bucket (hooks, hangouts, questions, challenges,
-- Living Film Roll) is modified or dropped by this file.
-- ============================================================

-- 1. Storage policies first (they depend on the gating functions)
drop policy if exists "eb photo read" on storage.objects;
drop policy if exists "eb photo upload" on storage.objects;
drop policy if exists "eb photo delete" on storage.objects;

-- 2. Views
drop view if exists engine_b_entries_public;
drop view if exists engine_b_season_lobby_counts;

-- 3. Functions (CASCADE to drop dependent triggers)
drop function if exists engine_b_cleanup_season(uuid) cascade;
drop function if exists engine_b_my_points(uuid) cascade;
drop function if exists engine_b_finalize_season(uuid, boolean) cascade;
drop function if exists engine_b_finalize_week(uuid, int, boolean) cascade;
drop function if exists engine_b_private_points_upsert_multi(uuid) cascade;
drop function if exists engine_b_close_entries(uuid, int) cascade;
drop function if exists engine_b_cast_vote(uuid, int, uuid, int) cascade;
drop function if exists engine_b_submit_entry(uuid, int, double precision, double precision, text, text, text, uuid) cascade;
drop function if exists engine_b_score_entry(uuid) cascade;
drop function if exists engine_b_tick() cascade;
drop function if exists engine_b_assign_place(double precision, double precision) cascade;
drop function if exists engine_b_polygon_centroid(jsonb) cascade;
drop function if exists engine_b_polygon_area(jsonb) cascade;
drop function if exists engine_b_point_in_polygon(jsonb, double precision, double precision) cascade;
drop function if exists engine_b_is_admin() cascade;
drop function if exists engine_b_is_allowed(uuid) cascade;
drop function if exists engine_b_is_enabled() cascade;

-- 4. Tables (children first — reverse dependency order)
drop table if exists engine_b_reports cascade;
drop table if exists engine_b_private_points cascade;
drop table if exists engine_b_season_crowns cascade;
drop table if exists engine_b_place_reveals cascade;
drop table if exists engine_b_rarity_profiles cascade;
drop table if exists engine_b_season_standings cascade;
drop table if exists engine_b_weekly_scores cascade;
drop table if exists engine_b_votes cascade;
drop table if exists engine_b_entries cascade;
drop table if exists engine_b_participants cascade;
drop table if exists engine_b_season_lobby cascade;
drop table if exists engine_b_weeks cascade;
drop table if exists engine_b_seasons cascade;
drop table if exists engine_b_allowlist cascade;
drop table if exists engine_b_config cascade;
drop table if exists engine_b_places cascade;
-- Drop any leftover tables from previous migration versions
drop table if exists engine_b_rounds cascade;
drop table if exists engine_b_round_lobbies cascade;
drop table if exists engine_b_ownership_history cascade;

-- 5. Storage bucket (drop bucket; objects go with it)
-- Note: Supabase SQL does not support DROP BUCKET. Remove via the
-- Storage dashboard or API if needed. Policies above are already dropped.

-- 6. Nothing else. Existing Etie data and policies are untouched.
