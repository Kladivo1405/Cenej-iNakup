insert into cenik.iskalni_indeks as i
select md5(jsonb_build_array(o.retailer_id,o.product_name,o.brand,o.packaging,o.product_variant,o.valid_from)::text)::uuid,
o.id,o.retailer_id,public.notebook_search_text(o.product_name||' '||coalesce(o.brand,'')),o.checked_at,o.valid_from
from (
 select distinct on (retailer_id,product_name,brand,packaging,product_variant,valid_from)
 retailer_id,product_name,brand,packaging,product_variant,valid_from,checked_at,id
 from public.product_offers where price_kind='public' and source_kind in ('website','catalogue')
 and (price_status<>'upcoming' or valid_from is not null)
 order by retailer_id,product_name,brand,packaging,product_variant,valid_from,checked_at desc,id desc
) o order by 1
on conflict (kljuc) do update set ponudba=excluded.ponudba,zajeto=excluded.zajeto
where (excluded.zajeto,excluded.ponudba)>(i.zajeto,i.ponudba);
