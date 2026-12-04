create or replace function public.list_manual_prices(names text[]) returns table(product_name text, retailer_id text, packaging text, price_eur numeric, observed_on date)
language sql stable security definer set search_path='' as $$
 with terms as (select distinct public.notebook_search_text(n) as term from unnest(names) n
   where cardinality(names) between 1 and 100)
 select distinct on (p.retailer_id,lower(p.product_name),p.packaging)
   p.product_name,p.retailer_id,p.packaging,p.price_eur,p.observed_on
 from public.personal_product_prices p
 where (p.source_kind='receipt' or exists(select from shopping_private.price_admin a where a.user_id=p.user_id))
 and (public.notebook_search_text(p.product_name) in (select term from terms)
   or (exists(select from terms where term in ('gres','griz','psenicni zdrob','zdrob psenicni'))
     and public.notebook_search_text(p.product_name) ~ '^(psenicni zdrob|zdrob psenicni|gres|griz)( |$)'
     and public.notebook_search_text(p.product_name) !~ '(^| )(koruzn|rizev|pirin|ajdov|ovsen)'))
 order by p.retailer_id,lower(p.product_name),p.packaging,p.observed_on desc,p.created_at desc,p.id desc
$$;
