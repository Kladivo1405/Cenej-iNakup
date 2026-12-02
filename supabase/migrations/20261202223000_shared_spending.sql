create table public.shared_spending_receipts (
  list_id uuid not null references public.shared_lists(id) on delete cascade,
  image_hash text not null check (image_hash ~ '^[0-9a-f]{64}$'),
  reference text,
  signature text not null,
  store text not null check (length(store) between 1 and 100),
  date date not null check (date between '1900-01-01' and '9999-12-31'),
  cents integer not null check (cents >= 0),
  has_total boolean not null,
  lines jsonb not null,
  primary key (list_id,image_hash),
  unique (list_id,store,date,reference)
);
create index shared_spending_history on public.shared_spending_receipts(list_id,date,image_hash);
create index shared_spending_similar on public.shared_spending_receipts(list_id,signature);
alter table public.shared_spending_receipts enable row level security;
revoke all on public.shared_spending_receipts from public, anon, authenticated;
grant select on public.shared_spending_receipts to authenticated;
create policy read_member_receipts on public.shared_spending_receipts for select to authenticated
using (shopping_private.is_member(list_id));

create function public.share_spending_receipt(target uuid, digest text, shop text, purchased date,
  paid integer, total_known boolean, items jsonb, receipt_no text, allow_similar boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  ref text := nullif(upper(btrim(receipt_no)), '');
  sig text;
begin
  if auth.uid() is null or not coalesce(shopping_private.is_member(target),false) then
    raise exception 'Za skupno analitiko potrebuješ dostop do listka.';
  end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>2000
    or octet_length(items::text)>500000 or length(ref)>150 then raise exception 'Neveljaven račun.'; end if;
  if exists (select from jsonb_array_elements(items) i where
    not coalesce(jsonb_typeof(i->'name')='string' and length(i->>'name') between 1 and 500
      and jsonb_typeof(i->'category')='string' and length(i->>'category') between 1 and 100
      and i->>'unit' in ('kos','kg') and jsonb_typeof(i->'cents')='number' and (i->>'cents') ~ '^[0-9]{1,10}$'
      and (i->'qty'='null'::jsonb or (jsonb_typeof(i->'qty')='number' and (i->>'qty')::numeric>0)),false))
    then raise exception 'Preveri postavke računa.'; end if;
  select md5(jsonb_build_array(shop,purchased,paid,
    array_agg(v order by v))::text) into sig from (
      select jsonb_build_array(lower(btrim(i->>'name')),i->'cents') v from jsonb_array_elements(items) i
    ) normalized;
  perform pg_advisory_xact_lock(hashtextextended(target::text||sig,0));
  if exists(select from public.shared_spending_receipts r where r.list_id=target and
    (r.image_hash=digest or (r.store=shop and r.date=purchased and r.reference=ref))) then return 'existing'; end if;
  if not coalesce(allow_similar,false) and exists(select from public.shared_spending_receipts r
    where r.list_id=target and r.signature=sig and (r.reference is null or ref is null)) then return 'similar'; end if;
  insert into public.shared_spending_receipts values(target,digest,ref,sig,shop,purchased,paid,total_known,items)
    on conflict do nothing;
  if found then return 'added'; end if;
  return 'existing';
end $$;
revoke all on function public.share_spending_receipt(uuid,text,text,date,integer,boolean,jsonb,text,boolean) from public,anon;
grant execute on function public.share_spending_receipt(uuid,text,text,date,integer,boolean,jsonb,text,boolean) to authenticated;
