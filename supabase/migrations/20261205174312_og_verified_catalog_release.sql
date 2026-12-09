-- Check the deployed corpus against the actual editorial receipt, without importing lesson data.
create function public.og_catalog_release_verified()
returns jsonb
language sql stable
set search_path = ''
as $$
  with receipt as (
    select value
    from public.settings
    where key = 'content_revision:og-catalog-desktop-motion-2026-12-01'
  ), lesson_checks as (
    select l.published and c.published and md5(l.body) = item.value as matches
    from receipt
    cross join lateral jsonb_each_text(
      case when jsonb_typeof(receipt.value->'lessons') = 'object' then receipt.value->'lessons' else '{}'::jsonb end
    ) item
    left join public.lessons l on l.id = case when item.key ~ '^[1-9][0-9]{0,17}$' then item.key::bigint end
    left join public.courses c on c.id = l.course_id
  ), description_checks as (
    select c.published and md5(c.description) = item.value as matches
    from receipt
    cross join lateral jsonb_each_text(
      case when jsonb_typeof(receipt.value->'descriptions') = 'object' then receipt.value->'descriptions' else '{}'::jsonb end
    ) item
    left join public.courses c on c.id = case when item.key ~ '^[1-9][0-9]{0,17}$' then item.key::bigint end
  )
  select jsonb_build_object(
    'receipt_present', exists (select 1 from receipt),
    'verified',
      (select count(*) = 43 and count(*) filter (where matches) = 43 from lesson_checks)
      and
      (select count(*) = 5 and count(*) filter (where matches) = 5 from description_checks)
  );
$$;

revoke all on function public.og_catalog_release_verified() from public, anon, authenticated;
grant execute on function public.og_catalog_release_verified() to service_role;
