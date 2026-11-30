-- Only administrators have access to the warehouse schema.
create table cenik.prispevane_cene (
  id uuid primary key default gen_random_uuid(),
  retailer_id text not null references public.retailers(id), product_name text not null, packaging text not null,
  quantity_value numeric, quantity_unit text, price_eur numeric(12,4) not null, unit_price_eur numeric(12,4),
  source_kind text not null check (source_kind in ('receipt','manual')),
  checked_at timestamptz not null, price_role text not null check (price_role='observed'),
  raw_fingerprint text not null unique
);
revoke all on cenik.prispevane_cene from public, anon, authenticated, service_role;
create function shopping_private.record_observed_price(p public.personal_product_prices)
returns void language sql set search_path = '' as $$
  insert into cenik.prispevane_cene(retailer_id, product_name, packaging, quantity_value, quantity_unit,
    price_eur, unit_price_eur, source_kind, checked_at, price_role, raw_fingerprint)
  values (p.retailer_id, p.product_name, p.packaging, p.quantity_value, p.quantity_unit,
    p.price_eur, p.unit_price_eur, p.source_kind, p.observed_on::timestamp at time zone 'Europe/Ljubljana',
    'observed', 'observed:' || md5(jsonb_build_array(p.retailer_id, p.product_name, p.packaging,
      p.quantity_value,p.quantity_unit,p.price_eur,p.source_kind,p.observed_on)::text))
  on conflict (raw_fingerprint) do nothing;
$$;
revoke all on function shopping_private.record_observed_price(public.personal_product_prices) from public, anon, authenticated;

create function shopping_private.share_observed_price() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform shopping_private.record_observed_price(new);
  return new;
end;
$$;
revoke all on function shopping_private.share_observed_price() from public, anon, authenticated;
create trigger share_observed_price after insert on public.personal_product_prices
for each row execute function shopping_private.share_observed_price();

do $$ declare p public.personal_product_prices;
begin
  for p in select * from public.personal_product_prices order by created_at loop
    perform shopping_private.record_observed_price(p);
  end loop;
end $$;

create or replace view cenik.opazovanja with (security_invoker = true) as
select
  o.id, o.retailer_id as trgovec,
  public.notebook_search_text(o.product_name) || '|' ||
    public.notebook_search_text(coalesce(o.brand, '')) || '|' ||
    public.notebook_search_text(o.product_variant) || '|' ||
    case when o.quantity_value > 0 and o.quantity_unit is not null and o.packaging !~ '[×x]'
      then trim_scale(o.quantity_value)::text || ' ' || o.quantity_unit
      else public.notebook_search_text(o.packaging)
    end as izdelek_kljuc,
  o.product_name as izdelek, o.brand as znamka, o.product_variant as razlicica,
  o.packaging as pakiranje, o.quantity_value as kolicina, o.quantity_unit as enota, o.barcode as ean,
  o.price_eur as cena_eur, o.unit_price_eur as cena_na_enoto_eur, o.regular_price_eur as referencna_cena_eur,
  case
    when o.price_kind = 'public' and o.price_status not in ('upcoming', 'expired') then
      case
        when o.price_role = 'regular' then o.price_eur
        when (o.regular_price_verified or (o.price_role is null and o.retailer_id in ('tus', 'mercator')))
          and o.regular_price_eur > 0 then o.regular_price_eur
        when o.price_role is null and o.retailer_id = 'hofer' and o.price_status = 'current'
          and o.valid_from is null and o.valid_until is null then o.price_eur
      end
  end as redna_cena_eur,
  coalesce(o.price_role, case
    when o.price_kind = 'loyalty' or o.regular_price_eur > o.price_eur or o.retailer_id = 'eurospin' and o.valid_until is not null then 'promotion'
    when o.valid_until is not null then 'limited'
    when o.retailer_id = 'hofer' and o.price_status = 'current' then 'regular'
    else 'observed'
  end) as vrsta_cene,
  o.price_kind as dostop, o.price_status as status_cene, o.discount_percent as objavljeni_popust_pct,
  o.conditions as pogoji, o.minimum_quantity as najmanj_kosov,
  o.valid_from as velja_od, o.valid_until as velja_do, o.checked_at as zajeto,
  o.source_kind as vrsta_vira, o.source_url as vir_url, o.product_url as izdelek_url, o.image_url as slika_url
from (
  select id, retailer_id, product_name, brand, product_variant, packaging, quantity_value, quantity_unit, barcode,
    price_eur, unit_price_eur, regular_price_eur, price_kind, price_status, price_role, regular_price_verified,
    valid_from, valid_until, discount_percent, conditions, minimum_quantity, checked_at, source_kind, source_url, product_url, image_url
  from public.product_offers
  union all
  select id, retailer_id, product_name, null, '', packaging, quantity_value, quantity_unit, null,
    price_eur, unit_price_eur, null::numeric(12,4), 'public', 'unverified', price_role, false,
    null, null, null::numeric(5,2), null, null, checked_at, source_kind, null, null, null
  from cenik.prispevane_cene
) o;
