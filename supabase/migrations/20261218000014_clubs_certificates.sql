-- Clubs & sports (sign-ups, teams, fixtures, results) and leaving certificates / transcripts with a verify code.
-- Run after 20261218000013_push_chat_staff.sql. Safe to run twice.

-- A family login's child, or an error.
create or replace function public._family_adm(p_adm text)
returns text language plpgsql stable security definer set search_path = public
as $$
declare v text := coalesce(nullif(btrim(p_adm), ''), public._caller_adm_no());
begin
  if v is null or (v = public._caller_adm_no() or v in (select public._my_children_set())) is not true then raise exception 'Student not found' using errcode = '42501'; end if;
  return v;
end $$;

-- ═════════════════════════════════════ PART A: CLUBS AND SPORTS ═════════════════════════════════════
create table if not exists public.clubs (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  kind        text not null default 'club' check (kind in ('club', 'sport')),
  patron_tsc  text,
  meets       text,
  venue       text,
  about       text,
  capacity    int check (capacity is null or capacity > 0),
  classes     text[] not null default '{}',        -- empty = every class
  sign_up     boolean not null default true,       -- families can ask to join
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);
create table if not exists public.club_members (
  club_id    uuid not null references public.clubs(id) on delete cascade,
  adm_no     text not null,
  status     text not null default 'pending' check (status in ('pending', 'member', 'declined', 'left')),
  post       text,                                  -- captain, chairperson …
  joined_on  date,
  left_on    date,
  asked_at   timestamptz not null default now(),
  primary key (club_id, adm_no)
);
create index if not exists club_members_adm_idx on public.club_members (adm_no);
create table if not exists public.club_teams (
  id         uuid primary key default gen_random_uuid(),
  club_id    uuid not null references public.clubs(id) on delete cascade,
  name       text not null,
  created_at timestamptz not null default now(),
  unique (club_id, name)
);
create table if not exists public.club_team_players (
  team_id   uuid not null references public.club_teams(id) on delete cascade,
  adm_no    text not null,
  jersey    text,
  position  text,
  primary key (team_id, adm_no)
);
create table if not exists public.club_fixtures (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  club_id     uuid not null references public.clubs(id) on delete cascade,
  team_id     uuid references public.club_teams(id) on delete set null,
  title       text not null,                       -- opponent or event name
  kind        text not null default 'match' check (kind in ('match', 'event')),
  place       text not null default 'home' check (place in ('home', 'away', 'neutral')),
  venue       text,
  competition text,
  starts_at   timestamptz not null,
  status      text not null default 'scheduled' check (status in ('scheduled', 'played', 'postponed', 'cancelled')),
  our_score   numeric,
  their_score numeric,
  outcome     text,                                -- events: "2nd in the county"
  report      text,
  created_by_name text,
  updated_at  timestamptz not null default now()
);
create index if not exists club_fixtures_school_idx on public.club_fixtures (school_id, starts_at);
do $$ declare t text; begin
  foreach t in array array['clubs', 'club_members', 'club_teams', 'club_team_players', 'club_fixtures'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

create or replace function public.can_manage_clubs()
returns boolean language sql stable security definer set search_path = public
as $$ select public.can_message() $$;

-- The club, if the caller runs it (office or patron).
create or replace function public._club_guard(p_club uuid)
returns public.clubs language plpgsql stable security definer set search_path = public
as $$
declare c public.clubs;
begin
  select * into c from public.clubs where id = p_club and school_id = public._staff_school();
  if c.id is null or (public.can_manage_clubs() or c.patron_tsc = public._caller_tsc()) is not true then
    raise exception 'Only the office or the patron can change this club' using errcode = '42501';
  end if;
  return c;
end $$;

create or replace function public._fixture_json(f public.club_fixtures)
returns jsonb language sql stable security definer set search_path = public
as $$
  select to_jsonb(f) - 'school_id' || jsonb_build_object('club', (select name from public.clubs where id = f.club_id), 'team', (select name from public.club_teams where id = f.team_id),
    'result', case when f.status = 'played' and f.our_score is not null and f.their_score is not null
                   then case when f.our_score > f.their_score then 'won' when f.our_score < f.their_score then 'lost' else 'drew' end end);
$$;

create or replace function public.clubs_home()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_mgr boolean := public.can_manage_clubs(); v_tsc text := public._caller_tsc();
begin
  if v_school is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('can_manage', v_mgr,
    'teachers', case when v_mgr then (select jsonb_agg(jsonb_build_object('tsc', t.tsc_number::text, 'name', t.name) order by t.name) from public.teachers t where t.school_id = v_school and t.tsc_number is not null) end,
    'classes', coalesce((select jsonb_agg(distinct s.class) from public.students s where s.school_id = v_school and s.class is not null), '[]'::jsonb),
    'clubs', coalesce((select jsonb_agg(to_jsonb(c) - 'school_id' || jsonb_build_object(
                 'patron', (select name from public.teachers t where t.tsc_number::text = c.patron_tsc and t.school_id = v_school limit 1),
                 'mine', v_mgr or coalesce(c.patron_tsc = v_tsc, false),
                 'members', (select count(*) from public.club_members m where m.club_id = c.id and m.status = 'member'),
                 'pending', (select count(*) from public.club_members m where m.club_id = c.id and m.status = 'pending')) order by c.active desc, c.name)
                 from public.clubs c where c.school_id = v_school), '[]'::jsonb),
    'fixtures', coalesce((select jsonb_agg(public._fixture_json(f) order by f.starts_at)
                 from public.club_fixtures f where f.school_id = v_school and f.starts_at between now() - interval '60 days' and now() + interval '120 days'), '[]'::jsonb));
end $$;

create or replace function public.club_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_mgr boolean := public.can_manage_clubs(); v_name text := left(btrim(coalesce(p ->> 'name', '')), 80); v_pat text := nullif(p ->> 'patron_tsc', '');
begin
  if length(v_name) < 2 then raise exception 'Give the club a name'; end if;
  if v_id is null then
    if v_school is null or not v_mgr then raise exception 'Only the office can add a club' using errcode = '42501'; end if;
  else perform public._club_guard(v_id); end if;
  if v_pat is not null and not exists (select 1 from public.teachers where tsc_number::text = v_pat and school_id = v_school) then raise exception 'Patron not found'; end if;
  if exists (select 1 from public.clubs where school_id = v_school and lower(name) = lower(v_name) and id is distinct from v_id) then raise exception 'There is already a club called %', v_name; end if;
  if v_id is null then insert into public.clubs (school_id, name) values (v_school, v_name) returning id into v_id; end if;
  update public.clubs set name = v_name, kind = coalesce(nullif(p ->> 'kind', ''), kind), meets = nullif(left(btrim(coalesce(p ->> 'meets', '')), 120), ''),
         venue = nullif(left(btrim(coalesce(p ->> 'venue', '')), 120), ''), about = nullif(left(btrim(coalesce(p ->> 'about', '')), 1000), ''),
         capacity = nullif(p ->> 'capacity', '')::int, sign_up = coalesce((p ->> 'sign_up')::boolean, sign_up), active = coalesce((p ->> 'active')::boolean, active),
         classes = case when jsonb_typeof(p -> 'classes') = 'array' then (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p -> 'classes') x) else classes end,
         patron_tsc = case when v_mgr and p ? 'patron_tsc' then v_pat else patron_tsc end
   where id = v_id;
  return v_id;
