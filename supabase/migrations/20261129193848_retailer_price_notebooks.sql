begin;

alter table public.product_offers
  add column packaging text not null default '',
  add column product_variant text not null default '',
  add column source_kind text not null default 'website' check (source_kind in ('website', 'catalogue')),
  add column price_kind text not null default 'public' check (price_kind in ('public', 'loyalty')),
  add column price_status text not null default 'unverified' check (price_status in ('current', 'unverified', 'upcoming', 'expired')),
  add column valid_from date,
  add column valid_until date;

create unique index product_offers_notebook_fingerprint_key on public.product_offers (raw_fingerprint);

create table public.personal_product_prices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  retailer_id text not null references public.retailers(id),
  product_name text not null check (char_length(trim(product_name)) between 1 and 160),
  packaging text not null default '' check (char_length(packaging) <= 100),
  quantity_value numeric(12,4) check (quantity_value > 0),
  quantity_unit text check (quantity_unit in ('kg', 'l', 'kos', 'list', 'rol')),
  price_eur numeric(12,4) not null check (price_eur > 0),
  unit_price_eur numeric(12,4) check (unit_price_eur > 0),
  source_kind text not null check (source_kind in ('receipt', 'manual')),
  observed_on date not null check (observed_on >= date '2000-01-01'),
  created_at timestamptz not null default now(),
  unique (user_id, retailer_id, product_name, packaging, observed_on, source_kind, price_eur)
);

alter table public.personal_product_prices enable row level security;
create policy personal_prices_read on public.personal_product_prices for select to authenticated
  using (user_id = (select auth.uid()));
create policy personal_prices_insert on public.personal_product_prices for insert to authenticated
  with check (user_id = (select auth.uid()));

create index personal_product_prices_retailer_observed_idx
  on public.personal_product_prices (user_id, retailer_id, observed_on desc);
create index personal_product_prices_retailer_idx on public.personal_product_prices (retailer_id);

revoke all on table public.personal_product_prices from public, anon, authenticated;
grant select on table public.personal_product_prices to anon, authenticated;
grant insert (retailer_id, product_name, packaging, quantity_value, quantity_unit, price_eur,
  unit_price_eur, source_kind, observed_on) on public.personal_product_prices to authenticated;
grant select on table public.retailers, public.product_offers to anon, authenticated;
grant select, insert on table public.product_offers to service_role;

create function public.notebook_search_text(value text) returns text
language sql immutable strict security invoker set search_path = ''
as $$
  select trim(regexp_replace(translate(lower(value), 'čćšžđäöüéèáà', 'ccszdaoueeaa'), '[^[:alnum:]]+', ' ', 'g'));
$$;

create index product_offers_notebook_lookup_idx on public.product_offers (
  retailer_id,
  (public.notebook_search_text(product_name) || '|' || public.notebook_search_text(packaging) ||
    '|' || public.notebook_search_text(product_variant) || '|' || public.notebook_search_text(coalesce(brand, ''))),
  checked_at desc
);

create view public.retailer_price_notebook with (security_invoker = true) as
select
  retailer_id,
  public.notebook_search_text(product_name) || '|' || public.notebook_search_text(packaging)
    || '|' || public.notebook_search_text(product_variant) || '|' || public.notebook_search_text(coalesce(brand, '')) as product_key,
  id, product_name, brand, packaging, product_variant, quantity_value, quantity_unit,
  price_eur, regular_price_eur, unit_price_eur, source_kind, price_kind, price_status, valid_from, valid_until,
  (checked_at at time zone 'Europe/Ljubljana')::date as observed_on, checked_at as recorded_at, source_url
from public.product_offers
union all
select
  retailer_id,
  public.notebook_search_text(product_name) || '|' || public.notebook_search_text(packaging) || '||' as product_key,
  id, product_name, null, packaging, '', quantity_value, quantity_unit,
  price_eur, null, unit_price_eur, source_kind, 'public', 'recorded', null, null,
  observed_on, created_at, null
