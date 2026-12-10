-- Living Film Roll - Stage 2: sealed film (24h darkroom).
-- Review and apply to a DEV project first. Never run on the live database
-- without reviewing. Until applied, the app still logs memories (the new
-- fields are retried without) but sealing will not persist.

-- 1. SEALED COLUMNS
alter table public.hangout_logs add column if not exists is_sealed boolean not null default false;
alter table public.hangout_logs add column if not exists unlocks_at timestamptz;
alter table public.hangout_logs drop constraint if exists hangout_logs_sealed_check;
alter table public.hangout_logs add constraint hangout_logs_sealed_check
  check (not is_sealed or unlocks_at is not null);
create index if not exists hangout_logs_sealed_idx on public.hangout_logs(is_sealed, unlocks_at);

-- 2. RLS: a sealed row is owner-only until it develops.
--    Owner keeps access (canister, delete, change visibility).
--    Tagged people only get it after unlocks_at.
drop policy if exists "hangout logs read all" on public.hangout_logs; -- legacy name, defensive
drop policy if exists "hangout logs read participants" on public.hangout_logs;
create policy "hangout logs read participants" on public.hangout_logs
  for select using (
    (auth.uid() = user_id or auth.uid() = tagged_user_id)
    and (not is_sealed or unlocks_at <= now() or auth.uid() = user_id)
  );

drop policy if exists "hangout logs update own or tagged" on public.hangout_logs;
create policy "hangout logs update own or tagged" on public.hangout_logs
  for update using (
    auth.uid() = user_id
    or (auth.uid() = tagged_user_id and (not is_sealed or unlocks_at <= now()))
  );

-- 3. NOTE TO FUTURE YOU: never shared, unreadable until unlock.
create table if not exists public.memory_future_notes (
  memory_id uuid primary key references public.hangout_logs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  note text not null,
  created_at timestamptz not null default now()
);
alter table public.memory_future_notes enable row level security;
drop policy if exists "future notes read after unlock" on public.memory_future_notes;
create policy "future notes read after unlock" on public.memory_future_notes
  for select using (
    auth.uid() = user_id
    and exists (select 1 from public.hangout_logs hl
                where hl.id = memory_id and hl.unlocks_at <= now())
  );
drop policy if exists "future notes insert own" on public.memory_future_notes;
create policy "future notes insert own" on public.memory_future_notes
  for insert with check (auth.uid() = user_id);
drop policy if exists "future notes update own" on public.memory_future_notes;
create policy "future notes update own" on public.memory_future_notes
  for update using (auth.uid() = user_id);
drop policy if exists "future notes delete own" on public.memory_future_notes;
create policy "future notes delete own" on public.memory_future_notes
  for delete using (auth.uid() = user_id);

-- 4. Challenge entries must not expose sealed rows.
--    Same definer behaviour as today; only the sealed rows are filtered out.
create or replace view public.demo_challenge_challenge_entry_memories as
select
  ce.id as entry_id,
  ce.challenge_id,
  ce.player_id,
  ce.note,
  ce.created_at as entry_created_at,
  hl.id as memory_id,
  hl.photo_url,
  hl.lat,
  hl.lng,
  hl.title as caption,
  hl.location,
  hl.taken_at
from public.demo_challenge_challenge_entries ce
join public.hangout_logs hl on hl.id = ce.memory_id
where not (hl.is_sealed and (hl.unlocks_at is null or hl.unlocks_at > now()));

-- 5. Realtime: no client subscribes to hangout_logs (audited). Remove it so
--    sealed rows are never broadcast. The down migration re-adds it.
do $$ begin
  if exists (select 1 from pg_publication_tables
             where pubname='supabase_realtime' and schemaname='public' and tablename='hangout_logs') then
    alter publication supabase_realtime drop table public.hangout_logs;
  end if;
end $$;
