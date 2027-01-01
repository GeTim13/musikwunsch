-- Gespeicherte Abende bekommen einen Namen und die Liederliste (ohne Namen und Grüße der Gäste).
alter table public.mw_parties add column name text, add column songs jsonb;

create or replace function public.mw_dj_stats(p_token text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mw_is_dj(p_token) then return jsonb_build_object('ok', false, 'error', 'pin'); end if;
  return jsonb_build_object('ok', true,
    'party_at', (select party_at from public.mw_settings),
    'stats', public.mw_stats(),
    'past', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'party_at', started_at, 'ended_at', ended_at, 'stats', stats) order by started_at desc)
      from public.mw_parties), '[]'::jsonb));
end $$;
