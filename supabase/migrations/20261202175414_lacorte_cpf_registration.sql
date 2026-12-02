-- CPF data is deliberately separate from customer, queue and order payloads.
create table public.lacorte_customer_cpfs (
  customer_id uuid primary key references public.customers(id) on delete cascade,
  cpf text not null check (cpf ~ '^[0-9]{11}$'),
  created_at timestamptz not null default now()
);
create table public.lacorte_completed_service_cpfs (
  queue_id uuid primary key references public.lacorte_queue(id) on delete cascade,
  cpf text not null check (cpf ~ '^[0-9]{11}$')
);
alter table public.lacorte_customer_cpfs enable row level security;
alter table public.lacorte_completed_service_cpfs enable row level security;
revoke all on public.lacorte_customer_cpfs, public.lacorte_completed_service_cpfs from public, anon, authenticated;
grant select on public.lacorte_customer_cpfs, public.lacorte_completed_service_cpfs to authenticated;
create function private.lacorte_cpf_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists(select 1 from public.lacorte_user_roles where user_id=auth.uid() and role='admin')
$$;
revoke all on function private.lacorte_cpf_is_admin() from public, anon;
grant execute on function private.lacorte_cpf_is_admin() to authenticated;
create policy cpf_admin_read on public.lacorte_customer_cpfs for select to authenticated
  using ((select private.lacorte_cpf_is_admin()));
create policy service_cpf_admin_read on public.lacorte_completed_service_cpfs for select to authenticated
  using ((select private.lacorte_cpf_is_admin()));

