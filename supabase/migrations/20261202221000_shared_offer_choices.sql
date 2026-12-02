create table public.shared_offer_choices (
  item_id uuid not null references public.shared_list_items(id) on delete cascade,
  store text not null check (store in ('Lidl','Hofer','Spar','Tuš','Mercator','Eurospin')),
  name text not null check (length(name) between 1 and 500),
  brand text not null check (length(brand)<=200),
  unit text not null check (length(unit)<=200),
  offer_key text not null check (length(offer_key) between 1 and 4000),
  price numeric(12,2) not null check (price>0),
  regular_price numeric(12,2) check (regular_price>0),
  minimum_qty integer check (minimum_qty>0),
  plus boolean not null,
  starts date, ends date,
  checked_at timestamptz not null default now(),
  check (starts between date '1900-01-01' and date '9999-12-31'),
  check (ends between date '1900-01-01' and date '9999-12-31'),
  check (not plus or (store='Lidl' and starts is not null and ends is not null)),
  check (ends>=starts),
  primary key(item_id,store)
);
alter table public.shared_offer_choices enable row level security;
revoke all on public.shared_offer_choices from public,anon,authenticated;
grant select,insert,update,delete on public.shared_offer_choices to authenticated;
create policy list_members_manage_offer_choices on public.shared_offer_choices for all to authenticated
 using (exists(select 1 from public.shared_list_items i where i.id=item_id and shopping_private.is_member(i.list_id)))
 with check (exists(select 1 from public.shared_list_items i where i.id=item_id and shopping_private.is_member(i.list_id)));
