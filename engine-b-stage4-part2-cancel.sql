-- ===SF_REQ2=== CANCEL PATH: 3 lobby joiners (<4) -> cancelled
set role postgres;

insert into engine_b_rounds (id, season_id, week_number, place_id, status,
                             opens_at, lobby_closes_at, entry_closes_at,
                             voting_closes_at, reveal_at)
values ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000200', 1, 'peel-street', 'lobby',
        now() - interval '3 days', now() - interval '2 hours', now() + interval '1 hour',
        now() + interval '2 hours', now() + interval '3 hours')
on conflict (id) do nothing;

-- Only 3 users join (u1-u3) -> below min 4
insert into engine_b_round_lobbies (round_id, user_id)
select '00000000-0000-0000-0000-000000000201', u.id
from auth.users u
where u.id in (
  '00000000-0000-0000-0000-000000000201',
  '00000000-0000-0000-0000-000000000202',
  '00000000-0000-0000-0000-000000000203'
)
on conflict (round_id, user_id) do nothing;

-- Run tick as u1 -> lobby closes, 3 joined <4 -> cancelled
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select engine_b_tick() as tick_result;

select 'SF_CANCEL' as section,
       (select status from engine_b_rounds where id = '00000000-0000-0000-0000-000000000201') as round_status,
       (select status = 'cancelled' from engine_b_rounds where id = '00000000-0000-0000-0000-000000000201') as passed,
       (select count(*) from engine_b_place_reveals where round_id = '00000000-0000-0000-0000-000000000201') as cancel_reveal_record,
       (select round_status from engine_b_place_reveals where round_id = '00000000-0000-0000-0000-000000000201') as cancel_reveal_status;