end $$;

create or replace function public.club_detail(p_club uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare c public.clubs; v_mine boolean;
begin
  select * into c from public.clubs where id = p_club and school_id = public._staff_school();
  if c.id is null then raise exception 'Club not found'; end if;
  v_mine := public.can_manage_clubs() or coalesce(c.patron_tsc = public._caller_tsc(), false);
  return to_jsonb(c) - 'school_id' || jsonb_build_object('mine', v_mine,
    'patron', (select name from public.teachers t where t.tsc_number::text = c.patron_tsc and t.school_id = c.school_id limit 1),
    'members', coalesce((select jsonb_agg(jsonb_build_object('adm_no', m.adm_no, 'name', s.name, 'class', s.class, 'status', m.status, 'post', m.post, 'joined_on', m.joined_on) order by (m.status = 'pending') desc, s.name)
                 from public.club_members m join public.students s on s.adm_no::text = m.adm_no and s.school_id = c.school_id where m.club_id = c.id and m.status in ('pending', 'member')), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'players', coalesce((
                 select jsonb_agg(jsonb_build_object('adm_no', p.adm_no, 'name', s.name, 'class', s.class, 'jersey', p.jersey, 'position', p.position) order by s.name)
                   from public.club_team_players p join public.students s on s.adm_no::text = p.adm_no where p.team_id = t.id), '[]'::jsonb)) order by t.name)
                 from public.club_teams t where t.club_id = c.id), '[]'::jsonb),
    'fixtures', coalesce((select jsonb_agg(public._fixture_json(f) order by f.starts_at desc) from public.club_fixtures f where f.club_id = c.id), '[]'::jsonb));
end $$;

