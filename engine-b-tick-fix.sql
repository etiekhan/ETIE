-- ============================================================
-- Engine B tick fix — apply to LIVE project in Supabase SQL Editor
-- Adds: weeks pending -> entries_open, scheduled private-points
-- cleanup (season end + 30 days). Idempotent CREATE OR REPLACE.
-- Safe: function replacement only, no data changes.
-- ============================================================

create or replace function engine_b_tick()
returns json language plpgsql security definer as $$
declare
  v_s record;
  v_joined int;
  v_started uuid[] := '{}'::uuid[];
  v_cancelled uuid[] := '{}'::uuid[];
  v_opened uuid[] := '{}'::uuid[];
  v_entered uuid[] := '{}'::uuid[];
  v_revealed uuid[] := '{}'::uuid[];
begin
  if not engine_b_is_enabled() or not engine_b_is_allowed(auth.uid()) then
    raise exception 'NOT_ALLOWED';
  end if;

  -- (a) Season lobby: min 4 joiners -> active, else cancel
  for v_s in
    select * from engine_b_seasons
    where status = 'lobby' and now() >= starts_at
    order by starts_at
  loop
    select count(*) into v_joined from engine_b_season_lobby
    where season_id = v_s.id;
    if v_joined >= v_s.min_lobby_joins then
      update engine_b_seasons set status = 'active' where id = v_s.id;
      v_started := v_started || v_s.id;
    else
      update engine_b_seasons set status = 'cancelled' where id = v_s.id;
      v_cancelled := v_cancelled || v_s.id;
    end if;
  end loop;

  -- (a2) Weekly: pending -> entries_open at entries_open_at (Wed 18:00).
  -- After lobby activation so a cancelled season never opens entries;
  -- loop (b) below then closes the week if its window already passed.
  for v_s in
    select w.* from engine_b_weeks w
    join engine_b_seasons s on s.id = w.season_id
    where w.status = 'pending' and s.status = 'active'
      and now() >= w.entries_open_at
    order by w.entries_open_at
  loop
    update engine_b_weeks set status = 'entries_open'
    where id = v_s.id and status = 'pending';
    if found then v_opened := v_opened || v_s.id; end if;
  end loop;

  -- (b) Weekly: entries_open -> voting at Mon 12:00
  for v_s in
    select w.* from engine_b_weeks w
    join engine_b_seasons s on s.id = w.season_id
    where w.status = 'entries_open' and s.status = 'active'
      and now() >= w.entries_close_at
    order by w.entries_close_at
  loop
    perform engine_b_close_entries(v_s.season_id, v_s.week_number);
    v_entered := v_entered || v_s.id;
  end loop;

  -- (c) Weekly: voting -> revealed at Wed 18:00
  for v_s in
    select w.* from engine_b_weeks w
    join engine_b_seasons s on s.id = w.season_id
    where w.status = 'voting' and s.status = 'active'
      and now() >= w.voting_closes_at
    order by w.voting_closes_at
  loop
    begin
      perform engine_b_finalize_week(v_s.season_id, v_s.week_number, false);
      v_revealed := v_revealed || v_s.id;
    exception when others then
      null;
    end;
  end loop;

  -- (d) Season: all weeks revealed -> completed + Keeper of Central
  for v_s in
    select s.* from engine_b_seasons s
    where s.status = 'active'
      and not exists (
        select 1 from engine_b_weeks w
        where w.season_id = s.id and w.status <> 'revealed'
      )
      and now() >= s.ends_at
  loop
    perform engine_b_finalize_season(v_s.id, false);
  end loop;

  -- (e) Cleanup: delete private points ledger at season end + 30 days.
  for v_s in
    select s.* from engine_b_seasons s
    where s.status in ('completed','cancelled','archived')
      and now() >= s.ends_at + interval '30 days'
  loop
    perform engine_b_cleanup_season(v_s.id);
  end loop;

  return json_build_object(
    'ok', true,
    'started', to_jsonb(v_started),
    'cancelled', to_jsonb(v_cancelled),
    'weeks_opened', to_jsonb(v_opened),
    'entries_closed', to_jsonb(v_entered),
    'revealed', to_jsonb(v_revealed)
  );
end;
$$;

grant execute on function engine_b_tick() to authenticated;
