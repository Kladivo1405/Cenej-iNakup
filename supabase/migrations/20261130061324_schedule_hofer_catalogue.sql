begin;

create function cenik.zazeni_uvoz_hofer() returns bigint
language sql security invoker set search_path = ''
as $$
  select net.http_post(
    url := project_url || '/functions/v1/search-prices',
    body := jsonb_build_object('action', 'import-hofer-catalogue', 'token', token),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', gateway_jwt, 'Authorization', 'Bearer ' || gateway_jwt),
    timeout_milliseconds := 120000
  )
  from cenik.lidl_import_job
  where project_url is not null and gateway_jwt is not null;
$$;
revoke all on function cenik.zazeni_uvoz_hofer() from public, anon, authenticated, service_role;

select cron.schedule('retailer-catalogue-hofer', '25 5,13 * * *', 'select cenik.zazeni_uvoz_hofer()');

commit;
