-- ===SF_REQ4=== FORCE FINALIZE PATH: admin forces reveal before time
set role postgres;

insert into engine_b_rounds (id, season_id, week_number, place_id, status,
                             opens_at, lobby_closes_at, entry_closes_at,
                             voting_closes_at, reveal_at)
values ('00000000-0000-0000-0000-000000000203', '00000000-0000-0000-0000-000000000200', 3, 'peel-street', 'lobby',
        now() - interval '3 days', now() - interval '2 hours', now() + interval '1 hour',
        now() + interval '2 hours', now() + interval '3 hours')
on conflict (id) do nothing;

-- 4 users join -> opens
insert into engine_b_round_lobbies (round_id, user_id)
select '00000000-0000-0000-0000-000000000203', u.id
from auth.users u
where u.id in (
  '00000000-0000-0000-0000-000000000201',
  '00000000-0000-0000-0000-000000000202',
  '00000000-0000-0000-0000-000000000203',
  '00000000-0000-0000-0000-000000000204'
)
on conflict (round_id, user_id) do nothing;

-- Open via tick
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select engine_b_tick() as tick_open;

-- 4 entries submitted
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000203', 22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000201/photo1.jpg', 'E1', 'food_drink', null, true) as f_e1;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000202"}';
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000203', 22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000202/photo2.jpg', 'E2', 'food_drink', null, true) as f_e2;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000203"}';
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000203', 22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000203/photo3.jpg', 'E3', 'food_drink', null, true) as f_e3;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000204"}';
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000203', 22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000204/photo4.jpg', 'E4', 'food_drink', null, true) as f_e4;

-- Move entry_closes_at past, close entries via tick
set role postgres;
update engine_b_rounds set entry_closes_at = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-000000000203';

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select engine_b_tick() as tick_close;

-- Admin force-finalize before reveal_at (reveal_at is still in the future)
set role postgres;
select engine_b_finalize_round('00000000-0000-0000-0000-000000000203', true) as force_finalize_result;

select 'SF_FORCE' as section,
       (select status from engine_b_rounds where id = '00000000-0000-0000-0000-000000000203') as round_status,
       (select status = 'revealed' from engine_b_rounds where id = '00000000-0000-0000-0000-000000000203') as passed,
       (select count(*) from engine_b_weekly_scores where round_id = '00000000-0000-0000-0000-000000000203') as force_score_rows,
       (select round_status from engine_b_place_reveals where round_id = '00000000-0000-0000-0000-000000000203') as force_reveal_status;
