create or replace function private.lacorte_add_existing_walkin_group(
  p_customer_id uuid, p_participants jsonb, p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.lacorte_walkin_staff_allowed() then
    raise exception 'Acesso restrito à equipe ativa.';
  end if;
  if p_customer_id is null or p_request_id is null or jsonb_typeof(p_participants) is distinct from 'array' then
    raise exception 'Informe de uma a seis pessoas e selecione o cliente.';
  end if;
  if jsonb_array_length(p_participants) not between 1 and 6 then
    raise exception 'Informe de uma a seis pessoas.';
  end if;
  perform 1 from public.customers c
   where c.id=p_customer_id and c.deleted_at is null
   for update;
  if not found then raise exception 'Cadastro não encontrado ou removido.'; end if;
  return public.lacorte_create_queue_group_kiosk(p_customer_id,p_request_id,p_participants);
end;
$$;
revoke all on function private.lacorte_add_existing_walkin_group(uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function private.lacorte_add_existing_walkin_group(uuid,jsonb,uuid) to authenticated;

create or replace function public.lacorte_add_existing_walkin_group(
  p_customer_id uuid, p_participants jsonb, p_request_id uuid
)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.lacorte_add_existing_walkin_group(p_customer_id,p_participants,p_request_id); $$;
revoke all on function public.lacorte_add_existing_walkin_group(uuid,jsonb,uuid) from public,anon;
grant execute on function public.lacorte_add_existing_walkin_group(uuid,jsonb,uuid) to authenticated;

create or replace function private.lacorte_walkin_cpf_group(
  p_name text, p_phone text, p_participants jsonb, p_request_id uuid, p_cpf text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := trim(regexp_replace(coalesce(p_name,''),'\s+',' ','g'));
  v_phone text := regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  v_customer uuid;
  v_deleted timestamptz;
begin
  if not private.lacorte_walkin_staff_allowed() then raise exception 'Acesso restrito à equipe ativa.'; end if;
  perform private.lacorte_normalize_cpf(p_cpf);
  if length(v_phone) in (12,13) and left(v_phone,2)='55' then v_phone:=substr(v_phone,3); end if;
  if length(v_name) not between 2 and 100 or v_phone !~ '^[0-9]{10,11}$' then
    raise exception 'Informe nome e telefone válido com DDD.';
  end if;
  if p_request_id is null or jsonb_typeof(p_participants) is distinct from 'array' then
    raise exception 'Informe as pessoas da mesma senha.';
  end if;
  if jsonb_array_length(p_participants) not between 1 and 6 then raise exception 'Informe de uma a seis pessoas.'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lacorte-walkin-phone:'||v_phone,0));
  select c.id,c.deleted_at into v_customer,v_deleted
  from public.customers c
  where regexp_replace(coalesce(c.phone,''),'[^0-9]','','g') in (v_phone,'55'||v_phone)
  order by c.deleted_at nulls first,c.created_at limit 1 for update;

  if v_customer is null then
    insert into public.customers(first_name,last_name,phone)
    values(split_part(v_name,' ',1),trim(substr(v_name,length(split_part(v_name,' ',1))+1)),v_phone)
    on conflict(phone) do nothing;
    select c.id,c.deleted_at into v_customer,v_deleted from public.customers c where c.phone=v_phone for update;
  end if;
  if v_customer is null then raise exception 'Não foi possível localizar ou criar o cadastro.'; end if;
  if v_deleted is not null then raise exception 'Este telefone pertence a um cadastro removido. Consulte o administrador.'; end if;
  perform private.lacorte_save_cpf(v_customer,p_cpf);
  return public.lacorte_create_queue_group_kiosk(v_customer,p_request_id,p_participants);
end;
$$;
revoke all on function private.lacorte_walkin_cpf_group(text,text,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function private.lacorte_walkin_cpf_group(text,text,jsonb,uuid,text) to authenticated;

create or replace function public.lacorte_walkin_cpf_group(
  p_name text, p_phone text, p_participants jsonb, p_request_id uuid, p_cpf text
)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.lacorte_walkin_cpf_group(p_name,p_phone,p_participants,p_request_id,p_cpf); $$;
revoke all on function public.lacorte_walkin_cpf_group(text,text,jsonb,uuid,text) from public,anon;
grant execute on function public.lacorte_walkin_cpf_group(text,text,jsonb,uuid,text) to authenticated;