-- Add learners, approve / decline requests, set a post, or remove. p_status: member | declined | left
create or replace function public.club_set_members(p_club uuid, p_adms text[], p_status text, p_post text default null)
returns int language plpgsql security definer set search_path = public
as $$
declare c public.clubs := public._club_guard(p_club); v_adm text; v_was text; n int := 0;
begin
  if p_status not in ('member', 'declined', 'left') then raise exception 'Unknown status'; end if;
  foreach v_adm in array coalesce(p_adms, '{}') loop
    if not exists (select 1 from public.students where adm_no::text = v_adm and school_id = c.school_id) then raise exception 'No student % at this school', v_adm; end if;
    select status into v_was from public.club_members where club_id = c.id and adm_no = v_adm;
    if p_status = 'member' and v_was is distinct from 'member' and c.capacity is not null
       and (select count(*) from public.club_members where club_id = c.id and status = 'member') >= c.capacity then raise exception '% is full (% members)', c.name, c.capacity; end if;
    insert into public.club_members (club_id, adm_no, status, post, joined_on) values (c.id, v_adm, p_status, nullif(btrim(p_post), ''), case when p_status = 'member' then public._today() end)
    on conflict (club_id, adm_no) do update set status = excluded.status, post = case when p_status = 'member' then case when p_post is null then club_members.post else nullif(btrim(p_post), '') end end,
      joined_on = case when p_status = 'member' then case when club_members.status = 'member' then club_members.joined_on else public._today() end else club_members.joined_on end,
      left_on = case when p_status = 'left' then public._today() end;
    if p_status <> 'member' then delete from public.club_team_players where adm_no = v_adm and team_id in (select id from public.club_teams where club_id = c.id); end if;
    if v_was = 'pending' and p_status in ('member', 'declined') then
      perform public._notify(c.school_id, 'student', v_adm, c.name, case when p_status = 'member' then 'You have joined ' || c.name || coalesce('. Meets: ' || c.meets, '') || '.' else 'Your request to join ' || c.name || ' was not accepted this time.' end, public._caller_name());
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.club_save_team(p_club uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare c public.clubs := public._club_guard(p_club); v_id uuid := nullif(p ->> 'id', '')::uuid; x jsonb;
begin
  if coalesce(btrim(p ->> 'name'), '') = '' then raise exception 'Give the team a name'; end if;
  if v_id is null then insert into public.club_teams (club_id, name) values (c.id, btrim(p ->> 'name')) returning id into v_id;
  else update public.club_teams set name = btrim(p ->> 'name') where id = v_id and club_id = c.id; if not found then raise exception 'Team not found'; end if; end if;
  delete from public.club_team_players where team_id = v_id;
  for x in select * from jsonb_array_elements(coalesce(p -> 'players', '[]'::jsonb)) loop
    if not exists (select 1 from public.club_members where club_id = c.id and adm_no = x ->> 'adm_no' and status = 'member') then raise exception '% is not a member of %', x ->> 'adm_no', c.name; end if;
    insert into public.club_team_players (team_id, adm_no, jersey, position) values (v_id, x ->> 'adm_no', nullif(left(btrim(coalesce(x ->> 'jersey', '')), 6), ''), nullif(left(btrim(coalesce(x ->> 'position', '')), 40), '')) on conflict do nothing;
  end loop;
  return v_id;
exception when unique_violation then raise exception 'There is already a team with that name';
end $$;

create or replace function public.club_delete_team(p_team uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform public._club_guard((select club_id from public.club_teams where id = p_team));
  delete from public.club_teams where id = p_team;
end $$;

-- Tell the players (or the whole club when no team is chosen).
create or replace function public._tell_players(f public.club_fixtures, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public
as $$
declare r record;
begin
  for r in select m.adm_no from public.club_members m join public.students s on s.adm_no::text = m.adm_no and s.school_id = f.school_id
            where m.club_id = f.club_id and m.status = 'member'
              and (f.team_id is null or exists (select 1 from public.club_team_players p where p.team_id = f.team_id and p.adm_no = m.adm_no)) loop
    perform public._notify(f.school_id, 'student', r.adm_no, p_title, p_body, (select name from public.clubs where id = f.club_id));
  end loop;
end $$;

create or replace function public._fixture_line(f public.club_fixtures)
returns text language sql stable security definer set search_path = public
as $$
  select case when f.kind = 'match' then 'vs ' else '' end || f.title || ', ' || to_char(f.starts_at at time zone public._school_tz(f.school_id), 'Dy DD Mon HH24:MI')
      || coalesce(' at ' || f.venue, case f.place when 'home' then ' (home)' when 'away' then ' (away)' else '' end);
$$;

create or replace function public.fixture_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare c public.clubs := public._club_guard(nullif(p ->> 'club_id', '')::uuid); f public.club_fixtures; o public.club_fixtures; v_id uuid := nullif(p ->> 'id', '')::uuid; v_team uuid := nullif(p ->> 'team_id', '')::uuid; v_at timestamptz := nullif(p ->> 'starts_at', '')::timestamptz;
begin
  if coalesce(btrim(p ->> 'title'), '') = '' then raise exception 'Enter the opponent or the event'; end if;
  if v_at is null then raise exception 'Enter the date and time'; end if;
  if v_team is not null and not exists (select 1 from public.club_teams where id = v_team and club_id = c.id) then raise exception 'Team not found'; end if;
  if v_id is not null then
    select * into o from public.club_fixtures where id = v_id and club_id = c.id for update;
    if o.id is null then raise exception 'Fixture not found'; end if;
    if o.status = 'played' then raise exception 'This fixture has been played. Change the result instead.'; end if;
  else
    insert into public.club_fixtures (school_id, club_id, title, starts_at, created_by_name) values (c.school_id, c.id, btrim(p ->> 'title'), v_at, public._caller_name()) returning id into v_id;
  end if;
  update public.club_fixtures set title = left(btrim(p ->> 'title'), 120), starts_at = v_at, team_id = v_team, kind = coalesce(nullif(p ->> 'kind', ''), kind), place = coalesce(nullif(p ->> 'place', ''), place),
         venue = nullif(left(btrim(coalesce(p ->> 'venue', '')), 120), ''), competition = nullif(left(btrim(coalesce(p ->> 'competition', '')), 120), ''),
         status = case when p ->> 'status' in ('scheduled', 'postponed', 'cancelled') then p ->> 'status' else status end, updated_at = now()
   where id = v_id returning * into f;
  if f.status = 'scheduled' and f.starts_at > now() and (o.id is null or o.starts_at <> f.starts_at or o.venue is distinct from f.venue or o.team_id is distinct from f.team_id or o.status <> 'scheduled') then
    perform public._tell_players(f, c.name || case when o.id is null then ' fixture' else ' fixture changed' end, public._fixture_line(f) || '.');
  elsif f.status in ('postponed', 'cancelled') and o.status = 'scheduled' then
    perform public._tell_players(f, c.name || ' fixture ' || f.status, public._fixture_line(f) || ' is ' || f.status || '.');
  end if;
  return v_id;
end $$;

create or replace function public.fixture_result(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare f public.club_fixtures; c public.clubs; v_text text;
begin
  select * into f from public.club_fixtures where id = p_id for update;
  c := public._club_guard(f.club_id);
  if f.starts_at > now() then raise exception 'This fixture has not started yet'; end if;
  if f.kind = 'match' and (nullif(p ->> 'our_score', '') is null or nullif(p ->> 'their_score', '') is null) then raise exception 'Enter both scores'; end if;
  if f.kind = 'event' and coalesce(btrim(p ->> 'outcome'), '') = '' then raise exception 'Enter the outcome, e.g. 2nd in the county'; end if;
  update public.club_fixtures set status = 'played', our_score = case when kind = 'match' then (p ->> 'our_score')::numeric end, their_score = case when kind = 'match' then (p ->> 'their_score')::numeric end,
         outcome = nullif(left(btrim(coalesce(p ->> 'outcome', '')), 160), ''), report = nullif(left(btrim(coalesce(p ->> 'report', '')), 1500), ''), updated_at = now()
   where id = f.id returning * into f;
  v_text := case when f.kind = 'match' then case when f.our_score > f.their_score then 'Won ' when f.our_score < f.their_score then 'Lost ' else 'Drew ' end
                 || trim_scale(f.our_score) || '–' || trim_scale(f.their_score) || ' against ' || f.title else f.title || ': ' || f.outcome end || coalesce(' (' || f.competition || ')', '') || '.';
  if coalesce((p ->> 'tell_school')::boolean, false) then
    perform public._notify(f.school_id, 'all', null, c.name || ' result', v_text, public._caller_name());
  else perform public._tell_players(f, c.name || ' result', v_text); end if;
end $$;

create or replace function public.fixture_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform public._club_guard((select club_id from public.club_fixtures where id = p_id));
  delete from public.club_fixtures where id = p_id;
end $$;

-- Families: what the child is in, what they can join, coming fixtures and results.
create or replace function public.my_clubs(p_adm text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_adm text := public._family_adm(p_adm); s public.students;
begin
  select * into s from public.students where adm_no::text = v_adm;
  return jsonb_build_object('adm_no', v_adm, 'name', s.name,
    'clubs', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'meets', c.meets, 'venue', c.venue, 'about', c.about, 'sign_up', c.sign_up,
                 'patron', (select name from public.teachers t where t.tsc_number::text = c.patron_tsc and t.school_id = c.school_id limit 1),
                 'status', m.status, 'post', m.post,
                 'full', c.capacity is not null and (select count(*) from public.club_members x where x.club_id = c.id and x.status = 'member') >= c.capacity,
                 'teams', (select string_agg(t.name, ', ') from public.club_teams t join public.club_team_players p on p.team_id = t.id and p.adm_no = v_adm where t.club_id = c.id)) order by (m.status = 'member') desc nulls last, c.name)
                 from public.clubs c left join public.club_members m on m.club_id = c.id and m.adm_no = v_adm
                where c.school_id = s.school_id and c.active
                  and (m.status in ('member', 'pending') or cardinality(c.classes) = 0 or upper(btrim(s.class)) in (select upper(btrim(x)) from unnest(c.classes) x))), '[]'::jsonb),
    'fixtures', coalesce((select jsonb_agg(public._fixture_json(f) || jsonb_build_object('mine', exists (select 1 from public.club_members m where m.club_id = f.club_id and m.adm_no = v_adm and m.status = 'member')) order by f.starts_at)
                 from public.club_fixtures f where f.school_id = s.school_id and f.starts_at between now() - interval '45 days' and now() + interval '90 days'), '[]'::jsonb));
end $$;

create or replace function public.club_join(p_club uuid, p_adm text default null)
returns text language plpgsql security definer set search_path = public
as $$
declare v_adm text := public._family_adm(p_adm); c public.clubs; s public.students; v_was text;
begin
  select * into s from public.students where adm_no::text = v_adm;
  select * into c from public.clubs where id = p_club and school_id = s.school_id and active for update;
  if c.id is null then raise exception 'Club not found'; end if;
  if not c.sign_up then raise exception 'Ask the patron to add you to %', c.name; end if;
  if cardinality(c.classes) > 0 and upper(btrim(s.class)) not in (select upper(btrim(x)) from unnest(c.classes) x) then raise exception '% is not open to %', c.name, s.class; end if;
  select status into v_was from public.club_members where club_id = c.id and adm_no = v_adm;
  if v_was in ('member', 'pending') then return v_was; end if;
  if c.capacity is not null and (select count(*) from public.club_members where club_id = c.id and status = 'member') >= c.capacity then raise exception '% is full', c.name; end if;
  insert into public.club_members (club_id, adm_no) values (c.id, v_adm) on conflict (club_id, adm_no) do update set status = 'pending', asked_at = now(), left_on = null;
  if c.patron_tsc is not null then perform public._notify(c.school_id, 'teacher', c.patron_tsc, c.name || ': request to join', s.name || ' (' || coalesce(s.class, '') || ') asked to join.', 'School360'); end if;
  return 'pending';
end $$;

create or replace function public.club_leave(p_club uuid, p_adm text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare v_adm text := public._family_adm(p_adm);
begin
  update public.club_members set status = 'left', left_on = public._today(), post = null where club_id = p_club and adm_no = v_adm and status in ('member', 'pending');
  delete from public.club_team_players where adm_no = v_adm and team_id in (select id from public.club_teams where club_id = p_club);
end $$;

create or replace function public._fixture_reminders()
returns void language plpgsql security definer set search_path = public
as $$
declare f public.club_fixtures;
begin
  for f in select * from public.club_fixtures x where x.status = 'scheduled'
            and (x.starts_at at time zone public._school_tz(x.school_id))::date = (now() at time zone public._school_tz(x.school_id))::date + 1 loop
    perform public._tell_players(f, 'Tomorrow: ' || (select name from public.clubs where id = f.club_id), public._fixture_line(f) || '.');
  end loop;
end $$;

-- ═════════════════════════════════════ PART B: LEAVING CERTIFICATES AND TRANSCRIPTS ═════════════════════════════════════
create table if not exists public.student_certificates (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  adm_no         text not null,
  kind           text not null check (kind in ('leaving', 'transcript')),
  serial         text not null,
  data           jsonb not null,                    -- what was printed, frozen at issue
  verify_code    text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 12)),
  status         text not null default 'valid' check (status in ('valid', 'void')),
  issued_by_name text,
  issued_at      timestamptz not null default now(),
  void_reason    text,
  voided_by_name text,
  voided_at      timestamptz,
  unique (school_id, serial)
);
create index if not exists student_certificates_adm_idx on public.student_certificates (adm_no, issued_at desc);
create index if not exists student_certificates_school_idx on public.student_certificates (school_id, issued_at desc);
create unique index if not exists student_certificates_one_leaving on public.student_certificates (school_id, adm_no) where kind = 'leaving' and status = 'valid';
alter table public.student_certificates enable row level security;
revoke all on public.student_certificates from anon, authenticated;

