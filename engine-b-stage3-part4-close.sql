-- ===EB_REQ4=== CLOSE ENTRIES TEST
-- Step 1: Move entry_closes_at to past (admin operation)
set request.jwt.claims = '{"sub":"9f2e8d41-0394-4e25-9758-e1d7c7b52a2a"}';
set role authenticated;
update engine_b_rounds set entry_closes_at = now() - interval '1 minute'
 where id = '00000000-0000-0000-0000-000000000101';

-- Step 2: Run tick (as any user) -> closes entries, >=4 entries -> voting
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;
select engine_b_tick() as tick_result;

select 'EB_REQ4_CLOSE' as section,
       (select status from engine_b_rounds where id = '00000000-0000-0000-0000-000000000101') as round_status,
       (select status = 'voting' as is_voting) as passed;
