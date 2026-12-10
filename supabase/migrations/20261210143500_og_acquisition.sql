-- P0-05. First touch and the steps before the subscription lock, kept outside public.events.
-- Only additions: three tables, four functions and a new version of discovery_summary.
-- Stored: a platform tag (ig, fb, tg, ta, me, yt, tt or unknown), a campaign code from ad_links and the route
-- without people (the Edge removes _r<id> and _st<id>). Never IP, user agent, raw UTM or the raw start parameter.
-- prune_old_events deletes only from public.events: these tables keep the first touch for cohorts and LTV.

create table public.acquisition (
  user_id bigint primary key references public.users(id) on delete cascade,
  first_tag text check (first_tag ~ '^[a-z0-9]{1,7}$'),
  first_code text check (first_code ~ '^[a-z0-9]{4,6}$'),
  first_route text check (first_route ~ '^[A-Za-z0-9_-]{0,64}$'),
  first_seen_at timestamptz not null default now(),
  gate_seen_at timestamptz,
  subscribed_at timestamptz
);
comment on table public.acquisition is 'First touch of a Mini App user. Written once when the users row is created; later boots never overwrite it.';

-- The bot sees START before the users row exists, so there is no foreign key here.
create table public.bot_contacts (
  user_id bigint primary key check (user_id > 0),
  first_tag text check (first_tag ~ '^[a-z0-9]{1,7}$'),
  first_code text check (first_code ~ '^[a-z0-9]{4,6}$'),
  route_kind text check (route_kind ~ '^[a-z]{1,20}$'),
  started_at timestamptz not null default now(),
  last_start_at timestamptz not null default now(),
  starts integer not null default 1 check (starts >= 1)
);
comment on table public.bot_contacts is 'People who pressed START in the bot, with the first tag and code. starts counts every /start.';

