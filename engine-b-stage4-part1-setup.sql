-- ============================================================
-- Stage 4 — Finalisation Rehearsal (ETIE v2, Management API)
--
-- Tests cancel/void/force paths + two-account perspective.
-- Runs as postgres (bypasses RLS) for setup, then switches
-- to specific user JWTs for function calls.
-- ============================================================

-- ===SF_REQ1=== SETUP: flag ON, test season, test users
set role postgres;

insert into auth.users (id, email, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000201'::uuid, 'sf-u1@test.test', '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000202'::uuid, 'sf-u2@test.test', '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000203'::uuid, 'sf-u3@test.test', '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000204'::uuid, 'sf-u4@test.test', '{}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000205'::uuid, 'sf-u5@test.test', '{}'::jsonb, now(), now())
on conflict (id) do nothing;

insert into engine_b_config (key, value) values ('ENGINE_B_ENABLED', 'true')
on conflict (key) do update set value = 'true', updated_at = now();

insert into engine_b_seasons (id, name, starts_at, ends_at, status, config_snapshot)
values ('00000000-0000-0000-0000-000000000200', 'Engine B Stage 4 Test',
        '2026-01-01', '2026-12-31', 'active',
        '{"difficulty_multipliers": {"peel-street": 1.0, "tai-kwun": 1.0}}'::jsonb)
on conflict (id) do nothing;

select 'SF_SETUP' as section,
       (select count(*) from auth.users where email like 'sf-u%@test.test') as users,
       (select value from engine_b_config where key = 'ENGINE_B_ENABLED') as flag;
