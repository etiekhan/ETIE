-- ============================================================
-- M5 — Weekly Featured Spots seed (runbook)
-- Run the WEEK 1 block in Supabase SQL Editor before entries open
-- (Wed 6 Jan 2027 18:00 HKT). Rotation blocks are for after each
-- Wednesday reveal, BEFORE the next week's entries matter.
-- Uses existing engine_b_rarity_profiles rows only — no new table.
-- Place ids / categories below are the real schema values:
--   places: peel-street, tai-kwun, princes-building,
--           aia-observation-wheel, lan-kwai-fong, honky-tonks,
--           sheung-wan-market
--   categories: food_drink, social, culture_exhibitions,
--           architecture_design, events_performances,
--           local_discoveries, personal_experiences
-- (The draft rotation's 'outdoors_scenic' category and the
--  'sheung-wan-cooked-food-market' / 'honky-tonks-tavern' slugs do
--  not exist in this schema; equivalents are used here.)
-- Prefer the in-app Admin editor (M10 RPC) for rotations after Week 1.
-- ============================================================

-- ---------- WEEK 1 (active seed) ----------
update engine_b_rarity_profiles
set rarity = 'exceptional', last_changed_reason = 'Week 1 featured spot'
where season_id = (select id from engine_b_seasons where name = 'Season 1 — Central' limit 1)
  and place_id = 'lan-kwai-fong' and category = 'social';

update engine_b_rarity_profiles
set rarity = 'rare', last_changed_reason = 'Week 1 featured spot'
where season_id = (select id from engine_b_seasons where name = 'Season 1 — Central' limit 1)
  and place_id = 'peel-street' and category = 'food_drink';

update engine_b_rarity_profiles
set rarity = 'uncommon', last_changed_reason = 'Week 1 featured spot'
where season_id = (select id from engine_b_seasons where name = 'Season 1 — Central' limit 1)
  and place_id = 'tai-kwun' and category = 'culture_exhibitions';

-- Verify:
-- select place_id, category, rarity from engine_b_rarity_profiles
-- where rarity <> 'common'
--   and season_id = (select id from engine_b_seasons where name = 'Season 1 — Central' limit 1)
-- order by place_id, category;  -- expect exactly 3 rows

-- ---------- ROTATION TEMPLATE (run after each Wed 18:00 reveal) ----------
-- 1) Reset previous featured spots:
-- update engine_b_rarity_profiles
-- set rarity = 'common', last_changed_reason = 'Featured rotation'
-- where rarity <> 'common'
--   and season_id = (select id from engine_b_seasons where name = 'Season 1 — Central' limit 1);
-- 2) Set the new three (Week 2 example):
-- update engine_b_rarity_profiles set rarity='exceptional', last_changed_reason='Week 2 featured spot'
--   where place_id='sheung-wan-market' and category='food_drink' and season_id=(select id from engine_b_seasons where name='Season 1 — Central' limit 1);
-- update engine_b_rarity_profiles set rarity='rare', last_changed_reason='Week 2 featured spot'
--   where place_id='aia-observation-wheel' and category='local_discoveries' and season_id=(select id from engine_b_seasons where name='Season 1 — Central' limit 1);
-- update engine_b_rarity_profiles set rarity='uncommon', last_changed_reason='Week 2 featured spot'
--   where place_id='princes-building' and category='culture_exhibitions' and season_id=(select id from engine_b_seasons where name='Season 1 — Central' limit 1);
-- Week 3: honky-tonks/social=exceptional, tai-kwun/social=rare, lan-kwai-fong/food_drink=uncommon
-- Week 4: princes-building/local_discoveries=exceptional, sheung-wan-market/social=rare, peel-street/social=uncommon
