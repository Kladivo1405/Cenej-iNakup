analyze cenik.iskalni_indeks;
CREATE OR REPLACE FUNCTION public.retailer_archive_candidates(p_search text)
 RETURNS TABLE(retailer_id text, product_name text, brand text, packaging text, price_eur numeric, price_kind text, price_status text, valid_from date, valid_until date, recorded_at timestamp with time zone, source_url text, image_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with candidates as materialized (
    select ponudba from (
      select ponudba,row_number() over(partition by trgovec order by zajeto desc,naziv,ponudba) as rn
      from cenik.iskalni_indeks
      where length(p_search) between 2 and 100
        and (od is null or od <= (now() at time zone 'Europe/Ljubljana')::date)
        and naziv like '%' || public.notebook_search_text(p_search) || '%'
    ) matches where rn<=100
  ), latest as (
    select distinct on (o.retailer_id, o.product_name, o.brand, o.packaging, o.product_variant)
      o.retailer_id, o.product_name, o.brand, o.packaging, o.price_eur, o.price_kind, o.price_status,
      o.valid_from, o.valid_until, o.checked_at, coalesce(o.product_url,o.source_url) as url, o.image_url
    from candidates c join public.product_offers o on o.id=c.ponudba
    where length(p_search) between 2 and 100 and o.source_kind in ('website','catalogue')
      and o.price_kind='public' and (o.valid_from is null or o.valid_from <= (now() at time zone 'Europe/Ljubljana')::date)
      and (o.price_status <> 'upcoming' or o.valid_from is not null)
      and public.notebook_search_text(o.product_name || ' ' || coalesce(o.brand,'')) like '%' || public.notebook_search_text(p_search) || '%'
    order by o.retailer_id,o.product_name,o.brand,o.packaging,o.product_variant,o.checked_at desc,o.id desc
  ), ranked as (
    select latest.*,row_number() over(partition by latest.retailer_id order by checked_at desc,latest.product_name,latest.packaging) as position
    from latest
  )
  select ranked.retailer_id,ranked.product_name,ranked.brand,ranked.packaging,ranked.price_eur,ranked.price_kind,ranked.price_status,
    ranked.valid_from,ranked.valid_until,ranked.checked_at,ranked.url,ranked.image_url
  from ranked where position<=60 order by ranked.retailer_id,position;
$function$
;
revoke all on function public.retailer_archive_candidates(text) from public,anon,authenticated;
grant execute on function public.retailer_archive_candidates(text) to service_role;
