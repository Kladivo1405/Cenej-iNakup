create table shopping_private.receipt_names (
 contributor uuid not null references auth.users(id) on delete cascade,
 shop text not null, label text not null, family text not null,
 primary key(contributor,shop,label)
);
revoke all on shopping_private.receipt_names from public,anon,authenticated;
create function public.learn_receipt_names(shop_id text, pairs jsonb)
returns void language sql security definer set search_path='' as $$
 insert into shopping_private.receipt_names(contributor,shop,label,family)
 select distinct on (x.label) auth.uid(),shop_id,x.label,public.notebook_search_text(x.family)
 from jsonb_to_recordset(pairs) x(label text,family text)
 where length(x.family) between 2 and 80 and length(x.label) between 2 and 100
 and public.notebook_search_text(x.family)<>public.notebook_search_text(x.label)
 and exists(select from public.personal_product_prices p where p.user_id=auth.uid()
 and p.retailer_id=shop_id and p.source_kind='receipt' and p.product_name=x.label)
 limit 100
 on conflict(contributor,shop,label) do update set family=excluded.family;
$$;
create function public.listk_receipt_names(terms text[])
returns table(shop text,label text,family text) language sql stable security definer set search_path='' as $$
 with agreed as (
 select r.shop,r.label,min(r.family) family from shopping_private.receipt_names r
 group by r.shop,r.label having count(*)>=2 and count(distinct r.family)=1)
 select a.* from agreed a where a.family in (select public.notebook_search_text(q) from unnest(terms[1:100]) q) limit 200;
$$;
revoke all on function public.learn_receipt_names, public.listk_receipt_names from public,anon;
grant execute on function public.learn_receipt_names to authenticated;
grant execute on function public.listk_receipt_names to anon,authenticated;
