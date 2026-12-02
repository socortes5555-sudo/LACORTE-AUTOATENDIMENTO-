-- Search and re-use existing customer records without ever reading CPF.
create function private.lacorte_walkin_staff_allowed() returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists (
    select 1 from public.lacorte_user_roles r left join public.barbers b on b.id=r.barber_id
    where r.user_id=auth.uid() and (r.role='admin' or (r.role='barber' and b.active is true))
  )
$$;
revoke all on function private.lacorte_walkin_staff_allowed() from public,anon,authenticated;

create function private.lacorte_search_walkin_customer(p_query text)
returns table(customer_id uuid,customer_name text,phone text)
language plpgsql stable security definer set search_path='' as $$
declare
  q text := trim(coalesce(p_query,''));
  digits text := regexp_replace(q,'[^0-9]','','g');
  name_query text := translate(lower(q),'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc');
begin
  if not private.lacorte_walkin_staff_allowed() then raise exception 'Acesso restrito à equipe ativa.'; end if;
  if length(q)>120 then raise exception 'Busca muito longa.'; end if;
  if q ~ '^[0-9+(). -]+$' then
    if length(digits)<4 then return; end if;
    if length(digits) in (12,13) and left(digits,2)='55' then digits:=substr(digits,3); end if;
    return query select c.id,trim(concat_ws(' ',c.first_name,c.last_name)),c.phone
      from public.customers c where c.deleted_at is null and strpos(regexp_replace(coalesce(c.phone,''),'[^0-9]','','g'),digits)>0
      order by (regexp_replace(coalesce(c.phone,''),'[^0-9]','','g') in (digits,'55'||digits)) desc,c.first_name,c.last_name,c.id limit 15;
  else
    if length(name_query)<3 then return; end if;
    return query select c.id,trim(concat_ws(' ',c.first_name,c.last_name)),c.phone
      from public.customers c where c.deleted_at is null and
      strpos(translate(lower(trim(concat_ws(' ',c.first_name,c.last_name))),'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc'),name_query)>0
      order by c.first_name,c.last_name,c.id limit 15;
  end if;
end $$;
revoke all on function private.lacorte_search_walkin_customer(text) from public,anon;
grant execute on function private.lacorte_search_walkin_customer(text) to authenticated;
create function public.lacorte_search_walkin_customer(p_query text)
returns table(customer_id uuid,customer_name text,phone text)
language sql stable security invoker set search_path='' as $$ select * from private.lacorte_search_walkin_customer(p_query) $$;
revoke all on function public.lacorte_search_walkin_customer(text) from public,anon;
grant execute on function public.lacorte_search_walkin_customer(text) to authenticated;

create function private.lacorte_add_existing_walkin(p_customer_id uuid,p_service_ids text[],p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.lacorte_walkin_staff_allowed() then raise exception 'Acesso restrito à equipe ativa.'; end if;
  if p_customer_id is null or p_request_id is null or p_service_ids is null or cardinality(p_service_ids) not between 1 and 13 then
    raise exception 'Selecione o cliente e os serviços do atendimento.';
  end if;
  perform 1 from public.customers c where c.id=p_customer_id and c.deleted_at is null for update;
  if not found then raise exception 'Cadastro não encontrado ou removido.'; end if;
  return public.lacorte_create_queue_group_kiosk(p_customer_id,p_request_id,
    jsonb_build_array(jsonb_build_object('service_ids',to_jsonb(p_service_ids))));
end $$;
revoke all on function private.lacorte_add_existing_walkin(uuid,text[],uuid) from public,anon;
grant execute on function private.lacorte_add_existing_walkin(uuid,text[],uuid) to authenticated;
create function public.lacorte_add_existing_walkin(p_customer_id uuid,p_service_ids text[],p_request_id uuid)
returns jsonb language sql security invoker set search_path='' as $$ select private.lacorte_add_existing_walkin(p_customer_id,p_service_ids,p_request_id) $$;
revoke all on function public.lacorte_add_existing_walkin(uuid,text[],uuid) from public,anon;
grant execute on function public.lacorte_add_existing_walkin(uuid,text[],uuid) to authenticated;
