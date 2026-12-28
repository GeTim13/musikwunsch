-- Gäste sehen den Stand ihrer eigenen Wünsche, der DJ kann die gespielten Lieder exportieren.
alter table public.mw_entries
  add column status_at timestamptz,
  add column told text not null default 'offen', -- Stand, den die Gäste zuletzt sehen durften
  add column played_at timestamptz;
update public.mw_entries set told = status, status_at = last_at,
  played_at = case when status = 'gespielt' then last_at end;

-- Eigene Wünsche der letzten 12 Stunden. Eine Änderung wird erst nach 10 Sekunden sichtbar,
-- damit sich der DJ verklicken und es zurücknehmen kann.
create or replace function public.mw_status(p_device uuid) returns jsonb language sql stable security definer
set search_path = '' as $$
  select public.mw_quota(p_device) || jsonb_build_object(
    'paused', s.paused,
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
  return jsonb_build_object(
    'ok', true,
    'paused', (select paused from public.mw_settings),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'artist', e.artist, 'cover', e.cover, 'spotify_id', e.spotify_id,
        'status', e.status, 'pos', e.pos, 'played_before', e.played_before, 'last_at', e.last_at,
        'played_at', e.played_at, 'count', w.n, 'notes', w.notes
      ) order by e.pos)
      from public.mw_entries e
      cross join lateral (
        select count(*) as n, coalesce(jsonb_agg(note order by at) filter (where note <> ''), '[]'::jsonb) as notes
        from public.mw_wishes where entry_id = e.id
      ) w
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.mw_dj_set_status(p_token text, p_id bigint, p_status text) returns jsonb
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
  update public.mw_entries set
    -- War der bisherige Stand schon sichtbar, bleibt er es bis zum Ablauf der 10 Sekunden.
    told = case when status_at > public.mw_now() - interval '10 seconds' then told else status end,
    status = p_status,
    status_at = public.mw_now(),
    played_at = case when p_status = 'gespielt' then public.mw_now() end
  where id = p_id and status <> p_status;
  return jsonb_build_object('ok', true);
end $$;
