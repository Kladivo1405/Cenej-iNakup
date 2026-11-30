begin;

create schema cenik;
revoke all on schema cenik from public, anon, authenticated, service_role;

alter table public.product_offers
  add column price_role text check (price_role in ('regular', 'promotion', 'limited', 'observed')),
  add column regular_price_verified boolean not null default false,
  add column image_url text,
  add column discount_percent numeric(5,2) check (discount_percent > 0 and discount_percent < 100),
  add column conditions text,
  add column minimum_quantity integer check (minimum_quantity > 1);

create or replace function public.record_retailer_prices(observations jsonb) returns integer
language sql security invoker set search_path = ''
as $$
  with recorded as (
    insert into public.product_offers (
      retailer_id, retailer_product_id, product_name, brand, packaging, product_variant,
      quantity_value, quantity_unit, price_eur, regular_price_eur, unit_price_eur, product_url, source_url,
      checked_at, raw_fingerprint, source_kind, price_kind, price_status, valid_from, valid_until,
      price_role, regular_price_verified, image_url, discount_percent, conditions, minimum_quantity
    )
    select
      data.retailer_id, data.product_url, data.product_name, data.brand, data.packaging, data.product_variant,
      data.quantity_value, data.quantity_unit, data.price_eur, data.regular_price_eur, data.unit_price_eur,
      data.product_url, data.source_url, data.checked_at,
      'warehouse:' || md5(jsonb_build_array(
        data.retailer_id, data.product_name, data.brand, data.packaging, data.product_variant, data.source_kind, data.price_kind,
        data.price_status, data.price_eur, data.regular_price_eur, data.valid_from, data.valid_until,
        (data.checked_at at time zone 'Europe/Ljubljana')::date, data.price_role, data.regular_price_verified,
        data.product_url, data.source_url, data.discount_percent, data.conditions, data.minimum_quantity
      )::text),
      data.source_kind, data.price_kind, data.price_status, data.valid_from, data.valid_until,
      data.price_role, coalesce(data.regular_price_verified, false), data.image_url, data.discount_percent,
      data.conditions, data.minimum_quantity
    from jsonb_to_recordset(case when jsonb_typeof(observations) = 'array' then observations else '[]'::jsonb end) as data(
      retailer_id text, product_name text, brand text, packaging text, product_variant text,
      quantity_value numeric, quantity_unit text, price_eur numeric, regular_price_eur numeric,
      unit_price_eur numeric, product_url text, source_url text, checked_at timestamptz,
      source_kind text, price_kind text, price_status text, valid_from date, valid_until date,
      price_role text, regular_price_verified boolean, image_url text, discount_percent numeric,
      conditions text, minimum_quantity integer
    )
    limit 250
    on conflict (raw_fingerprint) do nothing
    returning 1
  )
  select count(*)::integer from recorded;
$$;

create view cenik.opazovanja with (security_invoker = true) as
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
from public.product_offers o;

create view cenik.akcije with (security_invoker = true) as
with zadnja_objava as (
  select distinct on (trgovec, izdelek_kljuc, dostop, velja_od, velja_do, najmanj_kosov, pogoji)
    *
  from cenik.opazovanja
  where vrsta_cene = 'promotion' and status_cene <> 'unverified'
  order by trgovec, izdelek_kljuc, dostop, velja_od, velja_do, najmanj_kosov, pogoji, zajeto desc, id desc
)
select
  trgovec, izdelek_kljuc, izdelek, znamka, razlicica, pakiranje,
  cena_eur as akcijska_cena_eur, cena_na_enoto_eur as akcijska_cena_na_enoto_eur,
  referencna_cena_eur,
  coalesce(objavljeni_popust_pct, case when redna_cena_eur > cena_eur
    then round(100 * (redna_cena_eur - cena_eur) / redna_cena_eur, 2) end) as popust_pct,
  dostop, pogoji, najmanj_kosov, velja_od, velja_do,
  case when velja_do is null then 'neznana_veljavnost'
    when velja_do < (now() at time zone 'Europe/Ljubljana')::date then 'potekla'
    when coalesce(velja_od, (zajeto at time zone 'Europe/Ljubljana')::date) >
         (now() at time zone 'Europe/Ljubljana')::date then 'napovedana'
    else 'aktivna' end as stanje,
  zajeto, vrsta_vira, vir_url, izdelek_url
from zadnja_objava;

