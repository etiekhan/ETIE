-- ===EB_REQ2=== TICK TEST: lobby -> open (run as any allowlisted user, e.g. u1)
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set role authenticated;

select engine_b_tick() as tick_result;

select 'EB_REQ2_TICK' as section,
       (select status from engine_b_rounds where id = '00000000-0000-0000-0000-000000000101') as round_status,
       (select status = 'open' as is_open) as passed;
