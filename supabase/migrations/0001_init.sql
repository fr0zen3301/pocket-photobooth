-- PoBoo (Pocket Photobooth) initial schema, RPCs, RLS, Realtime, and Storage

-- ===== TABLES =====
create table if not exists public.sessions (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z]{4}$'),
  host        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  prompt      text,
  scene_path  text,
  grade       text not null default 'none',
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  session_id  uuid not null references public.sessions(id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  slot        int  not null,
  name        text not null default '' check (char_length(name) <= 24),
  joined_at   timestamptz not null default now(),
  primary key (session_id, user_id),
  unique (session_id, slot)
);

create table if not exists public.rounds (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  started_by  uuid not null default auth.uid(),
  shoot_at    timestamptz not null default (now() + interval '6 seconds'),
  shots       int not null default 4,
  gap_ms      int not null default 4000,
  layout      text not null default 'group' check (layout in ('solo', 'pair', 'group')),
  created_at  timestamptz not null default now()
);

create table if not exists public.shots (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  round_id    uuid not null references public.rounds(id) on delete cascade,
  user_id     uuid not null default auth.uid(),
  n           int  not null check (n between 0 and 5),
  path        text not null,
  hidden      boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (round_id, user_id, n)
);
create index if not exists shots_session_idx on public.shots (session_id, created_at);

-- ===== FUNCTIONS (RPC) =====
-- 1) The shared clock, in milliseconds since 1970
create or replace function public.server_now()
returns double precision language sql volatile as $$
  select extract(epoch from clock_timestamp()) * 1000
$$;

-- 2) Join a session by code; returns your membership (idempotent: calling twice is fine)
create or replace function public.join_session(p_code text, p_name text default '')
returns public.members language plpgsql security definer set search_path = public as $$
declare s_id uuid; m public.members;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select id into s_id from sessions where code = upper(p_code);
  if s_id is null then raise exception 'session not found'; end if;
  perform pg_advisory_xact_lock(hashtext(s_id::text));
  select * into m from members where session_id = s_id and user_id = auth.uid();
  if found then
    if coalesce(trim(p_name), '') <> '' and m.name <> left(trim(p_name), 24) then
      update members set name = left(trim(p_name), 24)
      where session_id = s_id and user_id = auth.uid()
      returning * into m;
    end if;
    return m;
  end if;
  insert into members (session_id, user_id, slot, name)
  values (s_id, auth.uid(),
          coalesce((select max(slot) + 1 from members where session_id = s_id), 0),
          left(coalesce(trim(p_name), ''), 24))
  returning * into m;
  return m;
end $$;

-- 3) Start a round. The SERVER sets shoot_at; clients cannot choose the time.
create or replace function public.start_round(p_session uuid, p_layout text default 'group')
returns public.rounds language plpgsql security definer set search_path = public as $$
declare r public.rounds;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from members  where session_id = p_session and user_id = auth.uid())
     and not exists (select 1 from sessions where id = p_session and host = auth.uid()) then
    raise exception 'not in this session';
  end if;
  if exists (select 1 from rounds where session_id = p_session
             and shoot_at + interval '20 seconds' > now()) then
    raise exception 'round already running';
  end if;
  insert into rounds (session_id, layout)
  values (p_session, case when p_layout in ('solo', 'pair', 'group') then p_layout else 'group' end)
  returning * into r;
  return r;
end $$;

-- ===== ROW LEVEL SECURITY =====
alter table public.sessions enable row level security;
alter table public.members  enable row level security;
alter table public.rounds   enable row level security;
alter table public.shots    enable row level security;

drop policy if exists "anyone reads sessions" on public.sessions;
create policy "anyone reads sessions" on public.sessions for select to anon, authenticated using (true);

drop policy if exists "create own session" on public.sessions;
create policy "create own session"    on public.sessions for insert to authenticated with check (host = auth.uid());

drop policy if exists "anyone reads members" on public.members;
create policy "anyone reads members"  on public.members for select to anon, authenticated using (true);

drop policy if exists "anyone reads rounds" on public.rounds;
create policy "anyone reads rounds"   on public.rounds  for select to anon, authenticated using (true);

drop policy if exists "read visible shots" on public.shots;
create policy "read visible shots"    on public.shots   for select to anon, authenticated
  using (
    not hidden
    or user_id = auth.uid()
    or exists (select 1 from public.sessions s where s.id = shots.session_id and s.host = auth.uid())
  );

drop policy if exists "insert own shot" on public.shots;
create policy "insert own shot"       on public.shots   for insert to authenticated
  with check (user_id = auth.uid()
    and exists (select 1 from public.members m where m.session_id = shots.session_id and m.user_id = auth.uid()));

drop policy if exists "host hides shots" on public.shots;
create policy "host hides shots"      on public.shots   for update to authenticated
  using (exists (select 1 from public.sessions s where s.id = shots.session_id and s.host = auth.uid()));

-- ===== REALTIME: let Postgres Changes see these tables =====
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sessions'
  ) then
    alter publication supabase_realtime add table public.sessions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rounds'
  ) then
    alter publication supabase_realtime add table public.rounds;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shots'
  ) then
    alter publication supabase_realtime add table public.shots;
  end if;
end $$;

-- ===== STORAGE BUCKETS & POLICIES =====
insert into storage.buckets (id, name, public)
values ('shots', 'shots', true), ('scenes', 'scenes', true)
on conflict (id) do update set public = true;

drop policy if exists "upload own shots" on storage.objects;
create policy "upload own shots" on storage.objects for insert to authenticated
with check (bucket_id = 'shots' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "public read shots and scenes" on storage.objects;
create policy "public read shots and scenes" on storage.objects for select to anon, authenticated
using (bucket_id in ('shots', 'scenes'));

-- ===== TABLE & RPC GRANTS =====
grant usage on schema public to anon, authenticated, service_role;
grant select on public.sessions, public.members, public.rounds, public.shots to anon, authenticated;
grant insert on public.sessions to authenticated;
grant insert, update (hidden) on public.shots to authenticated;
grant all on public.sessions, public.members, public.rounds, public.shots to service_role;
grant execute on function public.server_now(), public.join_session(text, text), public.start_round(uuid, text) to anon, authenticated, service_role;
