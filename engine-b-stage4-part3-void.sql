-- ===SF_REQ3=== VOID PATH: 4 lobby joiners (open), but only 2 entries (<4) -> void
set role postgres;

insert into engine_b_rounds (id, season_id, week_number, place_id, status,
                             opens_at, lobby_closes_at, entry_closes_at,
                             voting_closes_at, reveal_at)
values ('00000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-000000000200', 2, 'tai-kwun', 'lobby',
        now() - interval '3 days', now() - interval '2 hours', now() + interval '1 hour',
        now() + interval '2 hours', now() + interval '3 hours')
on conflict (id) do nothing;

-- 4 users join (u1-u4) -> >=4 so tick opens it
insert into engine_b_round_lobbies (round_id, user_id)
select '00000000-0000-0000-0000-000000000202', u.id
from auth.users u
where u.id in (
  '00000000-0000-0000-0000-000000000201',
  '00000000-0000-0000-0000-000000000202',
  '00000000-0000-0000-0000-000000000203',
  '00000000-0000-0000-0000-000000000204'
)
on conflict (round_id, user_id) do nothing;

-- Run tick as u1 -> opens the round
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select engine_b_tick() as tick_open;

-- Only 2 users submit entries (u1, u2) -> <4 so close will void
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000202',
  22.2805, 114.1525,
  '00000000-0000-0000-0000-000000000201/photo1.jpg',
  'Entry A', 'food_drink', null, true
) as void_e1;

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000202"}';
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000202',
  22.2805, 114.1525,
  '00000000-0000-0000-0000-000000000202/photo2.jpg',
  'Entry B', 'food_drink', null, true
) as void_e2;

-- Move entry_closes_at to past, run tick -> close entries, 2 entries <4 -> void
set role postgres;
update engine_b_rounds set entry_closes_at = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-000000000202';

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select engine_b_tick() as tick_close;

select 'SF_VOID' as section,
       (select status from engine_b_rounds where id = '00000000-0000-0000-0000-000000000202') as round_status,
       (select status = 'void' from engine_b_rounds where id = '00000000-0000-0000-0000-000000000202') as passed,
       (select round_status from engine_b_place_reveals where round_id = '00000000-0000-0000-0000-000000000202') as void_reveal_status,
       (select entry_count from engine_b_place_reveals where round_id = '00000000-0000-0000-0000-000000000202') as void_entry_count;
