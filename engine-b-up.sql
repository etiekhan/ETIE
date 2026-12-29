-- ============================================================
-- Etie Engine B — "Central" place competition
-- Month-long season revision: Jan 6 – Feb 3, 2027 (4 weekly cycles)
-- UP migration. Review on DEV project first, then apply to live.
-- ============================================================

-- Isolation: everything is prefixed engine_b_ and touches no
-- existing table except two READ-ONLY references:
--   * public.hangout_logs   (entry.memory_id — validated, never copied)
--   * public.blocks         (block filtering in the entries view)
-- Nothing here changes hooks, hangouts, questions, challenges
-- or Living Film Roll privacy rules.

-- No PostGIS: boundaries are GeoJSON polygons stored as jsonb,
-- validated with tested plpgsql ray-casting.

-- Scoring formula (locked): S = 1 + V + (R × D × 2)
--   Base = 1 | V = median of 1-5 star ratings (0 if <3 ratings)
--   R = rarity factor 0 / .25 / .5 / 1 | D = place multiplier
--   ×2 applies to rarity term ONLY

-- ============================================================
-- 0. GATING FUNCTIONS (same pattern as demo_challenge_*)
-- ============================================================

-- Plain English: the master on/off switch for Engine B.
-- plpgsql (not sql) so this can be created before engine_b_config —
-- sql-language bodies are validated against tables at CREATE time.
create or replace function engine_b_is_enabled()
returns boolean language plpgsql security definer as $$
begin
  return coalesce((select value = 'true' from engine_b_config where key = 'ENGINE_B_ENABLED'), false);
end;
$$;

-- Plain English: is this user on the pilot allowlist?
-- Empty allowlist = everyone allowed (same semantics as challenges).
create or replace function engine_b_is_allowed(p_user_id uuid)
returns boolean language plpgsql security definer as $$
begin
  return p_user_id is not null and (
    not exists (select 1 from engine_b_allowlist)
    or exists (select 1 from engine_b_allowlist where user_id = p_user_id)
  );
end;
$$;

-- Plain English: the admin (same admin UUID used by the challenge config).
create or replace function engine_b_is_admin()
returns boolean language sql security definer as $$
  select auth.uid() = '9f2e8d41-0394-4e25-9758-e1d7c7b52a2a'::uuid;
$$;

-- ============================================================
-- 1. PLACES — the seven curated territories (fixed for a season)
-- ============================================================
create table if not exists engine_b_places (
  id text primary key,
  name_en text not null,
  name_zh text,
  slug text not null unique,
  place_type text not null check (place_type in
    ('street','compound','building','attraction','pub','market')),
  description text not null default '',
  boundary jsonb not null,
  difficulty text not null check (difficulty in
    ('easy','moderate','difficult','very_difficult')),
  difficulty_multiplier numeric(4,2) not null check (difficulty_multiplier between 0.5 and 2.0),
  display_order int not null default 99,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table engine_b_places enable row level security;

drop policy if exists "eb places read" on engine_b_places;
create policy "eb places read" on engine_b_places
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));

drop policy if exists "eb places admin write" on engine_b_places;
create policy "eb places admin write" on engine_b_places
  for all using (engine_b_is_admin()) with check (engine_b_is_admin());

-- ============================================================
-- 1b. GEOMETRY HELPERS (no PostGIS required)
-- ============================================================

create or replace function engine_b_point_in_polygon(
  p_polygon jsonb, p_lng double precision, p_lat double precision
) returns boolean language plpgsql immutable as $$
declare
  ring jsonb := p_polygon -> 'coordinates' -> 0;
  n int; i int := 0; j int;
  xi double precision; yi double precision;
  xj double precision; yj double precision;
  inside boolean := false;
begin
  if ring is null or jsonb_array_length(ring) < 4 then return false; end if;
  n := jsonb_array_length(ring);
  j := n - 1;
  while i < n loop
    xi := (ring -> i ->> 0)::double precision;
    yi := (ring -> i ->> 1)::double precision;
    xj := (ring -> j ->> 0)::double precision;
    yj := (ring -> j ->> 1)::double precision;
    if (yi > p_lat) <> (yj > p_lat) then
      if yj <> yi and p_lng < (xj - xi) * (p_lat - yi) / (yj - yi) + xi then
        inside := not inside;
      end if;
    end if;
    j := i; i := i + 1;
  end loop;
  return inside;
end;
$$;

create or replace function engine_b_polygon_area(p_polygon jsonb)
returns double precision language plpgsql immutable as $$
declare
  ring jsonb := p_polygon -> 'coordinates' -> 0;
  n int; i int := 0; j int;
  s double precision := 0;
  xi double precision; yi double precision;
  xj double precision; yj double precision;
begin
  if ring is null or jsonb_array_length(ring) < 4 then return 0; end if;
  n := jsonb_array_length(ring);
  j := n - 1;
  while i < n loop
    xi := (ring -> i ->> 0)::double precision;
    yi := (ring -> i ->> 1)::double precision;
    xj := (ring -> j ->> 0)::double precision;
    yj := (ring -> j ->> 1)::double precision;
    s := s + (xj - xi) * (yi + yj);
    j := i; i := i + 1;
  end loop;
  return abs(s) / 2.0;
end;
$$;

create or replace function engine_b_polygon_centroid(p_polygon jsonb)
returns jsonb language plpgsql immutable as $$
declare
  ring jsonb := p_polygon -> 'coordinates' -> 0;
  n int; i int := 0;
  sx double precision := 0; sy double precision := 0;
begin
  if ring is null or jsonb_array_length(ring) < 4 then
    return jsonb_build_array(0, 0);
  end if;
  n := jsonb_array_length(ring);
  while i < n loop
    sx := sx + (ring -> i ->> 0)::double precision;
    sy := sy + (ring -> i ->> 1)::double precision;
    i := i + 1;
  end loop;
  return jsonb_build_array(sx / n, sy / n);