create or replace function public.can_issue_certificates()
returns boolean language sql stable security definer set search_path = public
as $$ select public._has_role(array['School Director', 'School Admin', 'Principal', 'Deputy Principal']) $$;

-- Published exams + CBE levels of a learner, oldest first.
create or replace function public._transcript(p_adm text, p_exams uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare s public.students; r record; a jsonb; me jsonb; v_exams jsonb := '[]'::jsonb; v_cbe jsonb := '[]'::jsonb; j jsonb;
begin
  select * into s from public.students where adm_no::text = p_adm;
  for r in select x.id, x.name, x.term, x.academic_year, x.out_of, x.published_at from public.exams x
            where x.school_id = s.school_id and x.status = 'published' and (p_exams is null or x.id = any (p_exams))
              and exists (select 1 from public.exam_marks m where m.exam_id = x.id and m.adm_no = p_adm)
            order by x.academic_year nulls first, x.term nulls first, x.published_at limit 40 loop
    a := public._exam_analysis(r.id);
    select q into me from jsonb_array_elements(a -> 'students') q where q ->> 'adm_no' = p_adm;
    continue when me is null;
    v_exams := v_exams || jsonb_build_array(jsonb_build_object('id', r.id, 'name', r.name, 'term', r.term, 'academic_year', r.academic_year, 'out_of', r.out_of, 'class', me ->> 'class',
      'mean_pct', me -> 'mean_pct', 'mean_grade', me ->> 'mean_grade',
      'subjects', coalesce((select jsonb_agg(jsonb_build_object('subject', k.key, 'score', k.value -> 'score', 'grade', k.value ->> 'grade', 'absent', coalesce((k.value ->> 'absent')::boolean, false)) order by k.key)
                              from jsonb_each(coalesce(me -> 'marks', '{}'::jsonb)) k), '[]'::jsonb)));
  end loop;
  for r in select distinct c.academic_year, c.term from public.cbe_ratings c where c.adm_no = p_adm and c.school_id = s.school_id
              and exists (select 1 from public.cbe_releases q where q.school_id = c.school_id and q.academic_year = c.academic_year and q.term = c.term) order by 1, 2 loop
    j := public.cbe_report(p_adm, r.academic_year, r.term);
    if jsonb_array_length(coalesce(j -> 'areas', '[]'::jsonb)) > 0 then
      v_cbe := v_cbe || jsonb_build_array(jsonb_build_object('academic_year', r.academic_year, 'term', r.term, 'areas',
        (select jsonb_agg(jsonb_build_object('area', q ->> 'learning_area', 'code', q -> 'label' ->> 'code', 'level', q -> 'label' ->> 'name')) from jsonb_array_elements(j -> 'areas') q)));
    end if;
  end loop;
  return jsonb_build_object('exams', v_exams, 'cbe', v_cbe);
end $$;

-- What is on file, to fill in the form.
create or replace function public.cert_draft(p_adm text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); s public.students; ap record;
begin
  if v_school is null or not public.can_issue_certificates() then raise exception 'Only the Director, Principal, Deputy or School Admin can issue certificates' using errcode = '42501'; end if;
  select * into s from public.students where adm_no::text = p_adm and school_id = v_school;
  if s.adm_no is null then raise exception 'Student not found'; end if;
  select a.class_applied, a.entry_year, a.updated_at into ap from (select to_jsonb(x) ->> 'class_applied' class_applied, to_jsonb(x) ->> 'entry_year' entry_year, to_jsonb(x) ->> 'enrolled_at' updated_at
                                                                    from public.admission_applications x where x.adm_no = p_adm and x.status = 'enrolled' limit 1) a;
  return jsonb_build_object('adm_no', s.adm_no, 'name', s.name, 'class', s.class, 'gender', s.gender, 'date_of_birth', s.date_of_birth, 'upi', s.upi, 'assessment_no', s.assessment_no,
    'admitted_class', ap.class_applied, 'admitted_on', left(ap.updated_at, 10),
    'balance', public._student_balance(p_adm),
    'activities', (select string_agg(c.name || coalesce(' (' || m.post || ')', ''), ', ' order by c.name) from public.club_members m join public.clubs c on c.id = m.club_id where m.adm_no = p_adm and (m.status = 'member' or (m.status = 'left' and m.joined_on is not null))),
    'transcript', public._transcript(p_adm),
    'issued', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'serial', q.serial, 'status', q.status, 'issued_at', q.issued_at) order by q.issued_at desc) from public.student_certificates q where q.school_id = v_school and q.adm_no = p_adm), '[]'::jsonb));