-- Registry of campaign codes. A short code in the link stands for the whole campaign, ad set and creative.
create table public.ad_links (
  code text primary key check (code ~ '^[a-z0-9]{4,6}$'),
  channel text not null check (channel in ('meta_ig', 'meta_fb', 'tg_ads', 'tg_post', 'yt', 'tt', 'partner', 'organic')),
  campaign text check (char_length(campaign) <= 100),
  adset text check (char_length(adset) <= 100),
  creative text check (char_length(creative) <= 100),
  route text not null default '' check (route ~ '^[A-Za-z0-9_-]{0,64}$'),
  landing text check (landing ~ '^/[a-z0-9/-]{0,100}$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.ad_links is 'Campaign codes for the _k<code> suffix and ?k= on landing pages. Filled by the owner.';

alter table public.acquisition enable row level security;
alter table public.bot_contacts enable row level security;
alter table public.ad_links enable row level security;
revoke all on public.acquisition, public.bot_contacts, public.ad_links from public, anon, authenticated;
grant select, insert, update, delete on public.acquisition, public.bot_contacts, public.ad_links to service_role;

-- Called once when the Edge creates the users row. A person who pressed START and then opened the app
-- from the menu button brings no tag: the first touch then comes from the bot contact.
create function public.og_acquisition_first_touch(p_user bigint, p_tag text, p_code text, p_route text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_tag text := p_tag;
  v_code text := p_code;
begin
  if v_tag is null and v_code is null then
    select c.first_tag, c.first_code into v_tag, v_code from public.bot_contacts c where c.user_id = p_user;
  end if;
  insert into public.acquisition (user_id, first_tag, first_code, first_route)
  values (p_user, v_tag, v_code, p_route)
  on conflict (user_id) do nothing;
  return found;
end;
$$;

-- /start in the bot: the first tag, code and route kind stay, every start is counted.
create function public.og_bot_start(p_user bigint, p_tag text, p_code text, p_route_kind text)
returns integer
language sql
set search_path = ''
as $$
  insert into public.bot_contacts as c (user_id, first_tag, first_code, route_kind)
  values (p_user, p_tag, p_code, p_route_kind)
  on conflict (user_id) do update set last_start_at = now(), starts = c.starts + 1
  returning c.starts;
$$;

-- The lock screen: at most one gate event per person per day, whatever the number of checks.
create function public.og_gate_seen(p_user bigint, p_tag text, p_code text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('og_gate_seen'), hashtext(p_user::text));
  if exists (
    select 1 from public.events e
    where e.user_id = p_user and e.name = 'gate' and e.created_at > now() - interval '1 day'
  ) then
    return false;
  end if;
  insert into public.events (user_id, name, props) values (p_user, 'gate', jsonb_build_object('tag', p_tag, 'code', p_code));
  update public.acquisition set gate_seen_at = now() where user_id = p_user and gate_seen_at is null;
  return true;
end;
$$;

-- The first open after the lock: subscribed_at for everyone, gate_pass only for those who saw the lock.
create function public.og_gate_pass(p_user bigint, p_tag text, p_code text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_gate timestamptz;
begin
  update public.acquisition set subscribed_at = now()
  where user_id = p_user and subscribed_at is null
  returning gate_seen_at into v_gate;
  if not found or v_gate is null then
    return false;
  end if;
  insert into public.events (user_id, name, props) values (p_user, 'gate_pass', jsonb_build_object('tag', p_tag, 'code', p_code));
  return true;
end;
$$;

revoke all on function public.og_acquisition_first_touch(bigint, text, text, text), public.og_bot_start(bigint, text, text, text),
  public.og_gate_seen(bigint, text, text), public.og_gate_pass(bigint, text, text) from public, anon, authenticated;
grant execute on function public.og_acquisition_first_touch(bigint, text, text, text), public.og_bot_start(bigint, text, text, text),
  public.og_gate_seen(bigint, text, text), public.og_gate_pass(bigint, text, text) to service_role;

-- Activation counts the finished warmup as well as a tried guide. Everything else is unchanged.
create or replace function public.discovery_summary(p_now timestamptz default now())
returns jsonb language sql stable set search_path = '' as $$
with
 cfg as (select p_now as t, coalesce((select (value #>> '{}')::timestamptz from public.settings where key='discovery_measurement_started_at'),p_now) as started),
 ev as (select e.* from public.events e,cfg where e.created_at>=cfg.started and e.created_at<cfg.t and e.name in ('guide_open','guide_copy','guide_try','guide_feedback','lesson_open','discovery_open','course_view','course_preview','checkout_start','checkout_result','warmup_finish')),
 reads as (
  select e.user_id,e.created_at from ev e where e.name='guide_open'
  union all
  select e.user_id,e.created_at from ev e join public.lessons l on l.id=e.lesson_id
   where e.name='lesson_open' and l.kind='lesson' and l.course_id is null
 ),
 tries as (select user_id,min(created_at) as first_at from ev where name='guide_try' group by user_id having min(created_at)>=(select t-interval '30 days' from cfg)),
 fresh as (select u.id,u.created_at from public.users u,cfg where u.created_at>=greatest(cfg.started,cfg.t-interval '30 days') and u.created_at<cfg.t),
 recent as (select e.* from ev e,cfg where e.created_at>=cfg.t-interval '30 days'),
 feedback as (select distinct on(user_id,props->>'guide_id') user_id,props from recent where name='guide_feedback' order by user_id,props->>'guide_id',created_at desc,id desc),
 weekly as (select r.user_id,count(distinct (r.created_at at time zone 'UTC')::date) as days from reads r,cfg where r.created_at>=cfg.t-interval '7 days' group by r.user_id),
 guides as (select e.props->>'guide_id' as id,
  count(distinct e.user_id) filter(where e.name='guide_open') as opened,
  count(distinct e.user_id) filter(where e.name='guide_copy') as copied,
  count(distinct e.user_id) filter(where e.name='guide_try') as tried
  from recent e where e.name in ('guide_open','guide_copy','guide_try') group by e.props->>'guide_id'),
 entry as (select distinct on(e.user_id) e.user_id,e.props->>'source' as source from ev e join fresh f on f.id=e.user_id where e.name='discovery_open' order by e.user_id,e.created_at,e.id),
 course_events as (select e.*, (e.props->>'course_id')::bigint as course_id from recent e where e.name in ('course_view','course_preview','checkout_start','checkout_result') and e.props->>'course_id' ~ '^[0-9]{1,15}$'),
 checkouts as (select user_id,course_id,min(created_at) as first_at from course_events where name='checkout_start' group by user_id,course_id),
 purchases as (select p.* from public.payments p,cfg where p.created_at>=cfg.t-interval '30 days' and p.created_at<cfg.t and p.course_id is not null),
 course_stats as (select c.id,c.title,
  (select count(distinct user_id) from course_events e where e.course_id=c.id and e.name='course_view') as viewed,
  (select count(distinct user_id) from course_events e where e.course_id=c.id and e.name='course_preview') as previewed,
  (select count(*) from checkouts x where x.course_id=c.id) as checkout_users,
  (select count(*) from checkouts x,cfg where x.course_id=c.id and x.first_at<=cfg.t-interval '7 days') as mature_checkout_users,
  (select count(*) from checkouts x,cfg where x.course_id=c.id and x.first_at<=cfg.t-interval '7 days' and exists(select 1 from purchases p where p.course_id=x.course_id and p.user_id=x.user_id and p.created_at>=x.first_at and p.created_at<x.first_at+interval '7 days' and p.refunded_at is null and not p.refund_pending)) as converted,
  (select count(distinct user_id) from purchases p where p.course_id=c.id and p.refunded_at is null and not p.refund_pending) as buyers,
  (select count(*) from purchases p where p.course_id=c.id and p.refunded_at is null and not p.refund_pending) as purchases,
  (select coalesce(sum(stars),0) from purchases p where p.course_id=c.id and p.refunded_at is null and not p.refund_pending) as stars,
  (select count(*) from purchases p where p.course_id=c.id and p.refunded_at is not null) as refunded,
  (select coalesce(sum(stars),0) from purchases p where p.course_id=c.id and p.refunded_at is not null) as refunded_stars,
  (select count(*) from purchases p where p.course_id=c.id and p.refund_pending and p.refunded_at is null) as refund_pending
 from public.courses c where c.published or exists(select 1 from purchases p where p.course_id=c.id))
select jsonb_build_object(
 'available',true,'as_of',cfg.t,'started_at',cfg.started,'window_days',30,
 'activation',jsonb_build_object(
  'eligible',(select count(*) from fresh f where f.created_at<=cfg.t-interval '7 days'),
  'attempted',(select count(*) from fresh f where f.created_at<=cfg.t-interval '7 days' and exists(select 1 from ev e where e.user_id=f.id and e.name in ('guide_try','warmup_finish') and e.created_at>=f.created_at and e.created_at<f.created_at+interval '7 days')),
  'waiting',(select count(*) from fresh f where f.created_at>cfg.t-interval '7 days')),
 'return14',jsonb_build_object(
  'eligible',(select count(*) from tries x where x.first_at<=cfg.t-interval '14 days'),
  'returned',(select count(*) from tries x where x.first_at<=cfg.t-interval '14 days' and exists(select 1 from reads r where r.user_id=x.user_id and r.created_at>=x.first_at+interval '7 days' and r.created_at<x.first_at+interval '14 days')),
  'waiting',(select count(*) from tries x where x.first_at>cfg.t-interval '14 days')),
 'repeat7',jsonb_build_object('readers',(select count(*) from weekly),'repeated',(select count(*) from weekly where days>=2)),
 'feedback',jsonb_build_object('positive',(select count(*) from feedback where props->'useful'='true'::jsonb),'responses',(select count(*) from feedback)),
 'guides',(select coalesce(jsonb_agg(to_jsonb(g) order by g.opened desc,g.id),'[]'::jsonb) from guides g),
 'sources',(select coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) from (select coalesce(source,'direct') as source,count(*) as users from entry group by source) s),
 'courses',(select coalesce(jsonb_agg(to_jsonb(c) order by c.viewed desc,c.id),'[]'::jsonb) from course_stats c)
) from cfg;
$$;
revoke execute on function public.discovery_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.discovery_summary(timestamptz) to service_role;

-- The Edge writes the new tables only when this marker exists, so an Edge released before the migration keeps the old behaviour.
insert into public.settings (key, value) values ('schema:og-acquisition-v1', 'true'::jsonb) on conflict (key) do nothing;
