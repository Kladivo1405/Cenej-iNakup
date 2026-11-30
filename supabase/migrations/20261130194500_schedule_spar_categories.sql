begin;

create function cenik.zazeni_uvoz_spar() returns bigint
language sql security invoker set search_path = ''
as $$
  select net.http_post(
    url := project_url || '/functions/v1/search-prices',
    body := jsonb_build_object('action', 'import-spar-category', 'token', token),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', gateway_jwt, 'Authorization', 'Bearer ' || gateway_jwt),
    timeout_milliseconds := 120000
  )
  from cenik.lidl_import_job
  where project_url is not null and gateway_jwt is not null;
$$;
revoke all on function cenik.zazeni_uvoz_spar() from public, anon, authenticated, service_role;

select cron.schedule('retailer-category-spar', '*/5 * * * *', 'select cenik.zazeni_uvoz_spar()');

commit;
