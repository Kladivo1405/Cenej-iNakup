create table cenik.dnevni_uvoz (
  shop text primary key,
  run_date date,
  completed_at timestamptz,
  page integer not null default 1,
  category integer not null default 0,
  request_id bigint,
  requested_at timestamptz,
  next_try timestamptz not null default now(),
  stored integer not null default 0,
  failures integer not null default 0,
  last_error text
);
alter table cenik.dnevni_uvoz enable row level security;
revoke all on cenik.dnevni_uvoz from public, anon, authenticated, service_role;
insert into cenik.dnevni_uvoz(shop) values ('spar'),('mercator'),('tus');

create function cenik.nadaljuj_dnevni_uvoz() returns void
language plpgsql set search_path = '' as $$
declare
  job cenik.dnevni_uvoz;
  cfg cenik.lidl_import_job;
  response net._http_response;
  result jsonb;
  today date := (now() at time zone 'Europe/Ljubljana')::date;
  next_request bigint;
begin
  select * into strict cfg from cenik.lidl_import_job;
  if cfg.project_url is null or cfg.gateway_jwt is null then return; end if;
  for job in select * from cenik.dnevni_uvoz where next_try<=now() order by shop for update skip locked loop
    if job.request_id is not null then
      select * into response from net._http_response where id=job.request_id;
      if not found and job.requested_at>now()-interval '4 minutes' then continue; end if;
      result := null;
      if response.status_code=200 then
        begin result := response.content::jsonb; exception when invalid_text_representation then result := null; end;
      end if;
      if jsonb_typeof(result->'done') is distinct from 'boolean' or jsonb_typeof(result->'page') is distinct from 'number' then
        update cenik.dnevni_uvoz set request_id=null, failures=failures+1,
          next_try=now()+make_interval(mins=>least(30,failures+1)),last_error=coalesce(response.status_code::text,'timeout')
          where shop=job.shop;
        continue;
      end if;
      update cenik.dnevni_uvoz set request_id=null,page=(result->>'page')::integer,
        category=(result->>'category')::integer,stored=stored+(result->>'stored')::integer,failures=0,last_error=null,
        completed_at=case when (result->>'done')::boolean then now() end
        where shop=job.shop returning * into job;
    end if;
    if job.completed_at is not null and job.run_date=today then continue; end if;
    if job.run_date is null or job.completed_at is not null then
      update cenik.dnevni_uvoz set run_date=today,completed_at=null,page=1,category=0,stored=0
        where shop=job.shop returning * into job;
    end if;
    select net.http_post(url:=cfg.project_url||'/functions/v1/search-prices',
      body:=jsonb_build_object('action','daily-shop','token',cfg.token,'cursor',
        jsonb_build_object('shop',job.shop,'page',job.page,'category',job.category)),
      headers:=jsonb_build_object('Content-Type','application/json','apikey',cfg.gateway_jwt,'Authorization','Bearer '||cfg.gateway_jwt),
      timeout_milliseconds:=110000) into next_request;
    update cenik.dnevni_uvoz set request_id=next_request,requested_at=now() where shop=job.shop;
  end loop;
end $$;
revoke all on function cenik.nadaljuj_dnevni_uvoz() from public,anon,authenticated,service_role;
select cron.unschedule('retailer-category-spar');
select cron.schedule('retailer-daily-shop-sync','* * * * *','select cenik.nadaljuj_dnevni_uvoz()');
