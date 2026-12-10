-- Reverses supabase-migrate-living-film-roll-2.sql.

-- Realtime: put hangout_logs back in the publication.
do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname='supabase_realtime' and schemaname='public' and tablename='hangout_logs') then
    alter publication supabase_realtime add table public.hangout_logs;
  end if;
end $$;

-- Restore the original entry-memories view (no sealed filter).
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
join public.hangout_logs hl on hl.id = ce.memory_id;

drop table if exists public.memory_future_notes;

-- Restore the original policies.
drop policy if exists "hangout logs read participants" on public.hangout_logs;
create policy "hangout logs read participants" on public.hangout_logs
  for select using (auth.uid() = user_id or auth.uid() = tagged_user_id);

drop policy if exists "hangout logs update own or tagged" on public.hangout_logs;
create policy "hangout logs update own or tagged" on public.hangout_logs
  for update using (auth.uid() = user_id or auth.uid() = tagged_user_id);

drop index if exists public.hangout_logs_sealed_idx;
alter table public.hangout_logs drop constraint if exists hangout_logs_sealed_check;
alter table public.hangout_logs drop column if exists unlocks_at;
alter table public.hangout_logs drop column if exists is_sealed;
