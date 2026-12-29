-- ============================================================
-- M4 — Mask rarity in public entries view until week revealed
-- Run in Supabase SQL Editor before Season 1 voting opens.
-- Idempotent CREATE OR REPLACE VIEW.
-- ============================================================

create or replace view engine_b_entries_public as
select
  e.id,
  e.season_id,
  e.week_number,
  e.letter,
  e.note,
  e.photo_path,
  case when w.status = 'revealed' then e.rarity else null end as rarity,
  e.created_at
from engine_b_entries e
join engine_b_weeks w
  on w.season_id = e.season_id and w.week_number = e.week_number
where e.letter is not null
  and engine_b_is_enabled()
  and engine_b_is_allowed(auth.uid())
  and not exists (
    select 1 from public.blocks b
    where (b.blocker_id = auth.uid() and b.blocked_id = e.user_id)
       or (b.blocker_id = e.user_id and b.blocked_id = auth.uid())
  );
grant select on engine_b_entries_public to authenticated;
