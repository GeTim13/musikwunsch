-- Verschiedene Spotify-Versionen desselben Lieds zählen als ein Wunsch.
create or replace function public.mw_wish(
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

  -- Dasselbe Lied gibt es bei Spotify oft mehrfach (Album, Best-of, Remaster). Gezählt wird nach Titel und Interpret.
  v_key := lower(regexp_replace(v_title, '\s+-\s+[^-]*remaster[^-]*$', '', 'i')) || '|' || lower(v_artist);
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
update public.mw_entries set song_key = regexp_replace(song_key, '^txt:', '') where song_key like 'txt:%';
