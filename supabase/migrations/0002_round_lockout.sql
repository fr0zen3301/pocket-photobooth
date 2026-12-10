-- Allow the next round as soon as the previous round's last shutter has fired,
-- instead of a fixed 20 seconds after shoot_at (which left Shoot locked for ~7s).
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
             and shoot_at + make_interval(secs => ((shots - 1) * gap_ms + 500) / 1000.0) > now()) then
    raise exception 'round already running';
  end if;
  insert into rounds (session_id, layout)
  values (p_session, case when p_layout in ('solo', 'pair', 'group') then p_layout else 'group' end)
  returning * into r;
  return r;
end $$;

grant execute on function public.start_round(uuid, text) to anon, authenticated, service_role;
