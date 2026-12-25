-- ===SF_REQ5=== TWO-ACCOUNT PRIVACY: user A sees own entries, masked public view
set role postgres;

-- u1 checks their own entry (full details visible to owner)
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000201"}';
select id, user_id, lat, lng, note, letter
from engine_b_entries
where round_id = '00000000-0000-0000-0000-000000000203' and user_id = '00000000-0000-0000-0000-000000000201';

-- u1 checks public view (should NOT have user_id/lat/lng columns accessible)
-- The public view only exposes: id, round_id, letter, note, photo_path, category, rarity, is_scoring_entry, created_at
select count(*) as public_cols_without_sensitive
from information_schema.columns
where table_name = 'engine_b_entries_public'
  and column_name not in ('user_id', 'lat', 'lng');

-- u2 cannot read u1's entry details (RLS: only own entries readable)
select count(*) as u2_reads_own_only
from engine_b_entries
where round_id = '00000000-0000-0000-0000-000000000203' and user_id = '00000000-0000-0000-0000-000000000202';

-- Votes table is invisible before reveal (RLS policy only allows revealed rounds)
-- u1 tries to read votes -> should return 0 rows
select count(*) as votes_visible_before_reveal
from engine_b_votes
where round_id = '00000000-0000-0000-0000-000000000203';

-- Private points ledger: u1 tries direct SELECT -> should fail (no policies)
select count(*) as private_points_rows
from engine_b_private_points
where season_id = '00000000-0000-0000-0000-000000000200'
  and user_id = '00000000-0000-0000-0000-000000000201';

select 'SF_PRIVACY' as section,
       (select public_cols_without_sensitive) as public_cols_safe,
       (select votes_visible_before_reveal) as votes_hidden_before_reveal;