end $$;

create or replace function public._cert_json(q public.student_certificates)
returns jsonb language sql stable security definer set search_path = public
as $$
  select to_jsonb(q) - 'school_id' || jsonb_build_object('school', (select jsonb_build_object('name', sc.school_name, 'contact_info', sc.contact_info, 'logo_url', f.logo_url, 'address', f.address, 'phone', f.phone, 'email', f.email)
           from public.schools sc left join public.finance_settings f on f.school_id = sc.id where sc.id = q.school_id));
$$;

create or replace function public.cert_issue(p_adm text, p_kind text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); s public.students; v jsonb; q public.student_certificates; v_left date := nullif(p ->> 'left_on', '')::date; v_in date := nullif(p ->> 'admitted_on', '')::date; v_tr jsonb;
begin
  if v_school is null or not public.can_issue_certificates() then raise exception 'Only the Director, Principal, Deputy or School Admin can issue certificates' using errcode = '42501'; end if;
  select * into s from public.students where adm_no::text = p_adm and school_id = v_school for update;
  if s.adm_no is null then raise exception 'Student not found'; end if;
  -- Identity always comes from the school's records, never from the form.
  v := jsonb_build_object('name', s.name, 'adm_no', s.adm_no, 'class', s.class, 'gender', s.gender, 'date_of_birth', s.date_of_birth, 'upi', s.upi, 'assessment_no', s.assessment_no,
                          'signed_by', nullif(left(btrim(coalesce(p ->> 'signed_by', '')), 100), ''));
  if p_kind = 'leaving' then
    if exists (select 1 from public.student_certificates where school_id = v_school and adm_no = p_adm and kind = 'leaving' and status = 'valid') then
      raise exception 'A leaving certificate was already issued. Print it again, or cancel it before issuing a new one.';
    end if;
    if v_left is null then raise exception 'Enter the date of leaving'; end if;
    if v_in is not null and v_left < v_in then raise exception 'The date of leaving is before the date of admission'; end if;
    if coalesce(btrim(p ->> 'conduct'), '') = '' then raise exception 'Enter the conduct'; end if;
    v := v || jsonb_build_object('admitted_on', v_in, 'left_on', v_left) || (select jsonb_object_agg(k, nullif(left(btrim(coalesce(p ->> k, '')), 600), ''))
           from unnest(array['admitted_class', 'left_class', 'reason', 'conduct', 'ability', 'activities', 'remarks']) k);
  elsif p_kind = 'transcript' then
    v_tr := public._transcript(p_adm, case when jsonb_typeof(p -> 'exams') = 'array' then (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p -> 'exams') x) end);
    if not coalesce((p ->> 'include_cbe')::boolean, true) then v_tr := v_tr || '{"cbe": []}'::jsonb; end if;
    if jsonb_array_length(v_tr -> 'exams') = 0 and jsonb_array_length(v_tr -> 'cbe') = 0 then raise exception 'There are no published results to put on a transcript'; end if;
    v := v || v_tr || jsonb_build_object('remarks', nullif(left(btrim(coalesce(p ->> 'remarks', '')), 600), ''));
  else raise exception 'Unknown certificate'; end if;
  insert into public.student_certificates (school_id, adm_no, kind, serial, data, issued_by_name)
  values (v_school, p_adm, p_kind, public._next_no(v_school, case p_kind when 'leaving' then 'LC' else 'TRN' end), v, public._caller_name()) returning * into q;
  if p_kind = 'leaving' and coalesce((p ->> 'add_alumni')::boolean, false) and not exists (select 1 from public.alumni where school_id = v_school and adm_no = p_adm) then
    -- Not contactable until the person agrees on the alumni page.
    insert into public.alumni (school_id, name, year_left, last_class, adm_no, consent, status) values (v_school, s.name, extract(year from v_left)::int, coalesce(v ->> 'left_class', s.class), p_adm, false, 'verified');
  end if;
  return public._cert_json(q);