from public.personal_product_prices;

revoke all on table public.retailer_price_notebook from public, anon, authenticated;
grant select on table public.retailer_price_notebook to anon, authenticated;

create function public.retailer_notebook_list(p_retailer text, p_search text default '', p_offset integer default 0)
returns setof public.retailer_price_notebook
language sql stable security invoker set search_path = ''
as $$
  select matched.* from (
    select distinct on (entry.product_key) entry.*
    from public.retailer_price_notebook entry
    where entry.retailer_id = p_retailer
      and public.notebook_search_text(entry.product_name || ' ' || coalesce(entry.brand, '') ||
        ' ' || entry.packaging || ' ' || entry.product_variant) like '%' ||
        public.notebook_search_text(left(coalesce(p_search, ''), 100)) || '%'
    order by entry.product_key, entry.observed_on desc, entry.recorded_at desc,
      (entry.price_kind = 'loyalty'), entry.id desc
  ) as matched
  order by lower(matched.product_name), matched.product_key
  limit 31 offset greatest(coalesce(p_offset, 0), 0);
$$;

create function public.retailer_notebook_history(p_retailer text, p_product text, p_offset integer default 0)
returns setof public.retailer_price_notebook
language sql stable security invoker set search_path = ''
as $$
  select * from public.retailer_price_notebook
  where retailer_id = p_retailer and product_key = p_product
  order by observed_on desc, recorded_at desc, (price_kind = 'loyalty'), id desc
  limit 31 offset greatest(coalesce(p_offset, 0), 0);
$$;

create function public.record_retailer_prices(observations jsonb) returns integer
language sql security invoker set search_path = ''
as $$
  with recorded as (
    insert into public.product_offers (
      retailer_id, retailer_product_id, product_name, brand, packaging, product_variant,
      quantity_value, quantity_unit, price_eur, regular_price_eur, unit_price_eur, product_url, source_url,
      checked_at, raw_fingerprint, source_kind, price_kind, price_status, valid_from, valid_until
    )
    select
      data.retailer_id, data.product_url, data.product_name, data.brand, data.packaging, data.product_variant,
      data.quantity_value, data.quantity_unit, data.price_eur, data.regular_price_eur, data.unit_price_eur,
      data.product_url, data.source_url, data.checked_at,
      'notebook:' || md5(jsonb_build_array(
        data.retailer_id, data.product_name, data.brand, data.packaging, data.product_variant, data.source_kind, data.price_kind,
        data.price_status, data.price_eur, data.regular_price_eur, data.valid_from, data.valid_until,
        (data.checked_at at time zone 'Europe/Ljubljana')::date
      )::text),
      data.source_kind, data.price_kind, data.price_status, data.valid_from, data.valid_until
    from jsonb_to_recordset(case when jsonb_typeof(observations) = 'array' then observations else '[]'::jsonb end) as data(
      retailer_id text, product_name text, brand text, packaging text, product_variant text,
      quantity_value numeric, quantity_unit text, price_eur numeric, regular_price_eur numeric,
      unit_price_eur numeric, product_url text, source_url text, checked_at timestamptz,
      source_kind text, price_kind text, price_status text, valid_from date, valid_until date
    )
    limit 250
    on conflict (raw_fingerprint) do nothing
    returning 1
  )
  select count(*)::integer from recorded;
$$;

revoke execute on function public.notebook_search_text(text),
  public.retailer_notebook_list(text, text, integer),
  public.retailer_notebook_history(text, text, integer) from public, anon, authenticated;
grant execute on function public.notebook_search_text(text) to anon, authenticated, service_role;
grant execute on function public.retailer_notebook_list(text, text, integer),
  public.retailer_notebook_history(text, text, integer) to anon, authenticated;

revoke execute on function public.record_retailer_prices(jsonb) from public, anon, authenticated;
grant execute on function public.record_retailer_prices(jsonb) to service_role;

commit;
