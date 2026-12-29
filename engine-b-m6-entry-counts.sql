-- ============================================================
-- M6 — Entry counts aggregate view (status dot)
-- Run in Supabase SQL Editor before Season 1 starts.
-- Idempotent CREATE OR REPLACE VIEW.
-- ============================================================

"create or replace view engine_b_entry_counts as
select season_id, week_number, count(*)::int as entry_count
from engine_b_entries
group by season_id, week_number;
grant select on engine_b_entry_counts to authenticated;
