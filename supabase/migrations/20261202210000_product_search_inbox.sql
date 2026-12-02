create table shopping_private.search_terms (
 term text primary key check (length(term) between 2 and 100),
 misses bigint not null default 1,
 last_seen timestamptz not null default now(),
 target text check (length(target) between 2 and 100)
);
revoke all on shopping_private.search_terms from public,anon,authenticated;

create function public.note_product_miss(search_term text) returns void
language sql security definer set search_path='' as $$
 insert into shopping_private.search_terms(term)
 select public.notebook_search_text(search_term)
 where length(trim(search_term)) between 2 and 100
 and search_term ~ '^[[:alpha:][:digit:] ,.%+-]+$'
 and length(public.notebook_search_text(search_term)) between 2 and 100
 on conflict(term) do update set misses=shopping_private.search_terms.misses+1,last_seen=now()
 where shopping_private.search_terms.target is null;
$$;
create function public.resolve_product_terms(terms text[]) returns table(term text,target text)
language sql stable security definer set search_path='' as $$
 select t,s.target from (select distinct t from unnest(terms) t limit 20) inputs
 join shopping_private.search_terms s on s.term=public.notebook_search_text(t) where s.target is not null;
$$;
revoke all on function public.note_product_miss(text), public.resolve_product_terms(text[]) from public,anon,authenticated;
grant execute on function public.note_product_miss(text), public.resolve_product_terms(text[]) to service_role;

create function public.product_search_inbox() returns table(term text,misses bigint,last_seen timestamptz)
language sql stable security definer set search_path='' as $$
 select s.term,s.misses,s.last_seen from shopping_private.search_terms s
 where public.is_price_admin() and s.misses>=2 and s.target is null order by s.misses desc,s.last_seen desc;
$$;
create function public.link_product_term(search_term text,product text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.is_price_admin() then raise insufficient_privilege; end if;
 if product is null or length(trim(product)) not between 2 and 100 or
 length(public.notebook_search_text(product))<2 or public.notebook_search_text(product)=search_term then
 raise exception 'Vnesi drugo ime izdelka.'; end if;
 update shopping_private.search_terms set target=trim(product) where term=search_term and target is null and misses>=2;
 if not found then raise exception 'Izraz je že obdelan.'; end if;
end;
$$;
revoke all on function public.product_search_inbox(),public.link_product_term(text,text) from public,anon;
grant execute on function public.product_search_inbox(),public.link_product_term(text,text) to authenticated;
