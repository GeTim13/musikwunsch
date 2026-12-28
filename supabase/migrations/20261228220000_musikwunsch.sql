-- Musikwunsch-Tool: Tabellen und Regeln.
-- Gäste und DJ kommen nur über die Funktionen unten an die Daten, nie direkt an die Tabellen.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.mw_settings (
  id int primary key default 1 check (id = 1),
  paused boolean not null default false,
  pin_hash text
);
insert into public.mw_settings (id) values (1);

create table public.mw_sessions (
  token_hash text primary key,
  created_at timestamptz not null
);

create table public.mw_login_fails (at timestamptz not null);

create table public.mw_entries (
  id bigint generated always as identity primary key,
  song_key text not null,
  spotify_id text,
  title text not null,
  artist text not null,
  cover text,
  status text not null default 'offen' check (status in ('offen', 'spaeter', 'gespielt', 'nein')),
  pos double precision not null,
  played_before boolean not null default false,
  created_at timestamptz not null,
  last_at timestamptz not null
);
-- Solange ein Lied nicht gespielt ist, gibt es davon genau einen Eintrag.
create unique index mw_entries_active on public.mw_entries (song_key) where status <> 'gespielt';

create table public.mw_wishes (
  id bigint generated always as identity primary key,
  entry_id bigint not null references public.mw_entries (id) on delete cascade,
  device uuid not null,
  note text not null default '',
  at timestamptz not null,
  unique (entry_id, device)
);
create index mw_wishes_device on public.mw_wishes (device, at);

alter table public.mw_settings enable row level security;
alter table public.mw_sessions enable row level security;
alter table public.mw_login_fails enable row level security;
alter table public.mw_entries enable row level security;
alter table public.mw_wishes enable row level security;
revoke all on public.mw_settings, public.mw_sessions, public.mw_login_fails, public.mw_entries, public.mw_wishes
  from public, anon, authenticated;

-- Eigene Uhr, damit die Tests eine feste Zeit setzen können.
create function public.mw_now() returns timestamptz language sql stable
set search_path = '' as $$ select pg_catalog.now() $$;

create function public.mw_clean(p text, p_max int) returns text language sql immutable
set search_path = '' as $$
  select left(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), p_max)
$$;

-- Wie viele Wünsche hat dieses Handy noch, und ab wann wieder?
create function public.mw_quota(p_device uuid) returns jsonb language sql stable
set search_path = '' as $$
  with w as (
    select at from public.mw_wishes
    where device = p_device and at > public.mw_now() - interval '60 minutes'
  )
  select jsonb_build_object(
    'left', greatest(0, 5 - count(*)),
    'next_at', case when count(*) >= 5 then min(at) + interval '60 minutes' end
  ) from w
$$;

-- ---------- Gäste ----------

create function public.mw_status(p_device uuid) returns jsonb language sql stable security definer
set search_path = '' as $$
  select public.mw_quota(p_device) || jsonb_build_object('paused', s.paused) from public.mw_settings s
$$;

create function public.mw_wish(
  p_device uuid, p_spotify_id text, p_title text, p_artist text, p_cover text, p_note text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_title text := public.mw_clean(p_title, 200);
  v_artist text := public.mw_clean(p_artist, 200);
  v_note text := public.mw_clean(p_note, 60);
  v_sid text := nullif(btrim(coalesce(p_spotify_id, '')), '');
  v_cover text := p_cover;
  v_key text;
  v_now timestamptz := public.mw_now();
  v_entry public.mw_entries;
  v_played boolean;
begin
  if p_device is null or v_title = '' or (v_sid is not null and v_sid !~ '^[A-Za-z0-9]{22}$') then
    return jsonb_build_object('ok', false, 'error', 'ungueltig');
  end if;
  if v_cover is null or v_cover !~ '^https://i\.scdn\.co/image/[A-Za-z0-9]+$' then v_cover := null; end if;

  -- Wünsche nacheinander abarbeiten: so zählen Doppeltipps und gleichzeitige Wünsche richtig.
  perform pg_catalog.pg_advisory_xact_lock(20261231);

  if (select paused from public.mw_settings) then
    return jsonb_build_object('ok', false, 'error', 'pausiert') || public.mw_quota(p_device);
  end if;

  v_key := coalesce('sp:' || v_sid, 'txt:' || lower(v_title) || '|' || lower(v_artist));
  select * into v_entry from public.mw_entries where song_key = v_key and status <> 'gespielt';

  if found and exists (select 1 from public.mw_wishes where entry_id = v_entry.id and device = p_device) then
    if v_note <> '' then
      update public.mw_wishes set note = v_note where entry_id = v_entry.id and device = p_device;
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true) || public.mw_quota(p_device);
  end if;

  if (public.mw_quota(p_device) ->> 'left')::int = 0 then
    return jsonb_build_object('ok', false, 'error', 'limit') || public.mw_quota(p_device);
  end if;
  -- Notbremse gegen automatische Fluten: mehr als 60 Wünsche pro Minute gibt es auf der Party nicht.
  if (select count(*) from public.mw_wishes where at > v_now - interval '1 minute') >= 60 then
    return jsonb_build_object('ok', false, 'error', 'zuviel') || public.mw_quota(p_device);
  end if;

  if v_entry.id is null then
    v_played := exists (select 1 from public.mw_entries where song_key = v_key and status = 'gespielt');
    insert into public.mw_entries (song_key, spotify_id, title, artist, cover, pos, played_before, created_at, last_at)
    values (v_key, v_sid, v_title, v_artist, v_cover,
            (select coalesce(max(pos), 0) + 1 from public.mw_entries), v_played, v_now, v_now)
    returning * into v_entry;
  else
    update public.mw_entries set last_at = v_now where id = v_entry.id;
  end if;

  insert into public.mw_wishes (entry_id, device, note, at) values (v_entry.id, p_device, v_note, v_now);
  return jsonb_build_object('ok', true, 'duplicate', false) || public.mw_quota(p_device);
