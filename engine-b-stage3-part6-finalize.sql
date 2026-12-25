-- ===EB_REQ6=== FINALIZE + SCORING FORMULA TESTS
-- Move voting_closes_at and reveal_at to past (admin), then finalize

set request.jwt.claims = '{"sub":"9f2e8d41-0394-4e25-9758-e1d7c7b52a2a"}';
set role authenticated;
update engine_b_rounds set voting_closes_at = now() - interval '1 minute', reveal_at = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-000000000101';

-- Finalize as admin (force not needed since reveal_at is past)
set request.jwt.claims = '{"sub":"9f2e8d41-0394-4e25-9758-e1d7c7b52a2a"}';
set role authenticated;
select engine_b_finalize_round('00000000-0000-0000-0000-000000000101', false) as finalize_result;

-- Check round status
select 'EB_REQ6_FINALIZE' as section,
       (select status from engine_b_rounds where id = '00000000-0000-0000-0000-000000000101') as round_status,
       (select count(*) from engine_b_weekly_scores where round_id = '00000000-0000-0000-0000-000000000101') as score_rows;

-- Scoring formula verification:
-- u1: 3 votes avg 4.00, common rarity (R=0), D=1.0 -> S = 1 + 4 + 0 = 5.00
-- u2: 3 votes avg 5.00, common -> S = 1 + 5 + 0 = 6.00
-- u3: 3 votes avg 3.00, common -> S = 1 + 3 + 0 = 4.00
-- u4: 3 votes avg 2.00, common -> S = 1 + 2 + 0 = 3.00
-- Winner: u2 with 6.00

select 'EB_REQ6_SCORES' as section,
       e.user_id,
       ws.total,
       ws.voting_points,
       ws.rating_count,
       ws.insufficient_ratings,
       ws.rarity
from engine_b_weekly_scores ws
join engine_b_entries e on e.id = ws.entry_id
where ws.round_id = '00000000-0000-0000-0000-000000000101'
order by ws.total desc;

-- Check season standings
select 'EB_REQ6_STANDINGS' as section,
       user_id, total_points, weeks_won, is_holder
from engine_b_season_standings
where season_id = '00000000-0000-0000-0000-000000000100'
order by total_points desc;

-- Check place_reveals
select 'EB_REQ6_REVEALS' as section,
       round_status, entry_count, vote_count, voter_count, winner_score, place_state
from engine_b_place_reveals
where round_id = '00000000-0000-0000-0000-000000000101';

-- Check ownership_history
select 'EB_REQ6_OWNERSHIP' as section,
       place_id, week_number, from_holder, to_holder, changed_at
from engine_b_ownership_history
where season_id = '00000000-0000-0000-0000-000000000100';

-- Check private points via engine_b_my_points (as u2, the winner)
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
set role authenticated;
select engine_b_my_points('00000000-0000-0000-0000-000000000100') as my_points;
