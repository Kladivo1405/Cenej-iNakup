-- Only index public retailer observations. Keep history in product_offers.
create table cenik.iskalni_indeks (
  kljuc uuid primary key, ponudba uuid not null, trgovec text not null,
  naziv text not null, zajeto timestamptz not null, od date
);
alter table cenik.iskalni_indeks enable row level security;
revoke all on cenik.iskalni_indeks from public,anon,authenticated;
create index iskalni_naziv on cenik.iskalni_indeks using gin (naziv extensions.gin_trgm_ops);

create function cenik.indeksiraj_ponudbe() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into cenik.iskalni_indeks as i
  select distinct on (1)
    md5(jsonb_build_array(o.retailer_id,o.product_name,o.brand,o.packaging,o.product_variant,o.valid_from)::text)::uuid,
    o.id,o.retailer_id,public.notebook_search_text(o.product_name||' '||coalesce(o.brand,'')),o.checked_at,o.valid_from
  from nove o
  where o.price_kind='public' and o.source_kind in ('website','catalogue')
    and (o.price_status<>'upcoming' or o.valid_from is not null)
  order by 1,o.checked_at desc,o.id desc
  on conflict (kljuc) do update set ponudba=excluded.ponudba,zajeto=excluded.zajeto
    where (excluded.zajeto,excluded.ponudba)>(i.zajeto,i.ponudba);
  return null;
end
$$;
revoke all on function cenik.indeksiraj_ponudbe() from public,anon,authenticated;
create trigger indeksiraj_cenik after insert on public.product_offers
 referencing new table as nove for each statement execute function cenik.indeksiraj_ponudbe();
