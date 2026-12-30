-- Virkes3D: konton och sparade ritningar.
-- Klistra in hela filen i Supabase → SQL Editor och tryck på Run.
-- Skriptet kan köras flera gånger utan att något raderas.

create table if not exists public.drawings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) <= 80),
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 1000000),
  version integer not null default 1, -- ökar vid varje sparning; skyddar mot att två enheter skriver över varandra
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists drawings_user_updated on public.drawings (user_id, updated_at desc);

-- Varje konto når bara sina egna ritningar.
alter table public.drawings enable row level security;
revoke all on public.drawings from anon, authenticated;
grant select, delete on public.drawings to authenticated;
grant insert (name, data), update (name, data) on public.drawings to authenticated;

drop policy if exists "Läsa egna ritningar" on public.drawings;
create policy "Läsa egna ritningar" on public.drawings
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Skapa egna ritningar" on public.drawings;
create policy "Skapa egna ritningar" on public.drawings
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Ändra egna ritningar" on public.drawings;
create policy "Ändra egna ritningar" on public.drawings
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Ta bort egna ritningar" on public.drawings;
create policy "Ta bort egna ritningar" on public.drawings
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Versionsnummer, tidsstämpel och högst 200 ritningar per konto.
create or replace function public.drawings_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    new.updated_at := now();
  elsif (select count(*) from public.drawings d where d.user_id = new.user_id) >= 200 then
    raise exception 'Kontot har redan 200 ritningar. Ta bort någon först.';
  end if;
  return new;
end $$;
revoke all on function public.drawings_before_write() from public, anon, authenticated;
drop trigger if exists drawings_before_write on public.drawings;
create trigger drawings_before_write before insert or update on public.drawings
  for each row execute function public.drawings_before_write();

-- Användaren kan ta bort sitt eget konto. Ritningarna följer med (on delete cascade).
create or replace function public.delete_own_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Du är inte inloggad.';
  end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
