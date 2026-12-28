-- Serato meldet gespielte Lieder, Gäste sehen "Jetzt läuft", "Kommt noch" landet in einer Spotify-Playlist.
alter table public.mw_settings
  add column show_now boolean not null default true,
  add column now_title text,
  add column now_artist text,
  add column now_until timestamptz,
  add column reset_at timestamptz;

create table public.mw_plays (
  id bigint generated always as identity primary key,
  key text not null unique,
  title text not null,
  artist text not null,
  spotify_id text,
  played_at timestamptz not null,
  entry_id bigint references public.mw_entries (id) on delete set null, -- erfüllter Wunsch
  ask_id bigint references public.mw_entries (id) on delete set null    -- Rückfrage: War das der Wunsch?
);
create table public.mw_spotify (
  id int primary key default 1 check (id = 1),
  refresh_token text,
  playlist_id text,
  state_hash text,
  state_until timestamptz,
  locked_until timestamptz
);
insert into public.mw_spotify (id) values (1);
-- Nur diese Lieder hat das Tool selbst in die Playlist gelegt, nur sie nimmt es wieder heraus.
create table public.mw_playlist (uri text primary key);

alter table public.mw_plays enable row level security;
alter table public.mw_spotify enable row level security;
alter table public.mw_playlist enable row level security;
revoke all on public.mw_plays, public.mw_spotify, public.mw_playlist from public, anon, authenticated;

-- "lief schon" gilt auch für Lieder, die ohne Wunsch liefen.
create function public.mw_entry_before() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.played_before := new.played_before or exists (
    select 1 from public.mw_plays where lower(title) = lower(new.title) and lower(artist) = lower(new.artist));
  return new;
end $$;
create trigger mw_entry_before before insert on public.mw_entries for each row execute function public.mw_entry_before();

create or replace function public.mw_status(p_device uuid) returns jsonb language sql stable security definer
set search_path = '' as $$
  select public.mw_quota(p_device) || jsonb_build_object(
    'paused', s.paused,
    'now', case when s.show_now and s.now_until > public.mw_now()
      then jsonb_build_object('title', s.now_title, 'artist', s.now_artist) end,
    'wishes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'title', x.title, 'artist', x.artist, 'cover', x.cover, 'status', x.seen,
        'played_at', case when x.seen = 'gespielt' then x.played_at end
      ) order by x.at desc)
      from (
        select e.id, e.title, e.artist, e.cover, e.played_at, w.at,
          case when e.status_at > public.mw_now() - interval '10 seconds' then e.told else e.status end as seen
        from public.mw_wishes w join public.mw_entries e on e.id = w.entry_id
        where w.device = p_device and w.at > public.mw_now() - interval '12 hours'
      ) x
    ), '[]'::jsonb)
  ) from public.mw_settings s
$$;

create or replace function public.mw_dj_list(p_token text) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  return (select jsonb_build_object(
    'ok', true,
    'paused', s.paused,
    'show_now', s.show_now,
    'now', case when s.now_until > public.mw_now() then jsonb_build_object('title', s.now_title, 'artist', s.now_artist) end,
    'playlist', (select jsonb_build_object('on', refresh_token is not null, 'id', playlist_id) from public.mw_spotify),
    'plays', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'key', p.key, 'title', p.title, 'artist', p.artist, 'spotify_id', p.spotify_id,
        'played_at', p.played_at, 'entry_id', p.entry_id, 'ask_id', p.ask_id) order by p.played_at, p.id)
      from public.mw_plays p
    ), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'artist', e.artist, 'cover', e.cover, 'spotify_id', e.spotify_id,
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

-- Setzt den Stand eines Wunsches. Nur für die DJ-Funktionen unten, die vorher die PIN prüfen.
create function public.mw_set(p_id bigint, p_status text, p_at timestamptz) returns void
language sql set search_path = '' as $$
  update public.mw_entries set
    -- War der bisherige Stand schon sichtbar, bleibt er es bis zum Ablauf der 10 Sekunden.
    told = case when status_at > public.mw_now() - interval '10 seconds' then told else status end,
    status = p_status,
    status_at = public.mw_now(),
    played_at = case when p_status = 'gespielt' then p_at end
  where id = p_id and status <> p_status
$$;

