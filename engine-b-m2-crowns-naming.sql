-- ============================================================
-- M2 — Weekly place crowns + reveal naming (Engine B Season 1)
-- Run in Supabase SQL Editor BEFORE Wed 6 Jan 2027 18:00 HKT.
-- Safe/idempotent: schema additions guarded, function replaced.
-- Crown transfer: ON CONFLICT DO UPDATE on the partial unique
-- index; places with no entries in a week keep their holder.
-- ============================================================

alter table engine_b_season_crowns
  add column if not exists id uuid not null default gen_random_uuid();
alter table engine_b_season_crowns
  add column if not exists week_number int;

do $$
declare v_pk text;
begin
  select conname into v_pk
  from pg_constraint
  where conrelid = 'engine_b_season_crowns'::regclass and contype = 'p';
  if v_pk is not null then
    execute format('alter table engine_b_season_crowns drop constraint %I', v_pk);
  end if;
end $$;

alter table engine_b_season_crowns add primary key (id);

create unique index if not exists engine_b_season_crowns_place_uq
  on engine_b_season_crowns (season_id, place_id)
  where crown_type = 'place_crown';
create unique index if not exists engine_b_season_crowns_keeper_uq
  on engine_b_season_crowns (season_id)
  where crown_type = 'keeper_of_central';

update engine_b_season_crowns set week_number = 1
  where crown_type = 'place_crown' and week_number is null;

create or replace function engine_b_finalize_week(p_season_id uuid, p_week_number int, p_force boolean default false)
returns json language plpgsql security definer as $$
declare
  v_week record;
  v_season record;
  v_entry_count int;
  v_vote_count int;
  v_voter_count int;
  v_score record;
  v_row jsonb;
  v_winners jsonb := '[]'::jsonb;
  v_crown_user uuid;
  v_crown_score numeric(6,2);
