-- Disabled on migration. Permanent previews are a separate, explicit operator action.
create table public.og_birthday_campaign (
 id boolean primary key default true check (id),
 enabled boolean not null default false,
 starts_at timestamptz,
 ends_at timestamptz,
 discount_until timestamptz,
 check (not enabled or (starts_at is not null and ends_at is not null)),
 check (starts_at < ends_at),
 check (discount_until is null or discount_until > ends_at)
);
insert into public.og_birthday_campaign default values;
insert into public.settings(key,value) values('schema:og-birthday-campaign-v1','true'::jsonb)
on conflict(key) do nothing;

create table public.og_birthday_courses (
 course_id bigint primary key references public.courses(id) on delete cascade,
 first_lesson_id bigint not null,
 second_lesson_id bigint not null,
 check (first_lesson_id <> second_lesson_id)
);
alter table public.og_birthday_campaign enable row level security;
alter table public.og_birthday_courses enable row level security;
revoke all on public.og_birthday_campaign,public.og_birthday_courses from public,anon,authenticated;
grant select,insert,update,delete on public.og_birthday_campaign,public.og_birthday_courses to service_role;

-- Refuse the wrong cardinality, unsupported courses or a stale first-two lesson manifest.
-- This never lowers another preview flag, touches progress or grants full ownership.
create function public.og_birthday_intro_plan(p_manifest jsonb) returns void
language plpgsql set search_path=public as $$
declare c record; ids bigint[];
begin
 if jsonb_typeof(p_manifest) is distinct from 'array' then raise exception 'birthday_manifest'; end if;
 if jsonb_array_length(p_manifest) <> 7 or (select count(distinct (v->>'course_id')::bigint) from jsonb_array_elements(p_manifest) v) <> 7
   then raise exception 'birthday_manifest'; end if;
 perform 1 from og_birthday_campaign where id for update;
 if (select enabled from og_birthday_campaign where id) then raise exception 'birthday_already_enabled'; end if;
 for c in select * from jsonb_to_recordset(p_manifest) as t(course_id bigint, first_lesson_id bigint, second_lesson_id bigint) loop
  if not exists(select 1 from courses where id=c.course_id and published) then raise exception 'birthday_course_missing'; end if;
  select array_agg(id order by position,id) into ids from (
    select id,position from lessons where course_id=c.course_id and published and kind='lesson' order by position,id limit 2
  ) first_two;
  if ids is distinct from array[c.first_lesson_id,c.second_lesson_id] then raise exception 'birthday_preview_stale'; end if;
 end loop;
 delete from og_birthday_courses;
 insert into og_birthday_courses(course_id,first_lesson_id,second_lesson_id)
 select * from jsonb_to_recordset(p_manifest) as t(course_id bigint, first_lesson_id bigint, second_lesson_id bigint);
 update lessons set free_preview=true where id in (
   select first_lesson_id from og_birthday_courses union select second_lesson_id from og_birthday_courses
 ) and not free_preview;
end $$;

-- Exactly the same clock and scope feed the catalog and both checkout steps.
create function public.og_birthday_offer(p_user bigint,p_course bigint,p_at timestamptz) returns jsonb
language sql stable set search_path=public as $$
 with offer as (
  select c.id,c.price_stars,b.starts_at,b.ends_at,b.discount_until,
   p_at>=b.starts_at and p_at<b.ends_at as free_now,
   p_at>=b.ends_at and p_at<b.discount_until and c.price_stars>0 and exists (
    select 1 from progress p join lessons l on l.id=p.lesson_id
    where p.user_id=p_user and p.completed_at>=b.starts_at and p.completed_at<b.ends_at
      and l.course_id=c.id and l.kind='lesson' and l.published and l.id<>s.first_lesson_id
   ) as qualifies
  from og_birthday_campaign b cross join og_birthday_courses s join courses c on c.id=s.course_id
  where b.id and b.enabled and c.published and c.id=p_course and (select count(*) from og_birthday_courses)=7
 )
 select jsonb_build_object(
  'course_id',id, 'free_now',free_now, 'server_now',p_at,
  'regular_stars',price_stars,
  'stars',case when qualifies then greatest(1,price_stars*29/100) else price_stars end,
  'discount_percent',case when qualifies and price_stars>1 then 71 end,
  'next_at',case when p_at<starts_at then starts_at when free_now then ends_at when qualifies then discount_until end
 ) from offer
$$;

create function public.og_birthday_offers(p_user bigint) returns jsonb
language sql stable set search_path=public as $$
 select coalesce(jsonb_agg(o.offer) filter(where o.offer is not null),'[]'::jsonb)
 from og_birthday_courses c cross join lateral (select og_birthday_offer(p_user,c.course_id,statement_timestamp()) as offer) o
$$;