create or replace function public.mw_dj_set_status(p_token text, p_id bigint, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_other bigint;
  v_at timestamptz;
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  if p_status is null or p_status not in ('offen', 'spaeter', 'gespielt', 'nein') then
    return jsonb_build_object('ok', false, 'error', 'ungueltig');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261231);
  select song_key into v_key from public.mw_entries where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'weg'); end if;

  if p_status = 'gespielt' then
    -- Eine offene Rückfrage zu diesem Wunsch ist damit beantwortet.
    update public.mw_plays set entry_id = p_id, ask_id = null where ask_id = p_id returning played_at into v_at;
  else
    update public.mw_plays set entry_id = null where entry_id = p_id;
    -- Wird "Gespielt" zurückgenommen, während das Lied schon neu gewünscht ist: beide zusammenlegen.
    select id into v_other from public.mw_entries where song_key = v_key and status <> 'gespielt' and id <> p_id;
    if found then
      insert into public.mw_wishes (entry_id, device, note, at)
        select p_id, device, note, at from public.mw_wishes where entry_id = v_other
        on conflict (entry_id, device) do nothing;
      update public.mw_entries e set last_at = greatest(e.last_at, o.last_at)
        from public.mw_entries o where e.id = p_id and o.id = v_other;
      delete from public.mw_entries where id = v_other;
    end if;
  end if;
  perform public.mw_set(p_id, p_status, coalesce(v_at, public.mw_now()));
  return jsonb_build_object('ok', true);
end $$;