create view cenik.izdelki with (security_invoker = true) as
with zadnji_zapis as (
  select distinct on (trgovec, izdelek_kljuc) *
  from cenik.opazovanja
  order by trgovec, izdelek_kljuc, (status_cene = 'upcoming'), (dostop <> 'public'), zajeto desc, id desc
), redna as (
  select distinct on (trgovec, izdelek_kljuc)
    trgovec, izdelek_kljuc, redna_cena_eur, zajeto, vir_url
  from cenik.opazovanja
  where redna_cena_eur is not null
  order by trgovec, izdelek_kljuc, zajeto desc, id desc
), akcijska as (
  select distinct on (trgovec, izdelek_kljuc)
    trgovec, izdelek_kljuc, akcijska_cena_eur, akcijska_cena_na_enoto_eur, popust_pct,
    dostop, pogoji, najmanj_kosov, velja_od, velja_do, vir_url
  from cenik.akcije
  where stanje = 'aktivna'
  order by trgovec, izdelek_kljuc,
    (dostop <> 'public' or pogoji is not null or najmanj_kosov is not null), akcijska_cena_eur, zajeto desc
)
select
  z.trgovec, z.izdelek_kljuc, z.izdelek, z.znamka, z.razlicica, z.pakiranje, z.kolicina, z.enota, z.ean,
  r.redna_cena_eur,
  case when z.kolicina > 0 then round(r.redna_cena_eur / z.kolicina, 4) end as redna_cena_na_enoto_eur,
  r.zajeto as redna_cena_zajeta, r.vir_url as vir_redne_cene,
  a.akcijska_cena_eur, a.akcijska_cena_na_enoto_eur, a.popust_pct, a.dostop as dostop_akcije,
  a.pogoji, a.najmanj_kosov, a.velja_od, a.velja_do, a.vir_url as vir_akcije,
  z.cena_eur as zadnja_opazena_cena_eur, z.dostop as dostop_zadnje_cene, z.status_cene, z.zajeto, z.vrsta_vira, z.vir_url, z.izdelek_url, z.slika_url
from zadnji_zapis z
left join redna r using (trgovec, izdelek_kljuc)
left join akcijska a using (trgovec, izdelek_kljuc);

create view cenik.zgodovina_rednih_cen with (security_invoker = true) as
select trgovec, izdelek_kljuc, izdelek, znamka, pakiranje, redna_cena_eur, zajeto, vir_url
from (
  select *, lag(redna_cena_eur) over (partition by trgovec, izdelek_kljuc order by zajeto, id) as prejsnja
  from cenik.opazovanja
  where redna_cena_eur is not null
) z
where redna_cena_eur is distinct from prejsnja;

create view cenik.osebni_vnosi with (security_invoker = true) as
select user_id, retailer_id as trgovec, product_name as izdelek, packaging as pakiranje,
  quantity_value as kolicina, quantity_unit as enota, price_eur as cena_eur,
  unit_price_eur as cena_na_enoto_eur, source_kind as vrsta_vira, observed_on as datum, created_at as zajeto
from public.personal_product_prices;

create view cenik.hofer with (security_invoker = true) as select * from cenik.izdelki where trgovec = 'hofer';
create view cenik.lidl with (security_invoker = true) as select * from cenik.izdelki where trgovec = 'lidl';
create view cenik.spar with (security_invoker = true) as select * from cenik.izdelki where trgovec = 'spar';
create view cenik.tus with (security_invoker = true) as select * from cenik.izdelki where trgovec = 'tus';
create view cenik.mercator with (security_invoker = true) as select * from cenik.izdelki where trgovec = 'mercator';
create view cenik.eurospin with (security_invoker = true) as select * from cenik.izdelki where trgovec = 'eurospin';

revoke all on all tables in schema cenik from public, anon, authenticated, service_role;

create function public.hofer_archive_candidates(p_search text)
returns table (
  product_name text, brand text, packaging text, price_eur numeric, price_kind text,
  price_status text, valid_from date, valid_until date, recorded_at timestamptz, source_url text
)
language sql stable security invoker set search_path = ''
as $$
  select latest.product_name, latest.brand, latest.packaging, latest.price_eur, latest.price_kind,
    latest.price_status, latest.valid_from, latest.valid_until, latest.checked_at,
    coalesce(latest.product_url, latest.source_url)
  from (
    select distinct on (
      public.notebook_search_text(o.product_name), public.notebook_search_text(coalesce(o.brand, '')),
      public.notebook_search_text(o.packaging), public.notebook_search_text(o.product_variant)
    ) o.*
    from public.product_offers o
    where o.retailer_id = 'hofer' and o.price_kind = 'public'
      and o.price_status in ('current', 'unverified')
      and public.notebook_search_text(left(coalesce(p_search, ''), 100)) <> ''
      and strpos(public.notebook_search_text(o.product_name || ' ' || coalesce(o.brand, '') ||
        ' ' || o.packaging || ' ' || o.product_variant), public.notebook_search_text(left(p_search, 100))) > 0
    order by public.notebook_search_text(o.product_name), public.notebook_search_text(coalesce(o.brand, '')),
      public.notebook_search_text(o.packaging), public.notebook_search_text(o.product_variant), o.checked_at desc, o.id desc
  ) latest
  order by latest.checked_at desc, latest.id desc
  limit 60;
$$;

revoke all on function public.hofer_archive_candidates(text) from public, anon, authenticated;
grant execute on function public.hofer_archive_candidates(text) to service_role;
revoke all on table public.product_offers, public.retailer_price_notebook from public, anon, authenticated;
revoke execute on function public.retailer_notebook_list(text, text, integer),
  public.retailer_notebook_history(text, text, integer) from public, anon, authenticated;
revoke select on table public.personal_product_prices from anon;
drop policy "public can read offers" on public.product_offers;

commit;
