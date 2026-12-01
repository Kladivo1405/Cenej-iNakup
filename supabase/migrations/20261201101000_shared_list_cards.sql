create function public.my_shared_list_cards()
returns table(id uuid,name text,owner_id uuid,other_members text[])
language sql stable security definer set search_path = ''
as $$
  select l.id,l.name,l.owner_id,array(
    select coalesce(u.email::text,'Član listka')
    from shopping_private.shared_list_members m
    join auth.users u on u.id=m.user_id
    where m.list_id=l.id and m.user_id<>auth.uid()
    order by u.email,m.user_id
  )
  from shopping_private.shared_list_members mine
  join public.shared_lists l on l.id=mine.list_id
  where mine.user_id=auth.uid()
  order by l.created_at,l.id
$$;
revoke all on function public.my_shared_list_cards() from public,anon;
grant execute on function public.my_shared_list_cards() to authenticated;

create policy shared_lists_owner_delete on public.shared_lists for delete
to authenticated using(owner_id=(select auth.uid()));
grant delete on public.shared_lists to authenticated;
