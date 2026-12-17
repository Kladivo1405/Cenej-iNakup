-- Store product preferences only, never reuse an old price as a preference.
create table public.listk_preferences (
 list_id uuid references public.shared_lists(id) on delete cascade,
 owner_id uuid references auth.users(id) on delete cascade,
 term text not null, store text not null, product text not null,
 brand text not null, pack text not null, hits bigint not null default 1,
 chosen_at timestamptz not null default now(),
 check ((list_id is null) <> (owner_id is null)),
 unique nulls not distinct(list_id,owner_id,term,store,product,brand,pack)
);
alter table public.listk_preferences enable row level security;
revoke all on public.listk_preferences from public,anon,authenticated;
grant select on public.listk_preferences to authenticated;
create policy read_listk_preferences on public.listk_preferences for select to authenticated
 using (owner_id=auth.uid() or (list_id is not null and shopping_private.is_member(list_id)));

create function public.remember_listk_pick(search text,shop text,label text,maker text,packaging text)
returns void language sql security definer set search_path='' as $$
 insert into public.listk_preferences(owner_id,term,store,product,brand,pack)
 select auth.uid(),search,shop,label,maker,packaging
 where auth.uid() is not null and length(search) between 1 and 100 and length(shop)<=30
 and length(label) between 1 and 500 and length(maker)<=200 and length(packaging)<=200
 on conflict(list_id,owner_id,term,store,product,brand,pack)
 do update set hits=listk_preferences.hits+1,chosen_at=now();
$$;
revoke all on function public.remember_listk_pick from public,anon;
grant execute on function public.remember_listk_pick to authenticated;

create function shopping_private.listk_pick_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.listk_preferences(list_id,term,store,product,brand,pack)
 select i.list_id,i.name,new.store,new.name,new.brand,new.unit from public.shared_list_items i where i.id=new.item_id
 on conflict(list_id,owner_id,term,store,product,brand,pack)
 do update set hits=listk_preferences.hits+1,chosen_at=now();
 return new;
end $$;
revoke all on function shopping_private.listk_pick_trigger from public,anon,authenticated;
create trigger listk_remember after insert or update on public.shared_offer_choices
 for each row execute function shopping_private.listk_pick_trigger();
insert into public.listk_preferences(list_id,term,store,product,brand,pack,hits,chosen_at)
 select i.list_id,i.name,c.store,c.name,c.brand,c.unit,count(*),max(c.checked_at)
 from public.shared_offer_choices c join public.shared_list_items i on c.item_id=i.id group by 1,2,3,4,5,6;

create function public.listk_deals(shop text)
returns table(product text,pack text,price numeric,starts date,ends date,kind text,terms text,minimum integer,link text)
language sql stable security definer set search_path='' as $$
 select distinct on (product_name,packaging,price_kind,valid_from,valid_until)
 product_name,packaging,price_eur,valid_from,valid_until,price_kind,conditions,minimum_quantity,source_url
 from public.product_offers where retailer_id=shop and source_kind in ('website','catalogue')
 and valid_until >= (now() at time zone 'Europe/Ljubljana')::date and valid_from is not null
 and (price_role='promotion' or price_kind='loyalty' or regular_price_eur>price_eur)
 order by product_name,packaging,price_kind,valid_from,valid_until,checked_at desc limit 1000;
$$;

create function public.listk_history(shop text, labels text[])
returns table(product text,pack text,brand_name text,average numeric,days bigint)
language sql stable security definer set search_path='' as $$
 with daily as (
 select product_name,packaging,coalesce(brand,'') maker, (checked_at at time zone 'Europe/Ljubljana')::date as observed_day,
 avg(price_eur) price from public.product_offers
 where retailer_id=shop and product_name=any(labels[1:100]) and source_kind in ('website','catalogue')
 and price_kind='public' and coalesce(minimum_quantity,1)=1 and checked_at>=now()-interval '90 days'
 and checked_at<date_trunc('day',now(),'Europe/Ljubljana')
 and (valid_from is null or valid_from<=(checked_at at time zone 'Europe/Ljubljana')::date)
 and (valid_until is null or valid_until>=(checked_at at time zone 'Europe/Ljubljana')::date)
 group by 1,2,3,4)
 select product_name,packaging,maker,avg(price),count(*) from daily group by 1,2,3 having count(*)>=3;
$$;
revoke all on function public.listk_history,public.listk_deals from public;
grant execute on function public.listk_history,public.listk_deals to anon,authenticated;

create function public.listk_admin_stats(shop text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if public.is_price_admin() is not true then raise insufficient_privilege; end if;
 with products as (
 select product_name,brand,product_variant,packaging,min(created_at) first_seen,
 max(created_at) filter(where source_kind='catalogue') last_import,
 bool_or((price_role='promotion' or price_kind='loyalty' or regular_price_eur>price_eur)
 and (now() at time zone 'Europe/Ljubljana')::date between valid_from and valid_until) promo
 from public.product_offers where retailer_id=$1 group by 1,2,3,4)
 select jsonb_build_object('total',count(*),'added',count(*) filter(where first_seen>=date_trunc('day',now(),'Europe/Ljubljana')),
 'catalogue',max(last_import),'active',count(*) filter(where promo),
 'run',(select jsonb_build_object('done',completed_at,'failures',failures,'error',last_error) from cenik.dnevni_uvoz where dnevni_uvoz.shop=$1))
 into result from products;
 return result;
end $$;
revoke all on function public.listk_admin_stats from public,anon;
grant execute on function public.listk_admin_stats to authenticated;
