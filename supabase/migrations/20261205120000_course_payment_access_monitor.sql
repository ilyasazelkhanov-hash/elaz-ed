-- Diagnostics only. Never modifies the payment ledger, refunds or entitlement records.
-- Run the scan from a trusted cron only after staging validation.
create table public.course_payment_receipts (
  charge_id text not null check (length(charge_id) between 1 and 256),
  event text not null check (event in ('paid', 'refunded')),
  observed_at timestamptz not null default now(),
  primary key (charge_id, event)
);

create table public.course_payment_access_incidents (
  id bigint generated always as identity primary key,
  charge_id text not null,
  reason text not null check (reason in ('missing_payment_record', 'missing_course_access')),
  opened_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index course_payment_access_one_open
  on public.course_payment_access_incidents(charge_id) where resolved_at is null;

alter table public.course_payment_receipts enable row level security;
alter table public.course_payment_access_incidents enable row level security;
revoke all on public.course_payment_receipts, public.course_payment_access_incidents from public, anon, authenticated;
revoke all on sequence public.course_payment_access_incidents_id_seq from public, anon, authenticated;
grant select on public.course_payment_receipts, public.course_payment_access_incidents to service_role;

create function public.record_course_payment_receipt(p_charge text, p_event text)
returns void language sql security definer set search_path = '' as $$
  insert into public.course_payment_receipts(charge_id, event)
  values(p_charge, p_event) on conflict (charge_id, event) do nothing;
$$;

create function public.scan_course_payment_access()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  -- Serialize concurrent scans; no locking of financial/entitlement rows.
  perform pg_advisory_xact_lock(hashtextextended('course_payment_access_monitor_v1', 0));
  with candidates as materialized (
    select r.charge_id,'missing_payment_record'::text as reason
    from public.course_payment_receipts r
    where r.event='paid' and r.observed_at <= now()-interval '5 minutes'
      and not exists (select 1 from public.payments p where p.charge_id=r.charge_id)
      and not exists (select 1 from public.course_payment_receipts f where f.charge_id=r.charge_id and f.event='refunded')
    union all
    select p.charge_id,'missing_course_access'::text
    from public.payments p
    where p.purpose='course' and p.stars>0 and p.user_id is not null and p.course_id is not null
      and p.created_at <= now()-interval '5 minutes' and p.refunded_at is null
      -- Pending duplicate refunds never granted access. Pending manual refunds still own it.
      and (not p.refund_pending or exists (
        select 1 from public.payment_refund_jobs j where j.charge_id=p.charge_id and j.reason='manual'
      ))
      and not exists (select 1 from public.course_payment_receipts f where f.charge_id=p.charge_id and f.event='refunded')
      and not exists (select 1 from public.course_access a where a.user_id=p.user_id and a.course_id=p.course_id)
  ), opened as (
    insert into public.course_payment_access_incidents(charge_id,reason)
    select charge_id,reason from candidates
    on conflict (charge_id) where resolved_at is null do nothing
    returning id
  ), resolved as (
    update public.course_payment_access_incidents i set resolved_at=now()
    where i.resolved_at is null and not exists(select 1 from candidates c where c.charge_id=i.charge_id)
    returning id
  )
  select jsonb_build_object('checked_at',now(),'open_count',(select count(*) from candidates),
    'opened',(select count(*) from opened),'resolved',(select count(*) from resolved)) into result;
  return result;
end;
$$;

revoke all on function public.record_course_payment_receipt(text, text), public.scan_course_payment_access() from public, anon, authenticated;
grant execute on function public.record_course_payment_receipt(text, text), public.scan_course_payment_access() to service_role;
