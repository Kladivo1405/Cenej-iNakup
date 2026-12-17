create index if not exists product_offers_history_by_name on public.product_offers(retailer_id,product_name,checked_at desc) where source_kind in ('website','catalogue') and price_kind='public';
