-- Aggregate in PostgreSQL so PostgREST row limits cannot truncate dashboard counts.
create function public.og_admin_course_students()
returns jsonb
language sql stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(course_id, students), '{}'::jsonb)
  from (
    select course_id, count(*) as students
    from public.course_access
    group by course_id
  ) totals;
$$;

create function public.og_admin_advent_activity(p_season text)
returns jsonb
language sql stable
set search_path = ''
as $$
  with ticket_counts as (
    select source,
      count(*) filter (where revoked_at is null) as earned,
      count(*) filter (where revoked_at is null and used_at is not null) as used,
      count(*) filter (where revoked_at is not null) as revoked
    from public.advent_tickets where season = p_season group by source
  ), catchup_events as (
    select user_id, props from public.events where name = 'catchup'
  ), catchup_tries as (
    select props->>'method' as method, count(*) as tries
    from catchup_events
    where props->>'step' = 'try' and jsonb_typeof(props->'method') = 'string'
    group by props->>'method'
  ), season_rewards as (
    select id, title, emoji, mode, stock, day_from, day_to, drawn_at
    from public.advent_rewards where season = p_season
  ), code_counts as (
    select c.reward_id, count(*) as issued, count(*) filter (where c.status = 'redeemed') as redeemed
    from public.reward_codes c join season_rewards r on r.id = c.reward_id
    group by c.reward_id
  )
  select jsonb_build_object(
    'catchup', jsonb_build_object(
      'sheet_users', (select count(distinct user_id) from catchup_events where props->>'step' = 'open'),
      'tries', coalesce((select jsonb_object_agg(method, tries) from catchup_tries), '{}'::jsonb),
      'sources', coalesce((select jsonb_object_agg(source, to_jsonb(t) - 'source') from ticket_counts t), '{}'::jsonb)
    ),
    'rewards', coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object(
        'issued', coalesce(c.issued, 0), 'redeemed', coalesce(c.redeemed, 0)
      ) order by r.id)
      from season_rewards r left join code_counts c on c.reward_id = r.id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.og_admin_course_students(), public.og_admin_advent_activity(text) from public, anon, authenticated;
grant execute on function public.og_admin_course_students(), public.og_admin_advent_activity(text) to service_role;