end $$;

create or replace function public.cert_list(p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school();
begin
  if v_school is null or not public.can_issue_certificates() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'serial', q.serial, 'adm_no', q.adm_no, 'name', q.data ->> 'name', 'class', q.data ->> 'class', 'status', q.status,
             'issued_at', q.issued_at, 'issued_by_name', q.issued_by_name, 'void_reason', q.void_reason) order by q.issued_at desc)
           from (select * from public.student_certificates where school_id = v_school and (coalesce(btrim(p_q), '') = '' or data ->> 'name' ilike '%' || btrim(p_q) || '%' or adm_no ilike btrim(p_q) || '%' or serial ilike '%' || btrim(p_q) || '%')
                  order by issued_at desc limit 300) q), '[]'::jsonb);
end $$;

-- One certificate to print: the office, or the family when it is valid.
create or replace function public.cert_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare q public.student_certificates;
begin
  select * into q from public.student_certificates where id = p_id;
  if q.id is null or ((q.school_id = public._staff_school() and public.can_issue_certificates())
                          or (q.status = 'valid' and (q.adm_no = public._caller_adm_no() or q.adm_no in (select public._my_children_set())))) is not true then raise exception 'Certificate not found' using errcode = '42501'; end if;
  return public._cert_json(q);
end $$;

