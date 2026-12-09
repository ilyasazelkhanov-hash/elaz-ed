-- Telegram account IDs are the only source of OG admin rights.
create or replace function public.resolve_admin(p_user bigint, p_username text)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.settings as s
    cross join lateral jsonb_each(
      case when jsonb_typeof(s.value) = 'object' then s.value else '{}'::jsonb end
    ) as admin
    where s.key = 'admins' and p_user > 0 and admin.value = to_jsonb(p_user)
  );
$$;

update public.settings as s
set value = s.value - array(
  select admin.key
  from jsonb_each(case when jsonb_typeof(s.value) = 'object' then s.value else '{}'::jsonb end) as admin
  where admin.value = 'null'::jsonb
)
where s.key = 'admins' and jsonb_typeof(s.value) = 'object';

-- Without a new decision, recovery can only read an existing result.
create or replace function public.advent_reward_decision(p_user bigint, p_day integer, p_reward bigint, p_take boolean)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if p_take is not null then
    insert into public.advent_reward_decisions (user_id, day, reward_id, take)
    values (p_user, p_day, p_reward, p_take) on conflict do nothing;
  end if;
  return coalesce((
    select take from public.advent_reward_decisions
    where user_id = p_user and day = p_day and reward_id = p_reward
  ), false);
end;
$$;

-- Provision a fresh code and PIN for existing points before using the new cashier UI.
alter table public.advent_points add column cashier_key_hash text unique;

create function public.cashier_check_pin(p_point bigint, p_key_hash text, p_pin_hash text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  point public.advent_points%rowtype;
  failures integer;
begin
  select * into point from public.advent_points
  where id = p_point and cashier_key_hash = p_key_hash for update;
  if not found then return 'cashier_invalid'; end if;
  if point.locked_until > now() then return 'pin_locked'; end if;
  if point.pin_hash is distinct from p_pin_hash then
    failures := case when point.locked_until is not null then 1 else coalesce(point.fails, 0) + 1 end;
    update public.advent_points
    set fails = case when failures >= 8 then 0 else failures end,
        locked_until = case when failures >= 8 then now() + interval '15 minutes' else null end
    where id = p_point;
    return 'bad_pin';
  end if;
  update public.advent_points set fails = 0, locked_until = null where id = p_point;
  return 'ok';
end;
$$;
revoke all on function public.cashier_check_pin(bigint, text, text) from public, anon, authenticated;
grant execute on function public.cashier_check_pin(bigint, text, text) to service_role;

-- Seed season on the old cursor so deployment can resume the current day's deliveries.
update public.settings as cursor_state
set value = cursor_state.value || jsonb_build_object('season', coalesce(nullif(season.value->>'season', ''), 'legacy'))
from public.settings as season
where season.key = 'advent'
  and cursor_state.key in ('advent_push_morning', 'advent_push_evening')
  and jsonb_typeof(cursor_state.value) = 'object'
  and not (cursor_state.value ? 'season');

create function public.advent_push_compare_and_set(p_type text, p_previous jsonb, p_next jsonb)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  state_key text;
begin
  if p_type is null or p_type not in ('morning', 'evening') or p_next is null then
    return false;
  end if;
  state_key := 'advent_push_' || p_type;
  if p_previous is null then
    insert into public.settings (key, value, updated_at)
    values (state_key, p_next, now()) on conflict (key) do nothing;
  else
    update public.settings set value = p_next, updated_at = now()
    where key = state_key and value = p_previous;
  end if;
  return found;
end;
$$;
revoke all on function public.advent_push_compare_and_set(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.advent_push_compare_and_set(text, jsonb, jsonb) to service_role;