end;
$$;

create or replace function engine_b_assign_place(
  p_lat double precision, p_lng double precision
) returns text language plpgsql stable security definer as $$
declare
  v_place_id text;
begin
  select p.id into v_place_id
  from engine_b_places p
  where p.is_active
    and engine_b_point_in_polygon(p.boundary, p_lng, p_lat)
  order by
    engine_b_polygon_area(p.boundary) asc,
    sqrt(power(p_lng - (engine_b_polygon_centroid(p.boundary) ->> 0)::double precision, 2)
       + power(p_lat - (engine_b_polygon_centroid(p.boundary) ->> 1)::double precision, 2)) asc
  limit 1;
  if v_place_id is null then
    raise exception 'POINT_NOT_IN_ANY_PLACE';
  end if;
  return v_place_id;
end;
$$;

-- ============================================================
-- 2. CONFIG + ALLOWLIST
-- ============================================================
create table if not exists engine_b_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table engine_b_config enable row level security;

drop policy if exists "eb config read" on engine_b_config;
create policy "eb config read" on engine_b_config
  for select using (auth.uid() is not null);
drop policy if exists "eb config write admin" on engine_b_config;
create policy "eb config write admin" on engine_b_config
  for all using (engine_b_is_admin()) with check (engine_b_is_admin());

create table if not exists engine_b_allowlist (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table engine_b_allowlist enable row level security;

drop policy if exists "eb allowlist admin" on engine_b_allowlist;
create policy "eb allowlist admin" on engine_b_allowlist
  for all using (engine_b_is_admin()) with check (engine_b_is_admin());

-- ============================================================
-- 3. SEASON — one month-long season (Jan 6 – Feb 3, 2027)
-- ============================================================
create table if not exists engine_b_seasons (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'lobby'
    check (status in ('lobby','active','cancelled','completed','archived')),
  min_lobby_joins int not null default 4,
  max_entries_per_user_per_week int not null default 1,
  config_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
alter table engine_b_seasons enable row level security;

drop policy if exists "eb seasons read" on engine_b_seasons;
create policy "eb seasons read" on engine_b_seasons
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));
drop policy if exists "eb seasons admin write" on engine_b_seasons;
create policy "eb seasons admin write" on engine_b_seasons
  for all using (engine_b_is_admin()) with check (engine_b_is_admin());

-- ============================================================
-- 3b. SEASON LOBBY — one lobby for the whole season
-- ============================================================
create table if not exists engine_b_season_lobby (
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (season_id, user_id)
);
alter table engine_b_season_lobby enable row level security;

drop policy if exists "eb season lobby join" on engine_b_season_lobby;
create policy "eb season lobby join" on engine_b_season_lobby
  for insert with check (
    auth.uid() = user_id
    and engine_b_is_enabled() and engine_b_is_allowed(auth.uid())
    and exists (select 1 from engine_b_seasons s
                where s.id = season_id and s.status = 'lobby')
  );
drop policy if exists "eb season lobby read own" on engine_b_season_lobby;
create policy "eb season lobby read own" on engine_b_season_lobby
  for select using (auth.uid() = user_id);
drop policy if exists "eb season lobby leave" on engine_b_season_lobby;
create policy "eb season lobby leave" on engine_b_season_lobby
  for delete using (
    auth.uid() = user_id
    and exists (select 1 from engine_b_seasons s
                where s.id = season_id and s.status = 'lobby')
  );

create or replace view engine_b_season_lobby_counts as
select season_id, count(*)::int as join_count
from engine_b_season_lobby
group by season_id;
grant select on engine_b_season_lobby_counts to authenticated;

-- ============================================================
-- 4. WEEKS — 4 weekly cycles within the season
-- ============================================================
create table if not exists engine_b_weeks (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  week_number int not null check (week_number between 1 and 4),
  entries_open_at timestamptz not null,        -- Wednesday 18:00 HKT
  entries_close_at timestamptz not null,       -- Monday 12:00 HKT
  voting_closes_at timestamptz not null,       -- Wednesday 18:00 HKT
  status text not null default 'pending'
    check (status in ('pending','entries_open','voting','revealed')),
  unique (season_id, week_number),
  check (entries_open_at < entries_close_at
     and entries_close_at < voting_closes_at)
);
alter table engine_b_weeks enable row level security;

drop policy if exists "eb weeks read" on engine_b_weeks;
create policy "eb weeks read" on engine_b_weeks
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));
drop policy if exists "eb weeks admin write" on engine_b_weeks;
create policy "eb weeks admin write" on engine_b_weeks
  for all using (engine_b_is_admin()) with check (engine_b_is_admin());

-- ============================================================
-- 5. PARTICIPANTS — colour + identity opt-in (per season)
-- ============================================================
create table if not exists engine_b_participants (
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_colour text not null default '#6c757d'
    check (display_colour ~ '^#[0-9a-fA-F]{6}$'),
  display_name text,
  show_name boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (season_id, user_id)
);
alter table engine_b_participants enable row level security;

drop policy if exists "eb participants own read" on engine_b_participants;
create policy "eb participants own read" on engine_b_participants
  for select using (auth.uid() = user_id);
drop policy if exists "eb participants own write" on engine_b_participants;
create policy "eb participants own write" on engine_b_participants
  for insert with check (auth.uid() = user_id and engine_b_is_allowed(auth.uid()));
