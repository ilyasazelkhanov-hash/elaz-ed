-- Срок хранения для public.events: удаляет записи старше p_days (по умолчанию 180, минимум 45 для analytics_summary).
-- Таблица public.aa_events не очищается: она защищена триггером aa_event_immutable и ограничена unique(actor_id, event, entity_code).

create or replace function public.prune_old_events(p_days integer default 180)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_deleted bigint;
begin
  if p_days is null or p_days < 45 then
    raise exception 'invalid_retention_days';
  end if;
  delete from public.events
  where created_at < now() - make_interval(days => p_days);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_old_events(integer) from public, anon, authenticated;
grant execute on function public.prune_old_events(integer) to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'prune_old_events_daily',
      '0 4 * * *',
      'select public.prune_old_events(180);'
    );
  end if;
end $$;
