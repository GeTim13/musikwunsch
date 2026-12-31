-- Probelauf mit Reset, "Party starten" und anonyme Statistik des Abends.
-- party_at leer = Probelauf. Nur dann lässt sich die Liste leeren.
alter table public.mw_settings add column party_at timestamptz;

create table public.mw_parties (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  stats jsonb not null
);
alter table public.mw_parties enable row level security;
revoke all on public.mw_parties from public, anon, authenticated;

-- Zahlen zum laufenden Abend: ohne Namen und Grüße, Handys nur als Anzahl.
create function public.mw_stats() returns jsonb language sql stable set search_path = '' as $$
  with e as (
    select x.*, w.n, w.first_at from public.mw_entries x
    cross join lateral (select count(*) as n, min(at) as first_at from public.mw_wishes where entry_id = x.id) w
  )
  select jsonb_build_object(
    'wuensche', (select count(*) from public.mw_wishes),
    'handys', (select count(distinct device) from public.mw_wishes),
    'lieder', (select count(*) from e),
    'erfuellt', (select count(*) from e where status = 'gespielt'),
    'abgelehnt', (select count(*) from e where status = 'nein'),
    'offen', (select count(*) from e where status in ('offen', 'spaeter')),
    'gespielt', (select count(*) from public.mw_plays)
      + (select count(*) from e where status = 'gespielt' and not exists (select 1 from public.mw_plays p where p.entry_id = e.id)),
    'warten', (select round((percentile_cont(0.5) within group (order by greatest(extract(epoch from played_at - first_at), 0)) / 60)::numeric)
      from e where status = 'gespielt' and played_at is not null),
    'stunden', coalesce((select jsonb_agg(jsonb_build_object('ab', h, 'n', n) order by h) from (
      select date_trunc('hour', at) as h, count(*) as n from public.mw_wishes group by 1) x), '[]'::jsonb),
    'top_lieder', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'artist', artist, 'n', n, 'gespielt', lief) order by n desc, title) from (
      select min(title) as title, min(artist) as artist, sum(n) as n, bool_or(status = 'gespielt') as lief
      from e group by lower(title), lower(artist) order by 3 desc, 1 limit 10) x), '[]'::jsonb),
    'top_interpreten', coalesce((select jsonb_agg(jsonb_build_object('artist', artist, 'n', n) order by n desc, artist) from (
      select min(artist) as artist, sum(n) as n from e where artist <> '' group by lower(artist) order by 2 desc, 1 limit 5) x), '[]'::jsonb)
  )
$$;

create function public.mw_dj_stats(p_token text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  return jsonb_build_object('ok', true,
    'party_at', (select party_at from public.mw_settings),
    'stats', public.mw_stats(),
    'past', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'party_at', started_at, 'ended_at', ended_at, 'stats', stats) order by started_at desc)
      from public.mw_parties), '[]'::jsonb));
end $$;

create or replace function public.mw_reset() returns text language plpgsql set search_path = '' as $$
begin
  delete from public.mw_plays where true;
  delete from public.mw_entries where true;
  update public.mw_settings set paused = false, now_title = null, now_artist = null, now_until = null, now_info = null, now_at = null,
    party_at = null, reset_at = public.mw_now() where id = 1;
  return 'Wunschliste geleert';
end $$;

-- Leert die Liste, nur im Probelauf. Mit p_start beginnt danach die Party: ab dann ist kein Reset mehr möglich.
create function public.mw_dj_reset(p_token text, p_start boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  perform pg_catalog.pg_advisory_xact_lock(20261231);
  if (select party_at from public.mw_settings) is not null then return jsonb_build_object('ok', false, 'error', 'party'); end if;
  perform public.mw_reset();
  if p_start then update public.mw_settings set party_at = public.mw_now() where id = 1; end if;
  return jsonb_build_object('ok', true);
end $$;

-- Zurück in den Probelauf, nur mit PIN. Die Statistik des Abends wird vorher gespeichert, die Liste bleibt stehen.
create function public.mw_dj_end(p_token text, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_login jsonb;
  v_start timestamptz;
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  v_login := public.mw_dj_login(p_pin);
  if not (v_login ->> 'ok')::boolean then
    return jsonb_build_object('ok', false, 'error', case when v_login ->> 'error' = 'gesperrt' then 'gesperrt' else 'falsch' end);
  end if;
  delete from public.mw_sessions where token_hash = encode(extensions.digest(v_login ->> 'token', 'sha256'), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(20261231);
  select party_at into v_start from public.mw_settings;
  if v_start is not null then
    insert into public.mw_parties (started_at, ended_at, stats) values (v_start, public.mw_now(), public.mw_stats());
    update public.mw_settings set party_at = null where id = 1;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mw_dj_list(p_token text) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  return (select jsonb_build_object(
    'ok', true,
    'paused', s.paused,
    'show_now', s.show_now,
    'party_at', s.party_at,
    'reset_at', s.reset_at,
    'now', case when s.now_until > public.mw_now() then jsonb_build_object('title', s.now_title, 'artist', s.now_artist,
      'bpm', s.now_info -> 'bpm', 'key', s.now_info -> 'key', 'len', s.now_info -> 'len') end,
    'now_ago', extract(epoch from public.mw_now() - s.now_at)::int,
    'playlist', (select jsonb_build_object('on', refresh_token is not null, 'id', playlist_id) from public.mw_spotify),
    'plays', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'key', p.key, 'title', p.title, 'artist', p.artist, 'spotify_id', p.spotify_id,
        'played_at', p.played_at, 'entry_id', p.entry_id, 'ask_id', p.ask_id) order by p.played_at, p.id)
      from public.mw_plays p
    ), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'artist', e.artist, 'cover', e.cover, 'spotify_id', e.spotify_id, 'info', e.info,
        'status', e.status, 'pos', e.pos, 'played_before', e.played_before, 'created_at', e.created_at, 'last_at', e.last_at,
        'played_at', e.played_at, 'count', w.n, 'notes', w.notes
      ) order by e.pos)
      from public.mw_entries e
      cross join lateral (
        select count(*) as n, coalesce(jsonb_agg(note order by at) filter (where note <> ''), '[]'::jsonb) as notes
        from public.mw_wishes where entry_id = e.id
      ) w
    ), '[]'::jsonb)
  ) from public.mw_settings s);
end $$;

revoke all on function public.mw_stats(), public.mw_reset() from public, anon, authenticated;
grant execute on function public.mw_dj_stats(text), public.mw_dj_reset(text, boolean), public.mw_dj_end(text, text) to anon;
