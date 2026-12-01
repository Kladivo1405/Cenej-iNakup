create table shopping_private.price_proposals(
 id uuid primary key default gen_random_uuid(),
 author uuid not null references auth.users(id) on delete cascade,
 retailer text not null references public.retailers(id),
 product text not null check(length(product) between 1 and 160),
 pack text not null check(length(pack)<=100),
 price numeric(12,4) not null check(price>0 and price<'Infinity'::numeric),
 quantity numeric(12,4) check(quantity>0 and quantity<'Infinity'::numeric),
 unit text check(unit in ('kg','l','kos','list','rol')),
 observed date not null check(observed>=date '2000-01-01'),
 submitted timestamptz not null default now(), decided timestamptz,
 state text not null default 'pending' check(state in ('pending','approved','rejected')),
 unique(author,retailer,product,pack,price,observed)
);
revoke all on shopping_private.price_proposals from public,anon,authenticated;
create index price_proposals_author_time on shopping_private.price_proposals(author,submitted desc);
create function public.submit_price_proposal(shop text,item text,packaging text,eur numeric,qty numeric,measure text,day date)
returns void language sql security definer set search_path='' as $$
 insert into shopping_private.price_proposals(author,retailer,product,pack,price,quantity,unit,observed)
 values(auth.uid(),shop,btrim(item),btrim(packaging),eur,qty,measure,day) on conflict do nothing
$$;

create function public.price_inbox() returns table(id uuid,sender text,retailer text,product text,pack text,
 price numeric,observed date,state text,submitted timestamptz,decided timestamptz)
language sql stable security definer set search_path='' as $$
 select p.id,u.email::text,p.retailer,p.product,p.pack,p.price,p.observed,p.state,p.submitted,p.decided
 from shopping_private.price_proposals p join auth.users u on u.id=p.author
 where p.author=auth.uid() or (select public.is_price_admin())
 order by (p.state='pending') desc,coalesce(p.decided,p.submitted) desc,p.id
$$;

create function public.decide_price_proposal(target uuid,approve boolean) returns void
language plpgsql security definer set search_path='' as $$
declare p shopping_private.price_proposals;
begin
 if not public.is_price_admin() or approve is null then raise insufficient_privilege; end if;
 select * into strict p from shopping_private.price_proposals where id=target for update;
 if p.state <> 'pending' then
   if (p.state='approved')=approve then return; end if;
   raise exception 'O tem predlogu je že odločeno.';
 end if;
 if approve then
   insert into public.personal_product_prices(user_id,retailer_id,product_name,packaging,price_eur,
      quantity_value,quantity_unit,unit_price_eur,source_kind,observed_on)
   values(auth.uid(),p.retailer,p.product,p.pack,p.price,p.quantity,p.unit,
      case when p.quantity>0 and round(p.price/p.quantity,4) between 0.0001 and 99999999.9999 then round(p.price/p.quantity,4) end,'manual',p.observed)
   on conflict do nothing;
 end if;
 update shopping_private.price_proposals set state=case when approve then 'approved' else 'rejected' end,
   decided=now() where id=target;
end $$;

revoke all on function public.submit_price_proposal(text,text,text,numeric,numeric,text,date), public.price_inbox(),public.decide_price_proposal(uuid,boolean) from public,anon;
grant execute on function public.submit_price_proposal(text,text,text,numeric,numeric,text,date), public.price_inbox(),public.decide_price_proposal(uuid,boolean) to authenticated;

create or replace function public.list_manual_prices(names text[]) returns table(product_name text, retailer_id text, packaging text, price_eur numeric, observed_on date)
language sql stable security definer set search_path='' as $$
 select distinct on (p.retailer_id,lower(p.product_name),p.packaging)
   p.product_name,p.retailer_id,p.packaging,p.price_eur,p.observed_on
 from public.personal_product_prices p
 where (p.source_kind='receipt' or exists(select from shopping_private.price_admin a where a.user_id=p.user_id))
 and cardinality(names) between 1 and 100
 and public.notebook_search_text(p.product_name) in (select public.notebook_search_text(n) from unnest(names) n)
 order by p.retailer_id,lower(p.product_name),p.packaging,p.observed_on desc,p.created_at desc,p.id desc
$$;
