grant update (qty) on public.shared_list_items to authenticated;

create function public.adjust_shared_item(target uuid, product_name text, row_id uuid, delta integer)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  item_id uuid := row_id;
  item_name text := btrim(product_name);
begin
  if not shopping_private.is_member(target) then
    raise exception 'Nimaš dostopa do listka.';
  end if;
  if row_id is null then
    if delta is distinct from 1 or item_name is null or length(item_name) not between 1 and 100 then
      raise exception 'Vnesi ime izdelka (do 100 znakov).';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(target::text || lower(item_name), 0));
    select id into item_id from public.shared_list_items
      where list_id = target and lower(btrim(name)) = lower(item_name)
      order by created_at, id limit 1 for update;
    if item_id is null then
      insert into public.shared_list_items(list_id,name) values(target,item_name);
      return;
    end if;
  elsif delta is null or delta not in (-1,1) or product_name is not null then
    raise exception 'Neveljavna sprememba količine.';
  end if;
  update public.shared_list_items set qty = greatest(1,least(999,qty+delta)),
    bought = case when row_id is null then false else bought end
    where list_id = target and id = item_id;
  if not found then raise exception 'Izdelek je bil odstranjen.'; end if;
end;
$$;
revoke all on function public.adjust_shared_item(uuid,text,uuid,integer) from public, anon;
grant execute on function public.adjust_shared_item(uuid,text,uuid,integer) to authenticated;