create function public.og_birthday_open(p_course bigint) returns boolean
language sql stable set search_path=public as $$
 select exists(
  select 1 from og_birthday_campaign b cross join og_birthday_courses s join courses c on c.id=s.course_id
  where b.id and b.enabled and c.published and c.id=p_course and (select count(*) from og_birthday_courses)=7
    and statement_timestamp()>=b.starts_at and statement_timestamp()<b.ends_at
 )
$$;

create or replace function public.course_purchase_intent(p_user bigint,p_course bigint) returns jsonb
language plpgsql set search_path=public as $$
declare c courses; i course_purchase_intents; offer jsonb; amount integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user::text||':'||p_course::text,0));
 select * into strict c from courses where id=p_course;
 if not c.published or c.price_stars<=0 then raise exception 'not_for_sale'; end if;
 offer:=og_birthday_offer(p_user,p_course,clock_timestamp());
 if coalesce((offer->>'free_now')::boolean,false) or exists(select 1 from course_access where user_id=p_user and course_id=p_course)
 then raise exception 'already_open'; end if;
 amount:=coalesce((offer->>'stars')::integer,c.price_stars);
 select * into i from course_purchase_intents where user_id=p_user and course_id=p_course and fulfilled_charge is null and expires_at>now() and stars=amount order by created_at desc limit 1;
 if not found then insert into course_purchase_intents(user_id,course_id,stars) values(p_user,p_course,amount) returning * into i; end if;
 return jsonb_build_object('payload','purchase:'||i.id,'stars',i.stars,'link',i.link);
end $$;

create function public.course_purchase_intent_quoted(p_user bigint,p_course bigint,p_expected integer)
returns jsonb language plpgsql set search_path=public as $$
declare i jsonb;
begin
 i:=course_purchase_intent(p_user,p_course);
 if (i->>'stars')::integer is distinct from p_expected then raise exception 'course_quote_changed'; end if;
 return i;
end $$;

create or replace function public.check_course_checkout(p_user bigint,p_payload text,p_stars integer,p_query text)
returns boolean language plpgsql set search_path=public as $$
declare cid bigint;c courses;i course_purchase_intents;offer jsonb;
begin
 if p_payload ~ '^course:[0-9]+:[0-9]+$' then
  if split_part(p_payload,':',3)::bigint<>p_user then return false;end if;
  cid:=split_part(p_payload,':',2)::bigint;
 else select course_id into cid from course_purchase_intents where user_id=p_user and 'purchase:'||id=p_payload;
 end if;
 if cid is null then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text||':'||cid::text,0));
 select * into c from courses where id=cid;
 if not found or not c.published or c.price_stars<=0 or exists(select 1 from course_access where user_id=p_user and course_id=cid) then return false;end if;
 if exists(select 1 from course_purchase_intents where user_id=p_user and course_id=cid and checkout_until>now() and checkout_query is distinct from p_query) then return false;end if;
 if p_payload like 'purchase:%' then
  select * into i from course_purchase_intents where user_id=p_user and 'purchase:'||id=p_payload for update;
  if not found or i.fulfilled_charge is not null or i.stars<>p_stars then return false;end if;
 else
  select * into i from course_purchase_intents where user_id=p_user and course_id=cid and checkout_query=p_query limit 1;
 end if;
 -- Re-acknowledge precisely the same previously reserved query, not a new one across a boundary.
 if i.id is not null and i.stars=p_stars and i.checkout_query=p_query and i.checkout_until>now() and i.fulfilled_charge is null then return true; end if;
 offer:=og_birthday_offer(p_user,cid,clock_timestamp());
 if coalesce((offer->>'free_now')::boolean,false) or coalesce((offer->>'stars')::integer,c.price_stars)<>p_stars then return false; end if;
 if p_payload like 'purchase:%' then
  if i.expires_at<=now() then return false;end if;
 elsif i.id is null then
  insert into course_purchase_intents(user_id,course_id,stars) values(p_user,cid,p_stars) returning * into i;
 else
  if i.stars<>p_stars or i.fulfilled_charge is not null then return false;end if;
 end if;
 update course_purchase_intents set checkout_query=p_query,checkout_until=now()+interval '10 minutes' where id=i.id;
 return true;
end $$;
revoke all on function public.og_birthday_intro_plan(jsonb),public.og_birthday_offer(bigint,bigint,timestamptz),
 public.og_birthday_offers(bigint),public.og_birthday_open(bigint),public.course_purchase_intent_quoted(bigint,bigint,integer) from public,anon,authenticated;
grant execute on function public.og_birthday_intro_plan(jsonb),public.og_birthday_offer(bigint,bigint,timestamptz),
 public.og_birthday_offers(bigint),public.og_birthday_open(bigint),public.course_purchase_intent_quoted(bigint,bigint,integer) to service_role;
