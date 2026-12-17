CREATE OR REPLACE FUNCTION public.listk_deals(shop text)
 RETURNS TABLE(product text, pack text, price numeric, starts date, ends date, kind text, terms text, minimum integer, link text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select distinct on (product_name,packaging,price_kind,valid_from,valid_until)
 product_name,packaging,price_eur,valid_from,valid_until,price_kind,conditions,minimum_quantity,source_url
 from public.product_offers where retailer_id=shop and source_kind in ('website','catalogue')
 and valid_until >= (now() at time zone 'Europe/Ljubljana')::date and valid_from is not null
 and (price_role='promotion' or price_kind='loyalty' or regular_price_eur>price_eur)
 order by product_name,packaging,price_kind,valid_from,valid_until,
 case when retailer_id='spar' and conditions='SPAR Online · preveri pogoje kartice in poslovalnice' then 1 else 0 end,
 checked_at desc limit 1000;
$function$
;