create function private.lacorte_normalize_cpf(p_cpf text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := regexp_replace(coalesce(p_cpf,''),'[^0-9]','','g'); s integer; d integer; i integer;
begin
  if v !~ '^[0-9]{11}$' or v = repeat(left(v,1),11) then raise exception 'Informe um CPF válido.'; end if;
  for d in 10..11 loop
    s := 0;
    for i in 1..(d-1) loop s := s + substr(v,i,1)::integer * (d+1-i); end loop;
    if (case when s%11 < 2 then 0 else 11-s%11 end) <> substr(v,d,1)::integer then
      raise exception 'Informe um CPF válido.';
    end if;
  end loop;
  return v;
end $$;
revoke all on function private.lacorte_normalize_cpf(text) from public, anon, authenticated;

create function private.lacorte_save_cpf(p_customer_id uuid,p_cpf text) returns void
language plpgsql set search_path = '' as $$
begin
  insert into public.lacorte_customer_cpfs(customer_id,cpf)
  values(p_customer_id,private.lacorte_normalize_cpf(p_cpf)) on conflict(customer_id) do nothing;
end $$;
revoke all on function private.lacorte_save_cpf(uuid,text) from public, anon, authenticated;

-- Kiosk registration is atomic and callable only by the trusted edge function.
create function public.lacorte_kiosk_register_cpf(p_first_name text,p_last_name text,p_phone text,p_birth_date date,p_cpf text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.customers%rowtype;
begin
  perform private.lacorte_normalize_cpf(p_cpf);
  insert into public.customers(first_name,last_name,phone,birth_date,email,user_id,must_change_password)
  values(p_first_name,p_last_name,p_phone,p_birth_date,null,null,false) returning * into c;
  perform private.lacorte_save_cpf(c.id,p_cpf);
  return jsonb_build_object('id',c.id,'first_name',c.first_name,'last_name',c.last_name,'phone',c.phone,'birth_date',c.birth_date);
end $$;
revoke all on function public.lacorte_kiosk_register_cpf(text,text,text,date,text) from public, anon, authenticated;
grant execute on function public.lacorte_kiosk_register_cpf(text,text,text,date,text) to service_role;

create function private.lacorte_online_register_cpf(p_first_name text,p_last_name text,p_phone text,p_birth_date date,p_cpf text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro.'; end if;
  perform private.lacorte_normalize_cpf(p_cpf);
  v_id := public.lacorte_online_register_customer(p_first_name,p_last_name,p_phone,p_birth_date);
  if not exists(select 1 from public.customers where id=v_id and user_id=auth.uid() and deleted_at is null) then
    raise exception 'Cadastro não encontrado.';
  end if;
  perform private.lacorte_save_cpf(v_id,p_cpf);
  return v_id;
end $$;
revoke all on function private.lacorte_online_register_cpf(text,text,text,date,text) from public, anon;
grant execute on function private.lacorte_online_register_cpf(text,text,text,date,text) to authenticated;
create function public.lacorte_online_register_cpf(p_first_name text,p_last_name text,p_phone text,p_birth_date date,p_cpf text)
returns uuid language sql set search_path = '' as $$ select private.lacorte_online_register_cpf(p_first_name,p_last_name,p_phone,p_birth_date,p_cpf) $$;
revoke all on function public.lacorte_online_register_cpf(text,text,text,date,text) from public, anon;
grant execute on function public.lacorte_online_register_cpf(text,text,text,date,text) to authenticated;

create function private.lacorte_walkin_cpf(p_name text,p_phone text,p_service_ids text[],p_request_id uuid,p_cpf text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb; v_customer uuid; v_phone text := regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
begin
  if auth.uid() is null or not exists(select 1 from public.lacorte_user_roles r left join public.barbers b on b.id=r.barber_id where r.user_id=auth.uid() and (r.role='admin' or (r.role='barber' and b.active))) then
    raise exception 'Acesso restrito à equipe ativa.';
  end if;
  perform private.lacorte_normalize_cpf(p_cpf);
  if length(v_phone) in (12,13) and left(v_phone,2)='55' then v_phone := substr(v_phone,3); end if;
  v_result := private.lacorte_staff_add_walkin(p_name,p_phone,p_service_ids,p_request_id);
  select c.id into strict v_customer from public.customers c where c.deleted_at is null and regexp_replace(coalesce(c.phone,''),'[^0-9]','','g') in (v_phone,'55'||v_phone);
  perform private.lacorte_save_cpf(v_customer,p_cpf);
  return v_result;
end $$;
revoke all on function private.lacorte_walkin_cpf(text,text,text[],uuid,text) from public, anon;
grant execute on function private.lacorte_walkin_cpf(text,text,text[],uuid,text) to authenticated;
create function public.lacorte_walkin_cpf(p_name text,p_phone text,p_service_ids text[],p_request_id uuid,p_cpf text)
returns jsonb language sql set search_path = '' as $$ select private.lacorte_walkin_cpf(p_name,p_phone,p_service_ids,p_request_id,p_cpf) $$;
revoke all on function public.lacorte_walkin_cpf(text,text,text[],uuid,text) from public, anon;
grant execute on function public.lacorte_walkin_cpf(text,text,text[],uuid,text) to authenticated;

-- Preserve the CPF at service completion, without modifying any shared queue columns.
create function private.lacorte_snapshot_service_cpf() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='completed' then
    insert into public.lacorte_completed_service_cpfs(queue_id,cpf)
    select new.id,c.cpf from public.lacorte_customer_cpfs c where c.customer_id=new.customer_id
    on conflict(queue_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.lacorte_snapshot_service_cpf() from public, anon, authenticated;
create trigger lacorte_snapshot_service_cpf after insert or update of status on public.lacorte_queue
for each row execute function private.lacorte_snapshot_service_cpf();

create function private.lacorte_admin_order_cpfs(p_order_ids uuid[]) returns table(order_id uuid,cpf text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.lacorte_cpf_is_admin() then raise exception 'Acesso restrito ao administrador.'; end if;
  return query select o.id,c.cpf from public.lacorte_whatsapp_orders o join public.lacorte_customer_cpfs c on c.customer_id=o.customer_id where o.id=any(p_order_ids);
end $$;
revoke all on function private.lacorte_admin_order_cpfs(uuid[]) from public, anon;
grant execute on function private.lacorte_admin_order_cpfs(uuid[]) to authenticated;
create function public.lacorte_admin_order_cpfs(p_order_ids uuid[]) returns table(order_id uuid,cpf text)
language sql stable set search_path = '' as $$ select * from private.lacorte_admin_order_cpfs(p_order_ids) $$;
revoke all on function public.lacorte_admin_order_cpfs(uuid[]) from public, anon;
grant execute on function public.lacorte_admin_order_cpfs(uuid[]) to authenticated;

create function private.lacorte_admin_booking_cpfs(p_booking_ids uuid[]) returns table(booking_id uuid,cpf text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.lacorte_cpf_is_admin() then raise exception 'Acesso restrito ao administrador.'; end if;
  return query select b.id,c.cpf from private.lacorte_bookings b join public.lacorte_customer_cpfs c on c.customer_id=b.customer_id where b.id=any(p_booking_ids);
end $$;
revoke all on function private.lacorte_admin_booking_cpfs(uuid[]) from public, anon;
grant execute on function private.lacorte_admin_booking_cpfs(uuid[]) to authenticated;
create function public.lacorte_admin_booking_cpfs(p_booking_ids uuid[]) returns table(booking_id uuid,cpf text)
language sql stable set search_path = '' as $$ select * from private.lacorte_admin_booking_cpfs(p_booking_ids) $$;
revoke all on function public.lacorte_admin_booking_cpfs(uuid[]) from public, anon;
grant execute on function public.lacorte_admin_booking_cpfs(uuid[]) to authenticated;
