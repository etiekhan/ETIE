-- ===EB_REQ3=== ENTRY SUBMISSION TESTS (run as u1-u5)
-- Peel-street centroid: lat=22.2842, lng=114.1529 (inside the polygon)
-- Chai Wan (outside all polygons): lat=22.3200, lng=114.1800

-- E1: u1 submits valid entry to R1 (in lobby, inside peel-street)
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000101',
  22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000001/photo1.jpg',
  'Morning coffee', 'food_drink', null, true
) as e1_entry_id;

-- E2: u2 submits valid entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
set role authenticated;
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000101',
  22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000002/photo2.jpg',
  'Street food', 'food_drink', null, true
) as e2_entry_id;

-- E3: u3 submits valid entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000003"}';
set role authenticated;
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000101',
  22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000003/photo3.jpg',
  'Dim sum', 'food_drink', null, true
) as e3_entry_id;

-- E4: u4 submits valid entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000004"}';
set role authenticated;
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000101',
  22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000004/photo4.jpg',
  'Tea house', 'food_drink', null, true
) as e4_entry_id;

-- E5: u1 duplicate scoring entry -> SCORING_ENTRY_ALREADY_EXISTS
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000101',
  22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000001/photo5.jpg',
  'Duplicate', 'food_drink', null, true
) as e5_should_fail;

-- E6: u5 not in lobby -> NOT_IN_LOBBY
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005"}';
set role authenticated;
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000101',
  22.2842, 114.1529,
  '00000000-0000-0000-0000-000000000005/photo5.jpg',
  'Not in lobby', 'food_drink', null, true
) as e6_should_fail;

-- E7: out of area (Chai Wan) -> POINT_NOT_IN_THIS_ROUND_PLACE
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005"}';
set role authenticated;
select engine_b_submit_entry(
  '00000000-0000-0000-0000-000000000101',
  22.3200, 114.1800,
  '00000000-0000-0000-0000-000000000005/photo7.jpg',
  'Outside Central', 'food_drink', null, true
) as e7_should_fail;

-- Verify: 4 submitted entries in R1
select 'EB_REQ3_ENTRIES' as section,
       (select count(*) from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and status = 'submitted' and is_scoring_entry) as scoring_entry_count;