create or replace function public.cert_void(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.can_issue_certificates() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why it is being cancelled'; end if;
  update public.student_certificates set status = 'void', void_reason = left(btrim(p_reason), 300), voided_by_name = public._caller_name(), voided_at = now()
   where id = p_id and school_id = public._staff_school() and status = 'valid';
  if not found then raise exception 'Certificate not found or already cancelled'; end if;
end $$;

create or replace function public.my_certificates(p_adm text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_adm text := public._family_adm(p_adm);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'serial', q.serial, 'issued_at', q.issued_at) order by q.issued_at desc) from public.student_certificates q where q.adm_no = v_adm and q.status = 'valid'), '[]'::jsonb);
end $$;

-- Public check (QR code / typed code). Shows what was printed, so a changed paper is easy to spot.
create or replace function public.verify_certificate(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); q public.student_certificates; v_lines jsonb;
begin
  if length(v_code) <> 12 then return jsonb_build_object('found', false); end if;
  select * into q from public.student_certificates where verify_code = v_code;
  if q.id is null then return jsonb_build_object('found', false); end if;
  if q.kind = 'leaving' then
    v_lines := jsonb_build_array(jsonb_build_array('Admitted', q.data ->> 'admitted_on'), jsonb_build_array('Left', q.data ->> 'left_on'), jsonb_build_array('Class at leaving', q.data ->> 'left_class'), jsonb_build_array('Conduct', q.data ->> 'conduct'));
  else
    select coalesce(jsonb_agg(jsonb_build_array(concat_ws(' ', x ->> 'academic_year', x ->> 'term', x ->> 'name'),
             concat_ws(' · ', 'mean ' || (x ->> 'mean_pct') || '%', x ->> 'mean_grade',
               (select string_agg((m ->> 'subject') || ' ' || coalesce(m ->> 'score', 'X'), ', ') from jsonb_array_elements(x -> 'subjects') m)))), '[]'::jsonb)
      into v_lines from jsonb_array_elements(q.data -> 'exams') x;
    select v_lines || coalesce(jsonb_agg(jsonb_build_array(concat_ws(' ', 'CBE', x ->> 'academic_year', x ->> 'term'),
             (select string_agg((m ->> 'area') || ' ' || coalesce(m ->> 'code', m ->> 'level', '-'), ', ') from jsonb_array_elements(x -> 'areas') m))), '[]'::jsonb)
      into v_lines from jsonb_array_elements(q.data -> 'cbe') x;
  end if;
  return jsonb_build_object('found', true, 'type', case q.kind when 'leaving' then 'Leaving certificate' else 'Academic transcript' end, 'number', q.serial, 'status', q.status,
    'school', (select school_name from public.schools where id = q.school_id), 'student', q.data ->> 'name', 'adm_no', q.adm_no, 'class', q.data ->> 'class', 'date', q.issued_at::date,
    'lines', (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l where l ->> 1 is not null));