drop policy if exists "eb participants own update" on engine_b_participants;
create policy "eb participants own update" on engine_b_participants
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- 6. ENTRIES — one per user per week, any of 7 places
-- ============================================================
create table if not exists engine_b_entries (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  week_number int not null check (week_number between 1 and 4),
  place_id text not null references engine_b_places(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  memory_id uuid references public.hangout_logs(id) on delete set null,
  photo_path text not null check (photo_path <> ''),
  note text not null default '' check (character_length(note) <= 140),
  lat double precision not null,
  lng double precision not null,
  letter text,
  rarity text,
  rarity_reason text,
  score numeric(6,2),
  created_at timestamptz not null default now(),
  unique (season_id, week_number, user_id)
);
alter table engine_b_entries enable row level security;
create index if not exists engine_b_entries_week_idx on engine_b_entries(season_id, week_number);
create index if not exists engine_b_entries_user_idx on engine_b_entries(user_id);

drop policy if exists "eb entries read own" on engine_b_entries;
create policy "eb entries read own" on engine_b_entries
  for select using (auth.uid() = user_id);

drop policy if exists "eb entries update own" on engine_b_entries;
create policy "eb entries update own" on engine_b_entries
  for update using (
    auth.uid() = user_id
    and engine_b_is_enabled() and engine_b_is_allowed(auth.uid())
    and exists (select 1 from engine_b_weeks w
                where w.season_id = engine_b_entries.season_id
                  and w.week_number = engine_b_entries.week_number
                  and w.status in ('entries_open','voting')
                  and now() < w.voting_closes_at)
  ) with check (auth.uid() = user_id);

-- NOTE: no client INSERT policy. Entries created only by engine_b_submit_entry().

create or replace function engine_b_entries_before_update()
returns trigger language plpgsql as $$
declare
  v_week record;
begin
  select * into v_week from engine_b_weeks w
  where w.season_id = new.season_id and w.week_number = new.week_number;

  if new.season_id <> old.season_id or new.week_number <> old.week_number
     or new.place_id is distinct from old.place_id
     or new.lat <> old.lat or new.lng <> old.lng
     or new.letter is distinct from old.letter and old.letter is not null
     or new.memory_id is distinct from old.memory_id then
    raise exception 'IMMUTABLE_FIELD';
  end if;

  if new.status is distinct from old.status then
    raise exception 'STATUS_TRANSITION_NOT_ALLOWED';
  end if;

  if new.note is distinct from old.note or new.photo_path is distinct from old.photo_path then
    if v_week.status <> 'entries_open' or now() >= v_week.entries_close_at then
      raise exception 'ENTRY_WINDOW_CLOSED';
    end if;
    if position(new.user_id::text || '/' in coalesce(new.photo_path, '')) <> 1 then
      raise exception 'PHOTO_PATH_NOT_OWNED';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists engine_b_entries_guard on engine_b_entries;
create trigger engine_b_entries_guard
  before update on engine_b_entries
  for each row execute function engine_b_entries_before_update();

-- Anonymous entries view: no author, no coordinates, no memory links.
-- Entries appear only after they have an assigned letter (i.e. after
-- entry close / reveal), so voting stays anonymous until the reveal.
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

-- Entry counts per week (owner-run aggregate view, like lobby counts):
-- clients cannot COUNT engine_b_entries directly (own-row RLS only).
create or replace view engine_b_entry_counts as
select season_id, week_number, count(*)::int as entry_count
from engine_b_entries
group by season_id, week_number;
grant select on engine_b_entry_counts to authenticated;

-- ============================================================
-- 7. VOTES — anonymous 1-5 ratings, hidden until reveal
-- ============================================================
create table if not exists engine_b_votes (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  week_number int not null check (week_number between 1 and 4),
  entry_id uuid not null references engine_b_entries(id) on delete cascade,
  voter_id uuid not null references auth.users(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  created_at timestamptz not null default now(),
  unique (season_id, week_number, entry_id, voter_id)
);
alter table engine_b_votes enable row level security;
create index if not exists engine_b_votes_week_idx on engine_b_votes(season_id, week_number);

drop policy if exists "eb votes read after reveal" on engine_b_votes;
create policy "eb votes read after reveal" on engine_b_votes
  for select using (
    engine_b_is_enabled() and engine_b_is_allowed(auth.uid())
    and exists (select 1 from engine_b_weeks w
                where w.season_id = engine_b_votes.season_id
                  and w.week_number = engine_b_votes.week_number
                  and w.status = 'revealed')
  );
drop policy if exists "eb votes read own" on engine_b_votes;
create policy "eb votes read own" on engine_b_votes
  for select using (auth.uid() = voter_id);

-- ============================================================
-- 8. RARITY PROFILES — frozen per season, admin-set inputs
-- ============================================================
create table if not exists engine_b_rarity_profiles (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  place_id text not null references engine_b_places(id),
  category text not null check (category in
    ('food_drink','social','culture_exhibitions','architecture_design',
     'events_performances','local_discoveries','personal_experiences')),
  rarity text not null default 'common'
    check (rarity in ('common','uncommon','rare','exceptional')),
  version int not null default 1,
  last_changed_by uuid,
  last_changed_reason text,
  updated_at timestamptz not null default now(),
  unique (season_id, place_id, category)
);
alter table engine_b_rarity_profiles enable row level security;

drop policy if exists "eb rarity read" on engine_b_rarity_profiles;
create policy "eb rarity read" on engine_b_rarity_profiles
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));
drop policy if exists "eb rarity admin write" on engine_b_rarity_profiles;
create policy "eb rarity admin write" on engine_b_rarity_profiles
  for all using (engine_b_is_admin()) with check (engine_b_is_admin());

create or replace function engine_b_rarity_before_change()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.rarity is distinct from old.rarity then
    if coalesce(trim(new.last_changed_reason), '') = '' then
      raise exception 'REASON_REQUIRED_FOR_RARITY_CHANGE';
    end if;
    new.last_changed_by := auth.uid();
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists engine_b_rarity_guard on engine_b_rarity_profiles;
create trigger engine_b_rarity_guard
  before insert or update on engine_b_rarity_profiles
  for each row execute function engine_b_rarity_before_change();