begin
  select * into v_week from engine_b_weeks w
  where w.season_id = p_season_id and w.week_number = p_week_number;
  if not found then raise exception 'WEEK_NOT_FOUND'; end if;

  if p_force and not engine_b_is_admin() then
    raise exception 'FORCE_REQUIRES_ADMIN';
  end if;

  if v_week.status = 'revealed' then
    return json_build_object('ok', true, 'already_finalised', true, 'status', 'revealed');
  end if;
  if now() < v_week.voting_closes_at and not p_force then
    raise exception 'REVEAL_NOT_DUE';
  end if;

  -- If entry close never ran, run it now
  if v_week.status = 'entries_open' then
    perform engine_b_close_entries(p_season_id, p_week_number);
    select * into v_week from engine_b_weeks w
    where w.season_id = p_season_id and w.week_number = p_week_number;
    if v_week.status <> 'voting' then
      raise exception 'WEEK_NOT_REVEALABLE';
    end if;
  end if;

  select * into v_season from engine_b_seasons where id = p_season_id;

  select count(*) into v_entry_count
  from engine_b_entries
  where season_id = p_season_id and week_number = p_week_number;

  select count(*), count(distinct voter_id) into v_vote_count, v_voter_count
  from engine_b_votes
  where season_id = p_season_id and week_number = p_week_number;

  -- Score every entry
  for v_score in
    select e.id as entry_id, e.user_id, e.place_id
    from engine_b_entries e
    where e.season_id = p_season_id and e.week_number = p_week_number
  loop
    -- Score once per entry, then unpack the JSON into typed columns.
    -- (A function call cannot carry -> directly in a FROM item.)
    v_row := jsonb_build_object('x', engine_b_score_entry(v_score.entry_id)) -> 'x';
    insert into engine_b_weekly_scores
      (season_id, week_number, entry_id, user_id, place_id,
       base_points, voting_points, rating_count, insufficient_ratings,
       rarity, rarity_factor, difficulty_multiplier, rarity_points,
       total, config_snapshot)
    values
      (p_season_id, p_week_number, v_score.entry_id, v_score.user_id, v_score.place_id,
       1,
       (v_row ->> 'voting_points')::numeric,
       (v_row ->> 'rating_count')::int,
       (v_row ->> 'insufficient_ratings')::boolean,
       (v_row ->> 'rarity')::text,
       (v_row ->> 'rarity_factor')::numeric,
       (v_row ->> 'difficulty_multiplier')::numeric,
       (v_row ->> 'rarity_points')::numeric,
       (v_row ->> 'total')::numeric,
       (v_row ->> 'config_snapshot')::jsonb)
    on conflict (season_id, week_number, entry_id) do nothing;
  end loop;

  -- Weekly winner per place: highest score, ties to earliest submission.
  -- Display name: profile nickname if set, else participant display name
  -- only when the user opted in (show_name), else "Member".
  -- Never expose email, Google full name, or raw UUID.
  for v_score in
    select distinct on (e.place_id) e.place_id, e.id as entry_id, e.user_id, ws.total,
           coalesce(
             nullif(trim(pp.display_name), ''),
             case when coalesce(p.show_name, false) then nullif(trim(p.display_name), '') end,
             'Member'
           ) as name,
           coalesce(p.display_colour, '#6c757d') as colour,
           e.letter
    from engine_b_entries e
    join engine_b_weekly_scores ws on ws.entry_id = e.id
      and ws.season_id = p_season_id and ws.week_number = p_week_number
    left join engine_b_participants p
      on p.season_id = p_season_id and p.user_id = e.user_id
    left join public.etie_profiles pp
      on pp.user_id = e.user_id
    where e.season_id = p_season_id and e.week_number = p_week_number
    order by e.place_id, ws.total desc, e.created_at asc
  loop
    v_winners := v_winners || jsonb_build_array(
      jsonb_build_object(
        'place_id', v_score.place_id,
        'user_id', v_score.user_id,
        'name', v_score.name,
        'colour', v_score.colour,
        'score', v_score.total,
        'letter', v_score.letter
      )
    );

    -- Assign/transfer place crown to this week's winner (first row per
    -- place due to ORDER BY). Places with no entries this week are not
    -- visited here, so the previous holder retains the crown until beaten.
    insert into engine_b_season_crowns
      (season_id, place_id, crown_type, user_id, score, week_number, awarded_at)
    values
      (p_season_id, v_score.place_id, 'place_crown', v_score.user_id, v_score.total, p_week_number, now())
    on conflict (season_id, place_id) where crown_type = 'place_crown' do update
      set user_id = excluded.user_id,
          score = excluded.score,
          week_number = excluded.week_number,
          awarded_at = now();
  end loop;

  -- Publish reveal per place
  for v_score in
    select place_id, count(*) as ec
    from engine_b_entries
    where season_id = p_season_id and week_number = p_week_number
    group by place_id
  loop
    insert into engine_b_place_reveals
      (season_id, week_number, place_id, entry_count, vote_count, voter_count,
       weekly_winners, place_crown_user_id, place_crown_score, published_at)
    values
      (p_season_id, p_week_number, v_score.place_id, v_score.ec,
       v_vote_count, v_voter_count,
       (select coalesce(jsonb_agg(w order by (w->>'score')::numeric desc), '[]'::jsonb)
        from jsonb_array_elements(v_winners) w
        where (w->>'place_id') = v_score.place_id),
       (select user_id from engine_b_season_crowns
        where season_id = p_season_id and place_id = v_score.place_id
          and crown_type = 'place_crown'),
       (select score from engine_b_season_crowns
        where season_id = p_season_id and place_id = v_score.place_id
          and crown_type = 'place_crown'),
       now())
    on conflict (season_id, week_number, place_id) do nothing;
  end loop;

  -- Update season standings (cumulative)
  insert into engine_b_season_standings (season_id, user_id, total_points, entries_submitted)
  select p_season_id, user_id, sum(total), count(*)
  from engine_b_weekly_scores
  where season_id = p_season_id and week_number = p_week_number
  group by user_id
  on conflict (season_id, user_id) do update
    set total_points = engine_b_season_standings.total_points + excluded.total_points,
        entries_submitted = engine_b_season_standings.entries_submitted + excluded.entries_submitted,
        updated_at = now();

  -- Mirror into private points ledger
  perform engine_b_private_points_upsert_multi(p_season_id);

  update engine_b_weeks set status = 'revealed'
  where season_id = p_season_id and week_number = p_week_number;

  return json_build_object(
    'ok', true,
    'weekly_winners', v_winners,
    'entry_count', v_entry_count,
    'vote_count', v_vote_count,
    'voter_count', v_voter_count
  );
end;
$$;
