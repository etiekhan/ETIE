-- Place display names (EN + ZH) as supplied by Ethan, 2027-01-01.
-- Ids/slugs unchanged, so featured spots, entries and crowns are unaffected.
update engine_b_places set name_en = 'Big K', name_zh = '畢馬威萬歲'
  where id = 'princes-building';
update engine_b_places set name_en = 'Lanks', name_zh = '老蘭'
  where id = 'lan-kwai-fong';
update engine_b_places set name_zh = 'AIA摩天輪'
  where id = 'aia-observation-wheel';
update engine_b_places set name_en = 'Sheung Wan Market', name_zh = '上環熟食中心'
  where id = 'sheung-wan-market';
update engine_b_places set name_en = 'Peel Street', name_zh = '卑利街'
  where id = 'peel-street';
update engine_b_places set name_en = 'Tai Kwun', name_zh = '大館'
  where id = 'tai-kwun';
update engine_b_places set name_zh = null
  where id = 'honky-tonks';

-- verify
select id, name_en, name_zh from engine_b_places order by display_order;
