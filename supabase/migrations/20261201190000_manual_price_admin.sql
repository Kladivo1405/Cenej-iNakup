create table shopping_private.price_admin (
  singleton boolean primary key default true check(singleton),
  user_id uuid not null unique references auth.users(id) on delete cascade
);
revoke all on shopping_private.price_admin from public,anon,authenticated;
create function public.is_price_admin() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from shopping_private.price_admin where user_id=auth.uid())
$$;
revoke all on function public.is_price_admin() from public,anon;
grant execute on function public.is_price_admin() to authenticated;
create policy manual_price_admin_only on public.personal_product_prices as restrictive for insert to authenticated
with check(source_kind <> 'manual' or (select public.is_price_admin()));

create function public.list_manual_prices(names text[]) returns table(product_name text, retailer_id text, packaging text, price_eur numeric, observed_on date)
language sql stable security definer set search_path='' as $$
 select distinct on (p.retailer_id,lower(p.product_name),p.packaging)
   p.product_name,p.retailer_id,p.packaging,p.price_eur,p.observed_on
 from public.personal_product_prices p join shopping_private.price_admin a on a.user_id=p.user_id
 where p.source_kind='manual' and cardinality(names) between 1 and 100
 and public.notebook_search_text(p.product_name) in (select public.notebook_search_text(n) from unnest(names) n)
 order by p.retailer_id,lower(p.product_name),p.packaging,p.observed_on desc,p.created_at desc,p.id desc
$$;
revoke all on function public.list_manual_prices(text[]) from public;
grant execute on function public.list_manual_prices(text[]) to anon,authenticated;
