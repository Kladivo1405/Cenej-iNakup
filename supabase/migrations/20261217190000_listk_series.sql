-- Historical comparisons expose only public, unconditional shop observations.
create or replace function public.listk_series(words text[], purchased date default null)
returns table(term text, shop text, product text, maker text, pack text, variant text, day date, price numeric)
language sql stable security definer set search_path='' set statement_timeout='8s' as $$
 with terms as materialized (
   select distinct public.notebook_search_text(t) as word from unnest(words[1:12]) t
   where length(public.notebook_search_text(t)) between 3 and 48
 ), products as materialized (
   select distinct word, o.retailer_id, o.product_name
   from terms cross join lateral (
     select ponudba from cenik.iskalni_indeks where naziv like '%'||word||'%'
     order by zajeto desc limit 160
   ) i join public.product_offers o on o.id=i.ponudba
 ), observations as (
   select p.word,o.retailer_id,o.product_name,coalesce(o.brand,'') brand,coalesce(o.packaging,'') packaging,
     coalesce(o.product_variant,'') product_variant,
     coalesce(purchased,(o.checked_at at time zone 'Europe/Ljubljana')::date) d,o.price_eur,o.checked_at,o.valid_from,o.valid_until
   from products p join public.product_offers o on o.retailer_id=p.retailer_id and o.product_name=p.product_name
   where o.source_kind in ('website','catalogue') and o.price_kind='public' and o.price_eur>0
     and coalesce(o.minimum_quantity,1)=1 and nullif(trim(o.conditions),'') is null
     and (purchased is null or purchased<=(now() at time zone 'Europe/Ljubljana')::date)
     and (case when purchased is null then o.checked_at>=now()-interval '90 days'
       else (o.checked_at at time zone 'Europe/Ljubljana')::date=purchased
         or purchased between o.valid_from and o.valid_until end)
 )
 select distinct on (word,retailer_id,product_name,brand,packaging,product_variant,d)
   word,retailer_id,product_name,brand,packaging,product_variant,d,price_eur
 from observations x where (valid_from is null or valid_from<=d) and (valid_until is null or valid_until>=d)
 order by word,retailer_id,product_name,brand,packaging,product_variant,d,checked_at desc,price_eur limit 12000
$$;
revoke all on function public.listk_series(text[],date) from public;
grant execute on function public.listk_series(text[],date) to anon,authenticated;