-- ============================================================
-- 9. WEEKLY SCORES — computed at reveal
-- ============================================================
create table if not exists engine_b_weekly_scores (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  week_number int not null check (week_number between 1 and 4),
  entry_id uuid not null references engine_b_entries(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  place_id text not null references engine_b_places(id),
  base_points numeric(6,2) not null default 1,
  voting_points numeric(6,2),
  rating_count int not null default 0,
  insufficient_ratings boolean not null default false,
  rarity text not null,
  rarity_factor numeric(4,2) not null,
  difficulty_multiplier numeric(4,2) not null,
  rarity_points numeric(6,2) not null,
  total numeric(6,2) not null,
  config_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (season_id, week_number, entry_id)
);
alter table engine_b_weekly_scores enable row level security;
create index if not exists engine_b_weekly_scores_week_idx on engine_b_weekly_scores(season_id, week_number);
create index if not exists engine_b_weekly_scores_user_idx on engine_b_weekly_scores(user_id, season_id);

drop policy if exists "eb scores read" on engine_b_weekly_scores;
create policy "eb scores read" on engine_b_weekly_scores
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));

-- ============================================================
-- 10. SEASON STANDINGS — cumulative
-- ============================================================
create table if not exists engine_b_season_standings (
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  total_points numeric(8,2) not null default 0,
  entries_submitted int not null default 0,
  primary key (season_id, user_id)
);
alter table engine_b_season_standings enable row level security;
create index if not exists engine_b_standings_season_idx on engine_b_season_standings(season_id, total_points desc);

drop policy if exists "eb standings read" on engine_b_season_standings;
create policy "eb standings read" on engine_b_season_standings
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));

-- ============================================================
-- 11. PLACE REVEALS — per place per week, after Wednesday 18:00
-- ============================================================
create table if not exists engine_b_place_reveals (
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  week_number int not null check (week_number between 1 and 4),
  place_id text not null references engine_b_places(id),
  entry_count int not null default 0,
  vote_count int not null default 0,
  voter_count int not null default 0,
  weekly_winners jsonb not null default '[]'::jsonb,
  place_crown_user_id uuid references auth.users(id),
  place_crown_score numeric(6,2),
  published_at timestamptz not null default now(),
  primary key (season_id, week_number, place_id)
);
alter table engine_b_place_reveals enable row level security;

drop policy if exists "eb reveals read" on engine_b_place_reveals;
create policy "eb reveals read" on engine_b_place_reveals
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));

-- ============================================================
-- 12. SEASON CROWNS — place crowns + Keeper of Central
-- ============================================================
create table if not exists engine_b_season_crowns (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  place_id text references engine_b_places(id),
  crown_type text not null check (crown_type in ('place_crown','keeper_of_central')),
  user_id uuid not null references auth.users(id),
  score numeric(8,2) not null,
  week_number int,
  awarded_at timestamptz not null default now()
);
-- One live place crown per place; one Keeper of Central per season.
-- (place_id is NULL for the Keeper row, so these are partial uniques
-- rather than PK columns — a composite PK would reject the Keeper row.)
create unique index if not exists engine_b_season_crowns_place_uq
  on engine_b_season_crowns (season_id, place_id)
  where crown_type = 'place_crown';
create unique index if not exists engine_b_season_crowns_keeper_uq
  on engine_b_season_crowns (season_id)
  where crown_type = 'keeper_of_central';
alter table engine_b_season_crowns enable row level security;

drop policy if exists "eb crowns read" on engine_b_season_crowns;
create policy "eb crowns read" on engine_b_season_crowns
  for select using (engine_b_is_enabled() and engine_b_is_allowed(auth.uid()));

-- ============================================================
-- 13. PRIVATE POINT LEDGER — NO CLIENT ACCESS, EVER
-- ============================================================
create table if not exists engine_b_private_points (
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  total_points numeric(8,2) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (season_id, user_id)
);
alter table engine_b_private_points enable row level security;
-- (no policies on purpose)

