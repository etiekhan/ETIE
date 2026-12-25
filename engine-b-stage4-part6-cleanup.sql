-- ===SF_REQ6=== CLEANUP
set role postgres;

delete from engine_b_seasons where id = '00000000-0000-0000-0000-000000000200';
delete from auth.users where email like 'sf-u%@test.test';
update engine_b_config set value = 'false' where key = 'ENGINE_B_ENABLED';

select 'SF_CLEANUP' as section,
       (select count(*) from engine_b_seasons where id = '00000000-0000-0000-0000-000000000200') as test_seasons_left,
       (select count(*) from auth.users where email like 'sf-u%@test.test') as test_users_left,
       (select value from engine_b_config where key = 'ENGINE_B_ENABLED') as flag;