-- Serato hat ein Lied gespielt. Mehrfaches Melden desselben Lieds (p_key) ist harmlos.
create function public.mw_dj_play(
  p_token text, p_key text, p_title text, p_artist text, p_spotify_id text, p_ago int, p_entry bigint, p_sure boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_title text := public.mw_clean(p_title, 200);
  v_artist text := public.mw_clean(p_artist, 200);
  v_at timestamptz := public.mw_now() - make_interval(secs => least(greatest(coalesce(p_ago, 0), 0), 86400));
  v_entry public.mw_entries;
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  if v_title = '' or public.mw_clean(p_key, 80) = '' then return jsonb_build_object('ok', false, 'error', 'ungueltig'); end if;
  perform pg_catalog.pg_advisory_xact_lock(20261231);
  if exists (select 1 from public.mw_plays where key = public.mw_clean(p_key, 80))
    -- Vor dem letzten Leeren gespielt, oder dasselbe Lied kurz neu geladen
    or v_at < (select reset_at from public.mw_settings)
    or exists (select 1 from public.mw_plays where lower(title) = lower(v_title) and lower(artist) = lower(v_artist)
      and played_at between v_at - interval '10 minutes' and v_at + interval '10 minutes')
  then return jsonb_build_object('ok', true, 'known', true); end if;

  select * into v_entry from public.mw_entries where id = p_entry;
  insert into public.mw_plays (key, title, artist, spotify_id, played_at, entry_id, ask_id) values (
    public.mw_clean(p_key, 80), v_title, v_artist,
    case when p_spotify_id ~ '^[A-Za-z0-9]{22}$' then p_spotify_id end, v_at,
    case when p_sure then v_entry.id end,
    case when not coalesce(p_sure, false) and v_entry.status in ('offen', 'spaeter') then v_entry.id end);
  if p_sure and v_entry.id is not null then perform public.mw_set(v_entry.id, 'gespielt', v_at); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Antwort auf "War das der Wunsch?"
create function public.mw_dj_answer(p_token text, p_play bigint, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_play public.mw_plays;
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  perform pg_catalog.pg_advisory_xact_lock(20261231);
  select * into v_play from public.mw_plays where id = p_play and ask_id is not null;
  if not found then return jsonb_build_object('ok', true); end if;
  update public.mw_plays set ask_id = null, entry_id = case when p_yes then v_play.ask_id end where id = p_play;
  if p_yes then perform public.mw_set(v_play.ask_id, 'gespielt', v_play.played_at); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Was gerade läuft. Verschwindet nach p_left Sekunden von selbst, falls der Laptop offline geht.
create function public.mw_dj_now(p_token text, p_title text, p_artist text, p_left int) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  update public.mw_settings set now_title = public.mw_clean(p_title, 200), now_artist = public.mw_clean(p_artist, 200),
    now_until = case when public.mw_clean(p_title, 200) <> '' then public.mw_now() + make_interval(secs => least(greatest(coalesce(p_left, 0), 0), 1800)) end
  where id = 1;
  return jsonb_build_object('ok', true);
end $$;

create function public.mw_dj_show_now(p_token text, p_show boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  update public.mw_settings set show_now = coalesce(p_show, true) where id = 1;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mw_reset() returns text language plpgsql set search_path = '' as $$
begin
  delete from public.mw_plays where true;
  delete from public.mw_entries where true;
  update public.mw_settings set paused = false, now_title = null, now_artist = null, now_until = null, reset_at = public.mw_now() where id = 1;
  return 'Wunschliste geleert';
end $$;

-- ---------- Spotify-Playlist: nur für die Edge Function "playlist" ----------

-- Einmal-Kennung für die Anmeldung bei Spotify, 10 Minuten gültig
create function public.mw_sp_start(p_token text) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_state text := 'dj-' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not public.mw_is_dj(p_token) then return null; end if;
  update public.mw_spotify set state_hash = encode(extensions.digest(v_state, 'sha256'), 'hex'), state_until = public.mw_now() + interval '10 minutes' where id = 1;
  return v_state;
end $$;

create function public.mw_sp_finish(p_state text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.mw_spotify set state_hash = null, state_until = null
  where id = 1 and state_until > public.mw_now() and state_hash = encode(extensions.digest(coalesce(p_state, ''), 'sha256'), 'hex');
  return found;
end $$;

create function public.mw_sp_token(p_refresh text) returns void language sql security definer set search_path = '' as $$
  update public.mw_spotify set refresh_token = p_refresh where id = 1
$$;

create function public.mw_sp_playlist(p_playlist text) returns void language sql security definer set search_path = '' as $$
  delete from public.mw_playlist where true;
  update public.mw_spotify set playlist_id = p_playlist where id = 1
$$;

-- Was soll in der Playlist stehen, und was hat das Tool selbst hineingelegt? Sperrt 30 Sekunden gegen doppeltes Abgleichen.
create function public.mw_sp_plan(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.mw_spotify;
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  select * into s from public.mw_spotify where id = 1 for update;
  if s.refresh_token is null then return jsonb_build_object('ok', false, 'error', 'aus'); end if;
  if s.locked_until > public.mw_now() then return jsonb_build_object('ok', false, 'error', 'belegt'); end if;
  update public.mw_spotify set locked_until = public.mw_now() + interval '30 seconds' where id = 1;
  return jsonb_build_object('ok', true, 'refresh', s.refresh_token, 'playlist', s.playlist_id,
    'want', coalesce((select jsonb_agg('spotify:track:' || spotify_id order by pos) from public.mw_entries where status = 'spaeter' and spotify_id is not null), '[]'::jsonb),
    'ours', coalesce((select jsonb_agg(uri) from public.mw_playlist), '[]'::jsonb));
end $$;

create function public.mw_sp_mark(p_add text[], p_remove text[], p_unlock boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mw_playlist select unnest(p_add) on conflict do nothing;
  delete from public.mw_playlist where uri = any (p_remove);
  if p_unlock then update public.mw_spotify set locked_until = null where id = 1; end if;
end $$;

-- ---------- Rechte ----------
revoke all on function
  public.mw_entry_before(), public.mw_set(bigint, text, timestamptz), public.mw_reset(),
  public.mw_sp_start(text), public.mw_sp_finish(text), public.mw_sp_token(text), public.mw_sp_playlist(text),
  public.mw_sp_plan(text), public.mw_sp_mark(text[], text[], boolean)
from public, anon, authenticated;
grant execute on function
  public.mw_sp_start(text), public.mw_sp_finish(text), public.mw_sp_token(text), public.mw_sp_playlist(text),
  public.mw_sp_plan(text), public.mw_sp_mark(text[], text[], boolean)
to service_role;
grant execute on function
  public.mw_dj_play(text, text, text, text, text, int, bigint, boolean), public.mw_dj_answer(text, bigint, boolean),
  public.mw_dj_now(text, text, text, int), public.mw_dj_show_now(text, boolean)
to anon;
