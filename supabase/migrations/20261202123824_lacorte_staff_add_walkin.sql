create or replace function private.lacorte_staff_add_walkin(p_name text,p_phone text,p_service_ids text[],p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_name text := trim(regexp_replace(coalesce(p_name,''),'\s+',' ','g'));
  v_phone text := regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  v_customer uuid;
  v_deleted timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1 from public.lacorte_user_roles r
    left join public.barbers b on b.id=r.barber_id
    where r.user_id=auth.uid() and (r.role='admin' or (r.role='barber' and b.active is true))
  ) then raise exception 'Acesso restrito à equipe ativa.'; end if;
  if length(v_phone) in (12,13) and left(v_phone,2)='55' then v_phone:=substr(v_phone,3); end if;
  if length(v_name) not between 2 and 100 or v_phone !~ '^[0-9]{10,11}$' then
    raise exception 'Informe nome e telefone válido com DDD.';
  end if;
  if p_request_id is null or p_service_ids is null or cardinality(p_service_ids) not between 1 and 13 then
    raise exception 'Selecione os serviços do atendimento.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lacorte-walkin-phone:'||v_phone,0));
  select c.id,c.deleted_at into v_customer,v_deleted from public.customers c
    where regexp_replace(coalesce(c.phone,''),'[^0-9]','','g') in (v_phone,'55'||v_phone)
    order by c.deleted_at nulls first,c.created_at limit 1 for update;
  if v_customer is null then
    insert into public.customers(first_name,last_name,phone)
      values(split_part(v_name,' ',1),trim(substr(v_name,length(split_part(v_name,' ',1))+1)),v_phone)
      on conflict(phone) do nothing;
    select c.id,c.deleted_at into v_customer,v_deleted from public.customers c where c.phone=v_phone for update;
  end if;
  if v_deleted is not null then raise exception 'Este telefone pertence a um cadastro removido. Consulte o administrador.'; end if;
  return public.lacorte_create_queue_group_kiosk(v_customer,p_request_id,
    jsonb_build_array(jsonb_build_object('service_ids',to_jsonb(p_service_ids))));
end;
$$;
revoke all on function private.lacorte_staff_add_walkin(text,text,text[],uuid) from public,anon;
grant execute on function private.lacorte_staff_add_walkin(text,text,text[],uuid) to authenticated;
create or replace function public.lacorte_staff_add_walkin(p_name text,p_phone text,p_service_ids text[],p_request_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.lacorte_staff_add_walkin(p_name,p_phone,p_service_ids,p_request_id);
$$;
revoke all on function public.lacorte_staff_add_walkin(text,text,text[],uuid) from public,anon;
grant execute on function public.lacorte_staff_add_walkin(text,text,text[],uuid) to authenticated;
