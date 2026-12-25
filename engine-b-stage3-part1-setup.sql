-- ============================================================
-- Stage 3 — Engine B test suite (ETIE v2, Management API)
-- Each section below is a separate API call. Before each call,
-- set request.jwt.claims to the appropriate user UUID.
-- Test users (must exist in auth.users — created in EB_REQ1):
--   u1: 00000000-0000-0000-0000-000000000001  (lobby + entry)
--   u2: 00000000-0000-0000-0000-000000000002  (lobby + entry)
--   u3: 00000000-0000-0000-0000-000000000003  (lobby + entry)
--   u4: 00000000-0000-0000-0000-000000000004  (lobby + entry)
--   u5: 00000000-0000-0000-0000-000000000005  (NOT in lobby)
-- Admin: 9f2e8d41-0394-4e25-9758-e1d7c7b52a2a
-- Test season: 00000000-0000-0000-0000-000000000100
-- Test round R1: 00000000-0000-0000-0000-000000000101, place=peel-street, week=1
-- ============================================================

-- ===EB_REQ1=== SETUP (run as admin: 9f2e8d41-0394-4e25-9758-e1d7c7b52a2a)
set request.jwt.claims = '{"sub":"9f2e8d41-0394-4e25-9758-e1d7c7b52a2a"}';
set role authenticated;

-- Create test users in auth.users (ignore if already exist)
insert into auth.users (id, email, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change_token_new, recovery_token, email_change_token_current, encrypted_password, email_change_sent_at, invited_at)
select * from unnest(array[
  ('00000000-0000-0000-0000-000000000001'::uuid, 'eb-u1@test.test', '{}'::jsonb, now(), now(), '', '', '', '', '', null, null),
  ('00000000-0000-0000-0000-000000000002'::uuid, 'eb-u2@test.test', '{}'::jsonb, now(), now(), '', '', '', '', '', null, null),
  ('00000000-0000-0000-0000-000000000003'::uuid, 'eb-u3@test.test', '{}'::jsonb, now(), now(), '', '', '', '', '', null, null),
  ('00000000-0000-0000-0000-000000000004'::uuid, 'eb-u4@test.test', '{}'::jsonb, now(), now(), '', '', '', '', '', null, null),
  ('00000000-0000-0000-0000-000000000005'::uuid, 'eb-u5@test.test', '{}'::jsonb, now(), now(), '', '', '', '', '', null, null)
]) as t(id, email, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change_token_new, recovery_token, email_change_token_current, encrypted_password, email_change_sent_at, invited_at)
where not exists (select 1 from auth.users where id = t.id)
on conflict (id) do nothing;

-- Feature flag ON
insert into engine_b_config (key, value) values ('ENGINE_B_ENABLED', 'true')
on conflict (key) do update set value = 'true', updated_at = now();

-- Test season
insert into engine_b_seasons (id, name, starts_at, ends_at, status, config_snapshot)
values ('00000000-0000-0000-0000-000000000100', 'Engine B Test Season',
        '2026-01-01', '2026-12-31', 'active',
        '{"difficulty_multipliers": {"peel-street": 1.0}}'::jsonb)
on conflict (id) do nothing;

-- Test round R1: peel-street, week 1, lobby status
-- lobby_closes_at = past (so tick opens it), entry_closes_at = future (so entries allowed)
insert into engine_b_rounds (id, season_id, week_number, place_id, status,
                             opens_at, lobby_closes_at, entry_closes_at,
                             voting_closes_at, reveal_at)
values ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000100', 1, 'peel-street', 'lobby',
        now() - interval '3 days', now() - interval '2 hours', now() + interval '1 hour',
        now() + interval '2 hours', now() + interval '3 hours')
on conflict (id) do nothing;

-- Lobby joins: u1-u4 join R1
insert into engine_b_round_lobbies (round_id, user_id)
select '00000000-0000-0000-0000-000000000101', u.id
from auth.users u
where u.id in (
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000003',
  '00000000-0000-0000-0000-000000000004'
)
on conflict (round_id, user_id) do nothing;

select 'EB_REQ1_SETUP' as section,
       (select count(*) from auth.users where email like 'eb-u%@test.test') as users_created,
       (select value from engine_b_config where key = 'ENGINE_B_ENABLED') as flag,
       (select status from engine_b_rounds where id = '00000000-0000-0000-0000-000000000101') as round_status,
       (select count(*) from engine_b_round_lobbies where round_id = '00000000-0000-0000-0000-000000000101') as lobby_joins;