-- ============================================================
-- 14. REPORTS — moderation on entries
-- ============================================================
create table if not exists engine_b_reports (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references engine_b_seasons(id) on delete cascade,
  entry_id uuid not null references engine_b_entries(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null default '',
  status text not null default 'open' check (status in ('open','reviewed','dismissed')),
  created_at timestamptz not null default now(),
  unique (season_id, entry_id, reporter_id)
);
alter table engine_b_reports enable row level security;

drop policy if exists "eb reports insert own" on engine_b_reports;
create policy "eb reports insert own" on engine_b_reports
  for insert with check (auth.uid() = reporter_id and engine_b_is_allowed(auth.uid()));
drop policy if exists "eb reports read own" on engine_b_reports;
create policy "eb reports read own" on engine_b_reports
  for select using (auth.uid() = reporter_id);
drop policy if exists "eb reports admin" on engine_b_reports;
create policy "eb reports admin" on engine_b_reports
  for all using (engine_b_is_admin()) with check (engine_b_is_admin());

-- ============================================================
-- 15. STORAGE — private Engine B photo bucket
-- ============================================================
insert into storage.buckets (id, name, public)
values ('engine-b-photos', 'engine-b-photos', false)
on conflict (id) do nothing;

drop policy if exists "eb photo read" on storage.objects;
create policy "eb photo read" on storage.objects
  for select using (
    bucket_id = 'engine-b-photos'
    and engine_b_is_enabled() and engine_b_is_allowed(auth.uid())
  );
drop policy if exists "eb photo upload" on storage.objects;
create policy "eb photo upload" on storage.objects
  for insert with check (
    bucket_id = 'engine-b-photos'
    and engine_b_is_allowed(auth.uid())
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists "eb photo delete" on storage.objects;
create policy "eb photo delete" on storage.objects
  for delete using (
    bucket_id = 'engine-b-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ============================================================
-- 16. SCORING + FINALISATION FUNCTIONS
-- ============================================================

-- Score one entry: S = 1 + V + (R × D × 2)
create or replace function engine_b_score_entry(p_entry_id uuid)
returns json language plpgsql stable security definer as $$
declare
  v_entry record;
  v_week record;
  v_season record;
  v_rating_count int;
  v_median numeric(6,2);
  v_voting numeric(6,2) := 0;
  v_rarity_factor numeric(4,2) := 0;
  v_difficulty numeric(4,2) := 1;
  v_rarity_pts numeric(6,2);
  v_total numeric(6,2);
  v_insufficient boolean := false;
begin
  select e.*, w.week_number into v_entry
  from engine_b_entries e
  join engine_b_weeks w on w.season_id = e.season_id and w.week_number = e.week_number
  where e.id = p_entry_id;
  if not found then raise exception 'ENTRY_NOT_FOUND'; end if;

  select * into v_season from engine_b_seasons where id = v_entry.season_id;

  -- V: median of valid ratings; 0 + insufficient if <3 ratings
  select count(*) into v_rating_count
  from engine_b_votes where entry_id = p_entry_id;

  if v_rating_count >= 3 then
    select percentile_cont(0.5) within group (order by rating)
    into v_median
    from engine_b_votes where entry_id = p_entry_id;
    v_voting := round(v_median, 2);
  else
    v_voting := 0;
    v_insufficient := true;
  end if;

  -- R: from entry's assigned rarity (from season-frozen profile)
  v_rarity_factor := case v_entry.rarity
    when 'uncommon' then 0.25
    when 'rare' then 0.5
    when 'exceptional' then 1.0
    else 0.0
  end;

  -- D: difficulty multiplier from places table
  select difficulty_multiplier into v_difficulty
  from engine_b_places where id = v_entry.place_id;

  v_rarity_pts := round(v_rarity_factor * v_difficulty * 2, 2);
  v_total := round(1 + v_voting + v_rarity_pts, 2);

  return json_build_object(
    'base', 1,
    'voting_points', v_voting,
    'rating_count', v_rating_count,
    'insufficient_ratings', v_insufficient,
    'rarity', v_entry.rarity,
    'rarity_factor', v_rarity_factor,
    'difficulty_multiplier', v_difficulty,
    'rarity_points', v_rarity_pts,
    'total', v_total,
    'config_snapshot', jsonb_build_object(
      'season_config', v_season.config_snapshot,
      'ratings', jsonb_build_object('count', v_rating_count, 'median', v_median)
    )
  );
end;
$$;
revoke execute on function engine_b_score_entry(uuid) from public, anon, authenticated;

-- Submit an entry (server-authoritative place validation)
create or replace function engine_b_submit_entry(
  p_season_id uuid,
  p_week_number int,
  p_lat double precision,
  p_lng double precision,
  p_photo_path text,
  p_note text default '',
  p_category text default 'food_drink',
  p_memory_id uuid default null
) returns uuid language plpgsql security definer as $$
declare
  v_week record;
  v_place text;
  v_rarity text;
  v_id uuid;
  v_exceptional_count int;
begin
  if not engine_b_is_enabled() or not engine_b_is_allowed(auth.uid()) then
    raise exception 'NOT_ALLOWED';
  end if;

  select * into v_week from engine_b_weeks w
  where w.season_id = p_season_id and w.week_number = p_week_number;
  if not found then raise exception 'WEEK_NOT_FOUND'; end if;
  if v_week.status <> 'entries_open' or now() >= v_week.entries_close_at then
    raise exception 'ENTRY_WINDOW_CLOSED';
  end if;

  -- Only season lobby members may enter
  if not exists (select 1 from engine_b_season_lobby
                 where season_id = p_season_id and user_id = auth.uid()) then
    raise exception 'NOT_IN_SEASON_LOBBY';
  end if;

  if p_photo_path is null or btrim(p_photo_path) = '' then
    raise exception 'PHOTO_REQUIRED';
  end if;
  if position(auth.uid()::text || '/' in p_photo_path) <> 1 then
    raise exception 'PHOTO_PATH_NOT_OWNED';
  end if;
  if character_length(coalesce(p_note, '')) > 140 then
    raise exception 'NOTE_TOO_LONG';
  end if;

  if p_memory_id is not null then
    if not exists (select 1 from public.hangout_logs
                   where id = p_memory_id and user_id = auth.uid()
                     and (not is_sealed or unlocks_at <= now())) then
      raise exception 'MEMORY_NOT_ELIGIBLE';
    end if;
  end if;

  -- Place is decided by server, not client
  v_place := engine_b_assign_place(p_lat, p_lng);

  -- Weekly limit check
  if exists (
    select 1 from engine_b_entries
    where season_id = p_season_id and week_number = p_week_number
      and user_id = auth.uid()
  ) then
    raise exception 'WEEKLY_ENTRY_LIMIT';
  end if;

  -- Rarity: system-assigned from season-frozen profile
  -- Cap: max 1 Exceptional per place per week
  select coalesce(rp.rarity, 'common') into v_rarity
  from engine_b_seasons s
  left join engine_b_rarity_profiles rp
    on rp.season_id = s.id and rp.place_id = v_place and rp.category = p_category
  where s.id = p_season_id;

  -- Enforce Exceptional cap
  if v_rarity = 'exceptional' then
    select count(*) into v_exceptional_count
    from engine_b_entries e
    where e.season_id = p_season_id
      and e.week_number = p_week_number
      and e.place_id = v_place
      and e.rarity = 'exceptional';
    if v_exceptional_count >= 1 then
      v_rarity := 'rare';  -- demote if cap reached
    end if;
  end if;

  insert into engine_b_entries
    (season_id, week_number, place_id, user_id, memory_id, photo_path,
     note, lat, lng, rarity)
  values
    (p_season_id, p_week_number, v_place, auth.uid(),
     nullif(p_memory_id, '00000000-0000-0000-0000-000000000000'::uuid),
     p_photo_path, coalesce(p_note, ''), p_lat, p_lng,
     coalesce(v_rarity, 'common'))
  returning id into v_id;

  return v_id;
end;
$$;

-- Cast a vote (anonymous, no self-votes, 1 per voter per entry per week)
create or replace function engine_b_cast_vote(
  p_season_id uuid, p_week_number int, p_entry_id uuid, p_rating int
) returns uuid language plpgsql security definer as $$
declare
  v_week record;
  v_entry record;
  v_id uuid;
begin
  if not engine_b_is_enabled() or not engine_b_is_allowed(auth.uid()) then
    raise exception 'NOT_ALLOWED';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'RATING_MUST_BE_1_TO_5';
  end if;

  select * into v_week from engine_b_weeks w
  where w.season_id = p_season_id and w.week_number = p_week_number;
  if not found then raise exception 'WEEK_NOT_FOUND'; end if;
  if v_week.status <> 'voting' or now() >= v_week.voting_closes_at then
    raise exception 'VOTING_WINDOW_CLOSED';
  end if;

  select * into v_entry from engine_b_entries e
  where e.id = p_entry_id and e.season_id = p_season_id and e.week_number = p_week_number;
  if not found then raise exception 'ENTRY_NOT_FOUND'; end if;
  if v_entry.user_id = auth.uid() then
    raise exception 'SELF_VOTE_NOT_ALLOWED';
  end if;

  insert into engine_b_votes (season_id, week_number, entry_id, voter_id, rating)
  values (p_season_id, p_week_number, p_entry_id, auth.uid(), p_rating)
  returning id into v_id;
  return v_id;
end;
$$;

-- Close entries for a week (Mon 12:00) -> move to voting
create or replace function engine_b_close_entries(p_season_id uuid, p_week_number int)
returns void language plpgsql security definer as $$
declare
  v_week record;
begin
  select * into v_week from engine_b_weeks w
  where w.season_id = p_season_id and w.week_number = p_week_number;
  if not found then return; end if;
  if v_week.status <> 'entries_open' then return; end if;
  if now() < v_week.entries_close_at then return; end if;

  -- Assign anonymous letters by submission order
  with ranked as (
    select id, row_number() over (order by created_at, id) as rn
    from engine_b_entries
    where season_id = p_season_id and week_number = p_week_number
  )
  update engine_b_entries e
  set letter = case when ranked.rn <= 26 then chr(64 + ranked.rn::int)
                    else 'X' || ranked.rn::text end
  from ranked
  where e.id = ranked.id and e.letter is null;

  update engine_b_weeks w
  set status = 'voting'
  where w.season_id = p_season_id
    and w.week_number = p_week_number
    and w.status = 'entries_open'
    and now() >= w.entries_close_at;
end;
$$;
revoke execute on function engine_b_close_entries(uuid, int) from public, anon, authenticated;

-- Finalise one week (Wed 18:00) -> compute scores, assign crowns, reveal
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

-- Finalise entire season: assign Keeper of Central crown, mark season completed
create or replace function engine_b_finalize_season(p_season_id uuid, p_force boolean default false)
returns json language plpgsql security definer as $$
declare
  v_season record;
  v_keeper_user uuid;
  v_keeper_score numeric(8,2);
begin
  select * into v_season from engine_b_seasons where id = p_season_id;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;

  if p_force and not engine_b_is_admin() then
    raise exception 'FORCE_REQUIRES_ADMIN';
  end if;

  if v_season.status = 'completed' then
    return json_build_object('ok', true, 'already_finalised', true, 'status', 'completed');
  end if;

  -- Keeper of Central: highest total across all entries in the season
  select user_id, total_points into v_keeper_user, v_keeper_score
  from engine_b_season_standings
  where season_id = p_season_id
  order by total_points desc, user_id asc
  limit 1;

  if v_keeper_user is not null then
    insert into engine_b_season_crowns
      (season_id, place_id, crown_type, user_id, score, awarded_at)
    values
      (p_season_id, null, 'keeper_of_central', v_keeper_user, v_keeper_score, now())
    on conflict (season_id) where crown_type = 'keeper_of_central' do nothing;
  end if;

  update engine_b_seasons set status = 'completed' where id = p_season_id;

  return json_build_object(
    'ok', true,
    'keeper_of_central_user_id', v_keeper_user,
    'keeper_of_central_score', v_keeper_score
  );
end;
$$;

-- Helper: upsert private points for all users in a season
create or replace function engine_b_private_points_upsert_multi(p_season_id uuid)
returns void language plpgsql security definer as $$
begin
  insert into engine_b_private_points (season_id, user_id, total_points)
  select p_season_id, user_id, sum(total)
  from engine_b_weekly_scores
  where season_id = p_season_id
  group by user_id
  on conflict (season_id, user_id) do update
    set total_points = engine_b_private_points.total_points + excluded.total_points,
        updated_at = now();
end;
$$;
revoke execute on function engine_b_private_points_upsert_multi(uuid) from public, anon, authenticated;

-- Cleanup: delete private points ledger at season end + 30 days
create or replace function engine_b_cleanup_season(p_season_id uuid)
returns void language plpgsql security definer as $$
declare
  v_season record;
begin
  select * into v_season from engine_b_seasons where id = p_season_id;
  if not found then return; end if;
  if now() < v_season.ends_at + interval '30 days' then return; end if;

  delete from engine_b_private_points where season_id = p_season_id;
end;
$$;
revoke execute on function engine_b_cleanup_season(uuid) from public, anon, authenticated;

-- Admin-only: set the 3 weekly featured spots in one transaction.
-- Resets every non-common profile for the season to common, then sets
-- the chosen exceptional/rare/uncommon rows. Server-side admin check.
create or replace function engine_b_set_featured_spots(
  p_season_id uuid,
  p_exceptional_place text, p_exceptional_cat text,
  p_rare_place text, p_rare_cat text,
  p_uncommon_place text, p_uncommon_cat text,
  p_reason text default 'Weekly featured rotation'
) returns json language plpgsql security definer as $$
declare
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Weekly featured rotation');
  v_pair text;
  v_pairs text[] := array[
    p_exceptional_place || '|' || p_exceptional_cat,
    p_rare_place || '|' || p_rare_cat,
    p_uncommon_place || '|' || p_uncommon_cat
  ];
  v_pair_row text;
begin
  if not engine_b_is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  -- No duplicate (place, category) pairs (exact string compare after trim)
  if (select count(distinct trim(p)) from unnest(v_pairs) as p) <> 3 then
    raise exception 'DUPLICATE_FEATURED_SPOT';
  end if;

  -- Every chosen pair must exist as a rarity profile row for this season
  foreach v_pair_row in array v_pairs loop
    if not exists (
      select 1 from engine_b_rarity_profiles rp
      where rp.season_id = p_season_id
        and (rp.place_id || '|' || rp.category) = trim(v_pair_row)
    ) then
      raise exception 'FEATURED_SPOT_NOT_FOUND: %', v_pair_row;
    end if;
  end loop;

  -- Reset current featured rows, then set the new three (trigger requires
  -- a non-empty reason on rarity change and stamps last_changed_by).
  update engine_b_rarity_profiles
  set rarity = 'common', last_changed_reason = v_reason
  where season_id = p_season_id and rarity <> 'common';

  update engine_b_rarity_profiles
  set rarity = 'exceptional', last_changed_reason = v_reason
  where season_id = p_season_id and place_id = trim(p_exceptional_place) and category = trim(p_exceptional_cat);

  update engine_b_rarity_profiles
  set rarity = 'rare', last_changed_reason = v_reason
  where season_id = p_season_id and place_id = trim(p_rare_place) and category = trim(p_rare_cat);

  update engine_b_rarity_profiles
  set rarity = 'uncommon', last_changed_reason = v_reason
  where season_id = p_season_id and place_id = trim(p_uncommon_place) and category = trim(p_uncommon_cat);

  return json_build_object(
    'ok', true,
    'exceptional', p_exceptional_place || '|' || p_exceptional_cat,
    'rare', p_rare_place || '|' || p_rare_cat,
    'uncommon', p_uncommon_place || '|' || p_uncommon_cat
  );
end;
$$;

-- The tick: advances season lobby -> active, weeks through lifecycle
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

-- Your private points
create or replace function engine_b_my_points(p_season_id uuid)
returns json language plpgsql stable security definer as $$
declare
  v_points numeric(8,2);
begin
  if not engine_b_is_enabled() or not engine_b_is_allowed(auth.uid()) then
    raise exception 'NOT_ALLOWED';
  end if;
  select total_points into v_points
  from engine_b_private_points
  where season_id = p_season_id and user_id = auth.uid();

  return json_build_object(
    'ok', true,
    'total_points', coalesce(v_points, 0)
  );
end;
$$;

-- ============================================================
-- 17. GRANTS (client-facing functions only)
-- ============================================================
grant execute on function engine_b_is_enabled() to authenticated;
grant execute on function engine_b_is_allowed(uuid) to authenticated;
grant execute on function engine_b_assign_place(double precision, double precision) to authenticated;
grant execute on function engine_b_submit_entry(uuid, int, double precision, double precision, text, text, text, uuid) to authenticated;
grant execute on function engine_b_cast_vote(uuid, int, uuid, int) to authenticated;
grant execute on function engine_b_tick() to authenticated;
grant execute on function engine_b_finalize_week(uuid, int, boolean) to authenticated;
grant execute on function engine_b_finalize_season(uuid, boolean) to authenticated;
grant execute on function engine_b_my_points(uuid) to authenticated;
grant execute on function engine_b_set_featured_spots(uuid, text, text, text, text, text, text, text) to authenticated;

-- ============================================================
-- 18. SEED DATA — Season 1: Jan 6 – Feb 3, 2027
-- ============================================================

-- 18a. Feature flag — starts OFF
insert into engine_b_config (key, value) values ('ENGINE_B_ENABLED', 'false')
on conflict (key) do nothing;

-- 18b. The seven places with difficulty multipliers D
insert into engine_b_places
  (id, name_en, name_zh, slug, place_type, description, boundary,
   difficulty, difficulty_multiplier, display_order, is_active)
values
('peel-street', 'Peel Street', '卑利街', 'peel-street', 'street',
 'A narrow Central street corridor — cafés, bars and street life.',
 '{"type":"Polygon","coordinates":[[[114.1520,22.2850],[114.1532,22.2852],[114.1540,22.2846],[114.1544,22.2838],[114.1538,22.2832],[114.1528,22.2830],[114.1520,22.2836],[114.1520,22.2846],[114.1520,22.2850]]]}',
 'moderate', 1.0, 1, true),
('tai-kwun', 'Tai Kwun', '大館', 'tai-kwun', 'compound',
 'Heritage compound — former Central Police Station, now arts and culture.',
 '{"type":"Polygon","coordinates":[[[114.1508,22.2820],[114.1538,22.2822],[114.1544,22.2810],[114.1548,22.2800],[114.1542,22.2792],[114.1530,22.2788],[114.1518,22.2792],[114.1510,22.2800],[114.1508,22.2810],[114.1508,22.2820]]]}',
 'easy', 0.8, 2, true),
('princes-building', 'Prince''s Building', '太子大廈', 'princes-building', 'building',
 'Office tower on Chater Road — a building footprint, not an arbitrary radius.',
 '{"type":"Polygon","coordinates":[[[114.1568,22.2816],[114.1582,22.2818],[114.1584,22.2806],[114.1578,22.2798],[114.1568,22.2796],[114.1562,22.2802],[114.1566,22.2812],[114.1568,22.2816]]]}',
 'difficult', 1.2, 3, true),
('aia-observation-wheel', 'AIA Observation Wheel', '香港摩天輪', 'aia-observation-wheel', 'attraction',
 'Wheel and its designated immediate public area at Central Harbourfront.',
 '{"type":"Polygon","coordinates":[[[114.1604,22.2850],[114.1642,22.2852],[114.1648,22.2838],[114.1646,22.2828],[114.1636,22.2820],[114.1624,22.2822],[114.1616,22.2832],[114.1608,22.2840],[114.1604,22.2850]]]}',
 'moderate', 1.0, 4, true),
('lan-kwai-fong', 'Lan Kwai Fong', '蘭桂坊', 'lan-kwai-fong', 'street',
 'Defined street-and-lane polygon — an area, not one building.',
 '{"type":"Polygon","coordinates":[[[114.1544,22.2812],[114.1564,22.2816],[114.1568,22.2804],[114.1562,22.2794],[114.1552,22.2790],[114.1542,22.2796],[114.1538,22.2804],[114.1540,22.2812],[114.1544,22.2812]]]}',
 'easy', 0.8, 5, true),
('honky-tonks', 'Honky Tonks Tavern', null, 'honky-tonks', 'pub',
 'Venue-sized place on Man Hing Lane, off Hollywood Road, Central.',
 '{"type":"Polygon","coordinates":[[[114.1474,22.2842],[114.1484,22.2844],[114.1488,22.2836],[114.1486,22.2828],[114.1480,22.2826],[114.1474,22.2830],[114.1472,22.2836],[114.1474,22.2842]]]}',
 'difficult', 1.2, 6, true),
('sheung-wan-market', 'Sheung Wan Cooked Food Market', '上環街市', 'sheung-wan-market', 'market',
 'Official name: Sheung Wan Market, 345 Queen''s Road Central — cooked-food centre.',
 '{"type":"Polygon","coordinates":[[[114.1414,22.2868],[114.1436,22.2870],[114.1438,22.2858],[114.1432,22.2848],[114.1424,22.2846],[114.1416,22.2856],[114.1414,22.2864],[114.1414,22.2868]]]}',
 'very_difficult', 1.4, 7, true)
on conflict (id) do nothing;

-- 18c. Season 1: Wed Jan 6 18:00 HKT – Wed Feb 3 18:00 HKT
insert into engine_b_seasons (id, name, starts_at, ends_at, status,
                              min_lobby_joins, max_entries_per_user_per_week,
                              config_snapshot)
values (
  gen_random_uuid(),
  'Season 1 — Central',
  timestamptz '2027-01-06 18:00:00+08',
  timestamptz '2027-02-03 18:00:00+08',
  'lobby',
  4,
  1,
  '{
     "rarity_profiles_version": 1,
     "difficulty_multipliers": {
       "peel-street": 1.0, "tai-kwun": 0.8, "princes-building": 1.2,
       "aia-observation-wheel": 1.0, "lan-kwai-fong": 0.8,
       "honky-tonks": 1.2, "sheung-wan-market": 1.4
     },
     "scoring": { "base": 1, "v_min_ratings": 3, "v_method": "median",
                  "rarity_multiplier_max": 2 },
     "schedule": {
       "entries_open": "Wed 18:00 HKT", "entries_close": "Mon 12:00 HKT",
       "voting_closes": "Wed 18:00 HKT", "reveal": "Wed 18:00 HKT"
     },
     "gates": { "min_lobby_joins": 4, "max_entries_per_user_per_week": 1 }
   }'::jsonb
)
on conflict (id) do nothing;

-- 18d. Four weekly cycles
with s as (
  select id from engine_b_seasons where name = 'Season 1 — Central' limit 1
)
insert into engine_b_weeks (season_id, week_number, entries_open_at, entries_close_at, voting_closes_at, status)
select s.id, w.wn,
  w.start_entries,
  w.close_entries,
  w.close_voting,
  'pending'
from s
cross join (values
  (1, timestamptz '2027-01-06 18:00:00+08', timestamptz '2027-01-11 12:00:00+08', timestamptz '2027-01-13 18:00:00+08'),
  (2, timestamptz '2027-01-13 18:00:00+08', timestamptz '2027-01-18 12:00:00+08', timestamptz '2027-01-20 18:00:00+08'),
  (3, timestamptz '2027-01-20 18:00:00+08', timestamptz '2027-01-25 12:00:00+08', timestamptz '2027-01-27 18:00:00+08'),
  (4, timestamptz '2027-01-27 18:00:00+08', timestamptz '2027-02-01 12:00:00+08', timestamptz '2027-02-03 18:00:00+08')
) as w(wn, start_entries, close_entries, close_voting)
on conflict (season_id, week_number) do nothing;

-- 18e. Provisional rarity profiles: ALL 'common' for Season 1
with s as (
  select id from engine_b_seasons where name = 'Season 1 — Central' limit 1
)
insert into engine_b_rarity_profiles (season_id, place_id, category, rarity, last_changed_reason)
select s.id, p.id, c.cat, 'common',
       'Season 1 provisional seed — conservative default, pending product-owner review'
from s
cross join engine_b_places p
cross join (values
  ('food_drink'),('social'),('culture_exhibitions'),('architecture_design'),
  ('events_performances'),('local_discoveries'),('personal_experiences')
) as c(cat)
on conflict (season_id, place_id, category) do nothing;

-- ============================================================
-- 19. DEMO SAFETY
-- ============================================================
-- Admin seed buttons call engine_b_tick() / engine_b_finalize_week(id, week, p_force => true)
-- and engine_b_finalize_season(id, p_force => true).
-- Nothing above writes to any existing Etie table.