end $$;

-- ═════════════════════════════════════ PART C: HUB FLAGS, GRANTS, CRON ═════════════════════════════════════
create or replace function public.staff_tools()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare v_school uuid := public._staff_school(); t jsonb := public._caller_teacher(); v_adm boolean;
begin
  if v_school is null then return jsonb_build_object('staff', false); end if;
  v_adm := public.can_manage_admissions();
  return jsonb_build_object(
    'staff', true,
    'school_id', v_school,
    'school_name', (select school_name from public.schools where id = v_school),
    'home_school_id', public._home_school(),
    'campuses', (select count(*) from public.campus_access where user_id = auth.uid() and school_id <> public._home_school()),
    'can_add_campus', public._home_is_director(),
    'group', public._group_brief(),
    'subscription', public._sub_state(v_school),
    'is_platform_admin', public._is_platform_admin(),
    'can_giving', public.can_manage_giving() or public.can_message(),
    'chat_unread', public.chat_unread(),
    'can_review_chat', public.can_review_chat(),
    'can_manage_staff', public.can_manage_staff(),
    'can_manage_leave', public.can_manage_leave(),
    'leave_waiting', case when public.can_manage_leave() then (select count(*) from public.leave_requests where school_id = v_school and status = 'pending') end,
    'can_issue_certificates', public.can_issue_certificates(),
    'teacher_id', t ->> 'id',
    'tsc', t ->> 'tsc_number',
    'can_message', public.can_message(),
    'class_teacher_of', public._my_class(),
    'can_send_forms', public.can_message() or public._my_class() is not null,
    'can_manage_exams', public.can_manage_exams(),
    'can_enter_marks', t is not null or public.can_manage_exams(),
    'can_manage_boarding', public.can_manage_boarding(),
    'can_manage_timetable', public.can_manage_timetable(),
    'can_rollcall', true,
    'can_sickbay', public.can_sickbay(),
    'can_view_insights', public.can_view_insights(),
    'is_director', public._is_director(),
    'can_charge_fees', public.can_manage_fees() or public._is_director(),
    'can_finance', public.can_record_payments(),
    'can_setup_fees', public.can_setup_fees(),
    'can_fee_fields', public.can_record_payments(),
    'can_link_family', public._may_link_family(),
    'can_see_brief', public._is_director() or public.can_view_insights() or public.can_approve_finance(),
    'can_use_ai', t is not null or public.can_view_insights(),
    'can_manage_library', public.can_manage_library(),
    'can_manage_stores', public.can_manage_stores(),
    'can_manage_admissions', v_adm,
    'admissions_new', case when v_adm then (select count(*) from public.admission_applications
                                             where school_id = v_school and status in ('new', 'accepted')) end,
    'can_run_payroll', public.can_run_payroll(),
    'payroll_waiting', case when public._is_director() then (select count(*) from public.payroll_runs
                                                             where school_id = v_school and status = 'submitted') end,
    'has_payslips', exists (select 1 from public.payslips s join public.payroll_runs r on r.id = s.run_id and r.status = 'paid'
                             where s.staff_id in (select public._my_payroll_ids())),
    'can_manage_discipline', public.can_manage_discipline(),
    'has_bus_duty', exists (select 1 from public.trips tr
                             where tr.school_id = v_school and tr.trip_date = (now() at time zone public._school_tz(v_school))::date
                               and tr.status <> 'cancelled' and public._can_mark_trip(tr.id)),
    'is_boarding_school', exists (select 1 from public.student_finance where school_id = v_school and boarding = 'boarder')
                          or exists (select 1 from public.dormitories where school_id = v_school));
end $$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('_family_adm', '_club_guard', '_fixture_json', '_tell_players', '_fixture_line', '_fixture_reminders', '_transcript', '_cert_json') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('can_manage_clubs', 'clubs_home', 'club_save', 'club_detail', 'club_set_members', 'club_save_team', 'club_delete_team', 'fixture_save', 'fixture_result', 'fixture_delete',
                              'my_clubs', 'club_join', 'club_leave', 'can_issue_certificates', 'cert_draft', 'cert_issue', 'cert_list', 'cert_get', 'cert_void', 'my_certificates') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public.verify_certificate(text) from public;
grant execute on function public.verify_certificate(text) to anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('fixture-reminders', '0 15 * * *', 'select public._fixture_reminders()');   -- 18:00 Nairobi
  end if;
end $$;
