begin;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table cenik.lidl_import_job (
  singleton boolean primary key default true check (singleton),
  token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  project_url text check (project_url ~ '^https://[a-z0-9-]+\.supabase\.co$'),
  gateway_jwt text
);
insert into cenik.lidl_import_job default values;
alter table cenik.lidl_import_job enable row level security;
revoke all on table cenik.lidl_import_job from public, anon, authenticated, service_role;
grant usage on schema cenik to service_role;
grant select (token) on table cenik.lidl_import_job to service_role;

create function public.catalogue_import_authorized(p_token text)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select p_token is not null and exists (
    select 1 from cenik.lidl_import_job where token = p_token
  );
$$;
revoke all on function public.catalogue_import_authorized(text) from public, anon, authenticated;
grant execute on function public.catalogue_import_authorized(text) to service_role;

create function cenik.zazeni_uvoz_lidl() returns bigint
language sql security invoker set search_path = ''
as $$
  select net.http_post(
    url := project_url || '/functions/v1/search-prices',
    body := jsonb_build_object('action', 'import-lidl-catalogue', 'token', token),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', gateway_jwt, 'Authorization', 'Bearer ' || gateway_jwt),
    timeout_milliseconds := 120000
  )
  from cenik.lidl_import_job
  where project_url is not null and gateway_jwt is not null;
$$;
revoke all on function cenik.zazeni_uvoz_lidl() from public, anon, authenticated, service_role;

select cron.schedule('retailer-catalogue-lidl', '15 5,13 * * *', 'select cenik.zazeni_uvoz_lidl()');

commit;