end $$;

-- ---------- DJ ----------

create function public.mw_is_dj(p_token text) returns boolean language sql stable
set search_path = '' as $$
  select exists (
    select 1 from public.mw_sessions
    where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and created_at > public.mw_now() - interval '7 days'
  )
$$;

-- PIN setzen: nur im Supabase-SQL-Editor möglich. Meldet alle DJ-Geräte ab.
create function public.mw_set_pin(p_pin text) returns text language plpgsql
set search_path = '' as $$
begin
  if coalesce(p_pin, '') !~ '^[0-9]{6,12}$' then
    raise exception 'Die PIN muss aus 6 bis 12 Ziffern bestehen.';
  end if;
  update public.mw_settings set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)) where id = 1;
  delete from public.mw_sessions where true;
  delete from public.mw_login_fails where true;
  return 'PIN gesetzt';
end $$;

create function public.mw_dj_login(p_pin text) returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_hash text;
  v_token text;
begin
  perform pg_catalog.pg_advisory_xact_lock(20261232);
  delete from public.mw_login_fails where at < public.mw_now() - interval '10 minutes';
  -- Höchstens 10 Fehlversuche in 10 Minuten. Angemeldete DJ-Geräte bleiben davon unberührt.
  if (select count(*) from public.mw_login_fails) >= 10 then
    return jsonb_build_object('ok', false, 'error', 'gesperrt');
  end if;
  select pin_hash into v_hash from public.mw_settings;
  if v_hash is null then return jsonb_build_object('ok', false, 'error', 'keine_pin'); end if;
  if extensions.crypt(coalesce(p_pin, ''), v_hash) <> v_hash then
    insert into public.mw_login_fails values (public.mw_now());
    return jsonb_build_object('ok', false, 'error', 'pin');
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.mw_sessions values (encode(extensions.digest(v_token, 'sha256'), 'hex'), public.mw_now());
  return jsonb_build_object('ok', true, 'token', v_token);
end $$;

create function public.mw_dj_list(p_token text) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  return jsonb_build_object(
    'ok', true,
    'paused', (select paused from public.mw_settings),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'artist', e.artist, 'cover', e.cover, 'spotify_id', e.spotify_id,
        'status', e.status, 'pos', e.pos, 'played_before', e.played_before, 'last_at', e.last_at,
        'count', w.n, 'notes', w.notes
      ) order by e.pos)
      from public.mw_entries e
      cross join lateral (
        select count(*) as n, coalesce(jsonb_agg(note order by at) filter (where note <> ''), '[]'::jsonb) as notes
        from public.mw_wishes where entry_id = e.id
      ) w
    ), '[]'::jsonb)
  );
end $$;

create function public.mw_dj_set_status(p_token text, p_id bigint, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_other bigint;
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  if p_status is null or p_status not in ('offen', 'spaeter', 'gespielt', 'nein') then
    return jsonb_build_object('ok', false, 'error', 'ungueltig');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261231);
  select song_key into v_key from public.mw_entries where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'weg'); end if;

  -- Wird "Gespielt" zurückgenommen, während das Lied schon neu gewünscht ist: beide zusammenlegen.
  if p_status <> 'gespielt' then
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
  update public.mw_entries set status = p_status where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- Eigene Reihenfolge: verteilt die vorhandenen Plätze der genannten Lieder neu.
create function public.mw_dj_order(p_token text, p_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  perform pg_catalog.pg_advisory_xact_lock(20261231);
  with want as (
    select e.id, row_number() over (order by min(t.ord)) as rn
    from unnest(p_ids) with ordinality as t(id, ord)
    join public.mw_entries e on e.id = t.id
    group by e.id
  ), slots as (
    select pos, row_number() over (order by pos, id) as rn
    from public.mw_entries where id in (select id from want)
  )
  update public.mw_entries e set pos = s.pos from want join slots s using (rn) where e.id = want.id;
  return jsonb_build_object('ok', true);
end $$;

create function public.mw_dj_pause(p_token text, p_paused boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  update public.mw_settings set paused = coalesce(p_paused, false) where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- Nach dem Testen alles leeren: select mw_reset(); (nur im SQL-Editor)
create function public.mw_reset() returns text language plpgsql set search_path = '' as $$
begin
  delete from public.mw_entries where true;
  update public.mw_settings set paused = false where id = 1;
  return 'Wunschliste geleert';
end $$;

-- ---------- Rechte ----------

revoke all on function
  public.mw_now(), public.mw_clean(text, int), public.mw_quota(uuid), public.mw_is_dj(text),
  public.mw_set_pin(text), public.mw_reset()
from public, anon, authenticated;

grant execute on function
  public.mw_status(uuid), public.mw_wish(uuid, text, text, text, text, text), public.mw_dj_login(text),
  public.mw_dj_list(text), public.mw_dj_set_status(text, bigint, text), public.mw_dj_order(text, bigint[]),
  public.mw_dj_pause(text, boolean)
to anon;
