-- ============================================================
-- M10 — Admin RPC: set weekly featured spots (single transaction)
-- Run in Supabase SQL Editor before Season 1 starts.
-- Idempotent CREATE OR REPLACE FUNCTION. Admin enforced server-side.
-- ============================================================

create or replace function engine_b_set_featured_spots(
  p_season_id uuid,
  p_exceptional_place text, p_exceptional_cat text,
  p_rare_place text, p_rare_cat text,
  p_uncommon_place text, p_uncommon_cat text,
  p_reason text default 'Weekly featured rotation'
) returns json language plpgsql security definer as $$
declare
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Weekly featured rotation');
  v_pair text;
  v_pairs text[] := array[
    p_exceptional_place || '|' || p_exceptional_cat,
    p_rare_place || '|' || p_rare_cat,
    p_uncommon_place || '|' || p_uncommon_cat
  ];
  v_pair_row text;
begin
  if not engine_b_is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  -- No duplicate (place, category) pairs (exact string compare after trim)
  if (select count(distinct trim(p)) from unnest(v_pairs) as p) <> 3 then
    raise exception 'DUPLICATE_FEATURED_SPOT';
  end if;

  -- Every chosen pair must exist as a rarity profile row for this season
  foreach v_pair_row in array v_pairs loop
    if not exists (
      select 1 from engine_b_rarity_profiles rp
      where rp.season_id = p_season_id
        and (rp.place_id || '|' || rp.category) = trim(v_pair_row)
    ) then
      raise exception 'FEATURED_SPOT_NOT_FOUND: %', v_pair_row;
    end if;
  end loop;

  -- Reset current featured rows, then set the new three (trigger requires
  -- a non-empty reason on rarity change and stamps last_changed_by).
  update engine_b_rarity_profiles
  set rarity = 'common', last_changed_reason = v_reason
  where season_id = p_season_id and rarity <> 'common';

  update engine_b_rarity_profiles
  set rarity = 'exceptional', last_changed_reason = v_reason
  where season_id = p_season_id and place_id = trim(p_exceptional_place) and category = trim(p_exceptional_cat);

  update engine_b_rarity_profiles
  set rarity = 'rare', last_changed_reason = v_reason
  where season_id = p_season_id and place_id = trim(p_rare_place) and category = trim(p_rare_cat);

  update engine_b_rarity_profiles
  set rarity = 'uncommon', last_changed_reason = v_reason
  where season_id = p_season_id and place_id = trim(p_uncommon_place) and category = trim(p_uncommon_cat);

  return json_build_object(
    'ok', true,
    'exceptional', p_exceptional_place || '|' || p_exceptional_cat,
    'rare', p_rare_place || '|' || p_rare_cat,
    'uncommon', p_uncommon_place || '|' || p_uncommon_cat
  );
end;
$$;

grant execute on function engine_b_set_featured_spots(uuid, text, text, text, text, text, text, text) to authenticated;
