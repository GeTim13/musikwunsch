-- BPM, Dauer und passendes Lied je Wunsch. Das Windows-Programm holt sie aus Serato und legt sie hier für alle DJ-Ansichten ab.
alter table public.mw_entries add column info jsonb not null default '{}'::jsonb;
alter table public.mw_settings add column now_info jsonb, add column now_at timestamptz;

create function public.mw_dj_info(p_token text, p_infos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  if jsonb_typeof(p_infos) is distinct from 'array' or octet_length(p_infos::text) > 200000 then
    return jsonb_build_object('ok', false, 'error', 'ungueltig');
  end if;
  update public.mw_entries e set info = e.info || x.info
  from jsonb_to_recordset(p_infos) as x(id bigint, info jsonb)
  where e.id = x.id and jsonb_typeof(x.info) = 'object' and octet_length(x.info::text) < 2000;
  return jsonb_build_object('ok', true);
end $$;

drop function public.mw_dj_now(text, text, text, int);
-- p_info: bpm, key, len (Sekunden), ago (seit wie vielen Sekunden es läuft)
create function public.mw_dj_now(p_token text, p_title text, p_artist text, p_left int, p_info jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  update public.mw_settings set now_title = public.mw_clean(p_title, 200), now_artist = public.mw_clean(p_artist, 200),
    now_until = case when public.mw_clean(p_title, 200) <> '' then public.mw_now() + make_interval(secs => least(greatest(coalesce(p_left, 0), 0), 1800)) end,
    now_info = case when octet_length(p_info::text) < 1000 then p_info end,
    now_at = public.mw_now() - make_interval(secs => least(greatest(coalesce((p_info ->> 'ago')::numeric, 0), 0), 3600)::int)
  where id = 1;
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

grant execute on function public.mw_dj_info(text, jsonb), public.mw_dj_now(text, text, text, int, jsonb) to anon;
