-- ===EB_REQ7=== IDEMPOTENCY TEST (re-finalize as admin)
set request.jwt.claims = '{"sub":"9f2e8d41-0394-4e25-9758-e1d7c7b52a2a"}';
set role authenticated;
select engine_b_finalize_round('00000000-0000-0000-0000-000000000101', false) as re_finalize_result;

-- Verify no duplicate score rows
select 'EB_REQ7_IDEMPOTENT' as section,
       (select count(*) from engine_b_weekly_scores where round_id = '00000000-0000-0000-0000-000000000101') as score_count_after_rerun,
       (select count(*) from engine_b_place_reveals where round_id = '00000000-0000-0000-0000-000000000101') as reveal_count_after_rerun;

-- ===EB_REQ8=== CLEANUP (admin)
-- Delete test season (cascades rounds, entries, votes, scores, standings, reveals, etc.)
set request.jwt.claims = '{"sub":"9f2e8d41-0394-4e25-9758-e1d7c7b52a2a"}';
set role authenticated;
delete from engine_b_seasons where id = '00000000-0000-0000-0000-000000000100';

-- Delete test users
delete from auth.users where email like 'eb-u%@test.test';

-- Flag OFF
update engine_b_config set value = 'false' where key = 'ENGINE_B_ENABLED';

select 'EB_REQ8_CLEANUP' as section,
       (select count(*) from engine_b_seasons where id = '00000000-0000-0000-0000-000000000100') as test_seasons_left,
       (select count(*) from auth.users where email like 'eb-u%@test.test') as test_users_left,
       (select value from engine_b_config where key = 'ENGINE_B_ENABLED') as flag;
