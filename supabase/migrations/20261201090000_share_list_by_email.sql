create function public.share_list_by_email(member_email text, target uuid default null, list_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  recipient uuid;
begin
  if caller is null then raise exception 'Za deljenje se prijavi.'; end if;
  if target is not null then
    perform 1 from public.shared_lists where id=target and owner_id=caller for update;
    if not found then raise exception 'Uporabnika lahko doda samo lastnik listka.' using errcode='42501'; end if;
  end if;
  select id into recipient from auth.users
    where lower(email)=lower(trim(member_email)) and deleted_at is null and not is_anonymous;
  if recipient is null then raise exception 'Preveri naslov. Uporabnik se mora najprej registrirati.'; end if;
  if recipient=caller then raise exception 'Vnesi e-pošto drugega uporabnika.'; end if;
  if target is null then
    target := public.create_shared_list(list_name,'[]'::jsonb);
  end if;
  insert into shopping_private.shared_list_members(list_id,user_id) values(target,recipient) on conflict do nothing;
  return target;
end;
$$;
revoke all on function public.share_list_by_email(text,uuid,text) from public,anon;
grant execute on function public.share_list_by_email(text,uuid,text) to authenticated;
