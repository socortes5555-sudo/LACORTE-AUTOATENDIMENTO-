create or replace function private.lacorte_staff_add_simple_walkin(p_first_name text,p_last_name text,p_service_ids text[],p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_first text := trim(regexp_replace(coalesce(p_first_name,''),'\s+',' ','g')); v_last text := trim(regexp_replace(coalesce(p_last_name,''),'\s+',' ','g')); v_customer uuid; v_barber text; v_id uuid; v_existing public.lacorte_queue%rowtype; v_day date; v_number integer; v_ticket integer; v_count integer; v_total numeric;
begin
 select r.barber_id into v_barber from public.lacorte_user_roles r join public.barbers b on b.id=r.barber_id
 where r.user_id=auth.uid() and r.role in ('admin','barber') and b.active;
 if auth.uid() is null or v_barber is null then raise exception 'Acesso restrito à equipe ativa.'; end if;
 if length(v_first) not between 1 and 80 or length(v_last) not between 1 and 100 or length(v_first||' '||v_last)>100 then raise exception 'Informe nome e sobrenome (até 100 caracteres no total).'; end if;
 if p_request_id is null or p_service_ids is null or cardinality(p_service_ids) not between 1 and 13
 or array_position(p_service_ids,null) is not null or cardinality(p_service_ids)<>(select count(distinct s) from unnest(p_service_ids) s) then
 raise exception 'Selecione serviços válidos.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('lacorte-unregistered:'||p_request_id::text,0));
 select * into v_existing from public.lacorte_queue q where q.group_request_id=p_request_id limit 1;
 if found then
  if v_existing.barber_id is distinct from v_barber or not exists(select 1 from public.customers c where c.id=v_existing.customer_id and c.first_name=v_first and c.last_name=v_last and c.deleted_at is null) or (select array_agg(service_id order by service_id) from public.lacorte_queue_items i where i.queue_id=v_existing.id) is distinct from (select array_agg(s order by s) from unnest(p_service_ids) s) then
   raise exception 'Solicitação já utilizada.';
  end if;
  return jsonb_build_object('queue_id',v_existing.id,'status',v_existing.status);
 end if;
 perform 1 from public.services s where s.id=any(p_service_ids) order by s.id for share;
 select count(*),sum(s.price) into v_count,v_total from public.services s where s.id=any(p_service_ids) and s.active;
 if v_count<>cardinality(p_service_ids) then raise exception 'Serviço indisponível.'; end if;
 perform private.lacorte_expire_previous_queue();
 v_day:=(now() at time zone 'America/Sao_Paulo')::date;
 perform pg_advisory_xact_lock(hashtextextended('lacorte:'||v_day::text,0));
 select coalesce(max(q.queue_number),0)+1,coalesce(max(coalesce(q.group_ticket_number,q.queue_number)),0)+1 into v_number,v_ticket from public.lacorte_queue q where q.queue_date=v_day;
 insert into public.customers(first_name,last_name) values(v_first,v_last) returning id into v_customer;
 v_id:=gen_random_uuid();
 insert into public.lacorte_queue(id,customer_id,queue_date,queue_number,status,total_amount,gross_amount,commission_percent,commission_amount,group_id,group_ticket_number,group_request_id,participant_index,participant_name)
 values(v_id,v_customer,v_day,v_number,'waiting',v_total,v_total,0,0,v_id,v_ticket,p_request_id,1,v_first||' '||v_last);
 insert into public.lacorte_queue_items(queue_id,service_id,service_name,unit_price)
 select v_id,s.id,s.name,s.price from public.services s where s.id=any(p_service_ids);
 perform private.lacorte_start_service_internal(v_id);
 return jsonb_build_object('queue_id',v_id,'status','in_progress');
end;
$$;
revoke all on function private.lacorte_staff_add_simple_walkin(text,text,text[],uuid) from public,anon;
grant execute on function private.lacorte_staff_add_simple_walkin(text,text,text[],uuid) to authenticated;
create or replace function public.lacorte_staff_add_simple_walkin(p_first_name text,p_last_name text,p_service_ids text[],p_request_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select private.lacorte_staff_add_simple_walkin(p_first_name,p_last_name,p_service_ids,p_request_id);
$$;
revoke all on function public.lacorte_staff_add_simple_walkin(text,text,text[],uuid) from public,anon;
grant execute on function public.lacorte_staff_add_simple_walkin(text,text,text[],uuid) to authenticated;
