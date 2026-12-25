-- ===EB_REQ5=== VOTING TESTS
-- R1 is now 'voting'. Cast votes on entries.

-- First, get entry IDs for u1-u4's entries
-- u1's entry, u2's entry, u3's entry, u4's entry

-- V1: u2 votes 4 on u1's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
set role authenticated;
with e1 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000001')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e1), 4) as v1;

-- V2: u3 votes 4 on u1's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000003"}';
set role authenticated;
with e1 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000001')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e1), 4) as v2;

-- V3: u4 votes 4 on u1's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000004"}';
set role authenticated;
with e1 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000001')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e1), 4) as v3;

-- V4: u1 self-vote -> SELF_VOTE_NOT_ALLOWED
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;
with e1 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000001')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e1), 5) as v4_should_fail;

-- V5: rating out of range -> RATING_MUST_BE_1_TO_5
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
set role authenticated;
with e1 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000001')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e1), 9) as v5_should_fail;

-- V6: u1 votes 5 on u2's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;
with e2 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000002')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e2), 5) as v6;

-- V7: u3 votes 5 on u2's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000003"}';
set role authenticated;
with e2 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000002')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e2), 5) as v7;

-- V8: u4 votes 5 on u2's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000004"}';
set role authenticated;
with e2 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000002')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e2), 5) as v8;

-- V9: u1 votes 3 on u3's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;
with e3 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000003')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e3), 3) as v9;

-- V10: u2 votes 3 on u3's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
set role authenticated;
with e3 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000003')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e3), 3) as v10;

-- V11: u4 votes 3 on u3's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000004"}';
set role authenticated;
with e3 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000003')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e3), 3) as v11;

-- V12: u1 votes 2 on u4's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;
with e4 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000004')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e4), 2) as v12;

-- V13: u2 votes 2 on u4's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
set role authenticated;
with e4 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000004')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e4), 2) as v13;

-- V14: u3 votes 2 on u4's entry
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000003"}';
set role authenticated;
with e4 as (select id from engine_b_entries where round_id = '00000000-0000-0000-0000-000000000101' and user_id = '00000000-0000-0000-0000-000000000004')
select engine_b_cast_vote('00000000-0000-0000-0000-000000000101', (select id from e4), 2) as v14;

-- Verify vote counts
select 'EB_REQ5_VOTES' as section,
       (select count(*) from engine_b_votes where round_id = '00000000-0000-0000-0000-000000000101') as total_votes,
       (select count(distinct voter_id) from engine_b_votes where round_id = '00000000-0000-0000-0000-000000000101') as distinct_voters;
