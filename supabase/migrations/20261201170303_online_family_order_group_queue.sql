create or replace function private.lacorte_whatsapp_request_family(p_participants jsonb)
returns table(order_id uuid,service_name text,amount numeric)
language plpgsql security definer set search_path='pg_catalog','public','pg_temp'
as $$
declare v_customer uuid; v_customer_name text; v_person jsonb; v_name text; v_index int:=0; v_ids text[]; v_items jsonb:='[]'; v_each jsonb; v_names text[]:='{}'; v_label text; v_total numeric:=0; v_sub numeric; v_first text; v_order uuid; v_day date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if auth.uid() is null then raise exception 'Autenticação obrigatória'; end if;
 select c.id,trim(concat_ws(' ',c.first_name,c.last_name)) into v_customer,v_customer_name from public.customers c where c.user_id=auth.uid() and c.deleted_at is null order by c.created_at limit 1;
 if v_customer is null then raise exception 'Cadastro não encontrado'; end if;
 if jsonb_typeof(p_participants) is distinct from 'array' then raise exception 'Informe as pessoas e seus serviços'; end if;
 if jsonb_array_length(p_participants) not between 1 and 6 then raise exception 'Adicione de uma a seis pessoas'; end if;
 perform pg_advisory_xact_lock(hashtextextended('lacorte-online-order:'||v_customer::text,0));
 for v_person in select value from jsonb_array_elements(p_participants) loop
  v_index:=v_index+1;
  if jsonb_typeof(v_person->'service_ids') is distinct from 'array' then raise exception 'Selecione serviços para cada pessoa'; end if;
  if jsonb_array_length(v_person->'service_ids') not between 1 and 25 then raise exception 'Selecione serviços para cada pessoa'; end if;
  select array_agg(value) into v_ids from jsonb_array_elements_text(v_person->'service_ids');
  if cardinality(v_ids)<>(select count(distinct x) from unnest(v_ids) x) then raise exception 'Não repita serviços para a mesma pessoa'; end if;
  v_name:=case when v_index=1 then v_customer_name else trim(coalesce(v_person->>'name','')) end;
  if length(v_name) not between 1 and 100 then raise exception 'Informe o nome de cada pessoa'; end if;
  select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'price',s.price,'participant_index',v_index,'participant_name',v_name) order by u.n),string_agg(s.name,' + ' order by u.n),sum(s.price) into v_each,v_label,v_sub from unnest(v_ids) with ordinality u(id,n) join public.services s on s.id=u.id and s.active;
  if jsonb_array_length(coalesce(v_each,'[]'))<>cardinality(v_ids) then raise exception 'Serviço indisponível'; end if;
  if v_index=1 then v_first:=v_ids[1]; end if;
  v_items:=v_items||v_each;v_total:=v_total+v_sub;v_names:=array_append(v_names,v_name||': '||v_label);
 end loop;
 update public.lacorte_whatsapp_orders o set status='cancelled' where o.customer_id=v_customer and o.status='awaiting_payment' and (o.created_at at time zone 'America/Sao_Paulo')::date<v_day;
 if (select count(*) from public.lacorte_whatsapp_orders o where o.customer_id=v_customer and o.status='awaiting_payment' and (o.created_at at time zone 'America/Sao_Paulo')::date=v_day)>=3 then raise exception 'Limite de pedidos pendentes atingido'; end if;
 v_label:=array_to_string(v_names,E'\n');
 insert into public.lacorte_whatsapp_orders(customer_id,service_id,service_name,amount,service_items) values(v_customer,v_first,v_label,v_total,v_items) returning id into v_order;
 return query select v_order,v_label,v_total;
end $$;
revoke all on function private.lacorte_whatsapp_request_family(jsonb) from public,anon;
grant execute on function private.lacorte_whatsapp_request_family(jsonb) to authenticated;
create or replace function public.lacorte_whatsapp_request_family(p_participants jsonb)
returns table(order_id uuid,service_name text,amount numeric)
language sql security invoker set search_path=''
as $$ select * from private.lacorte_whatsapp_request_family(p_participants); $$;
revoke all on function public.lacorte_whatsapp_request_family(jsonb) from public,anon;
grant execute on function public.lacorte_whatsapp_request_family(jsonb) to authenticated;

create or replace function public.lacorte_whatsapp_approve(p_order_id uuid)
returns table(ticket_number integer,queue_id uuid,queue_date date)
language plpgsql security definer set search_path='pg_catalog','public','pg_temp'
as $$
declare v_order public.lacorte_whatsapp_orders%rowtype; v_day date; v_ticket int; v_number int; v_queue uuid; v_group uuid; v_items jsonb; v_person record; v_family boolean;
begin
 if auth.uid() is null or not exists(select 1 from public.lacorte_user_roles where user_id=auth.uid() and role='admin') then raise exception 'Acesso restrito ao administrador'; end if;
 select * into v_order from public.lacorte_whatsapp_orders where id=p_order_id for update;
 if not found then raise exception 'Pedido não encontrado'; end if;
 v_day:=(now() at time zone 'America/Sao_Paulo')::date;
 if (v_order.created_at at time zone 'America/Sao_Paulo')::date<>v_day then raise exception 'Pedido expirado na virada do dia. Solicite novo pedido'; end if;
 if v_order.status='approved' then return query select coalesce(q.group_ticket_number,q.queue_number),q.id,q.queue_date from public.lacorte_queue q where q.id=v_order.queue_id;return;end if;
 if v_order.status<>'awaiting_payment' then raise exception 'Pedido não pode ser aprovado'; end if;
 perform private.lacorte_expire_previous_queue();
 perform pg_advisory_xact_lock(hashtextextended('lacorte:'||v_day::text,0));
 select coalesce(max(greatest(q.queue_number,coalesce(q.group_ticket_number,0))),0)+1 into v_ticket from public.lacorte_queue q where q.queue_date=v_day;
 v_items:=coalesce(v_order.service_items,jsonb_build_array(jsonb_build_object('id',v_order.service_id,'name',v_order.service_name,'price',v_order.amount)));
 v_family:=exists(select 1 from jsonb_array_elements(v_items) x where x ? 'participant_index');
 if v_family then
  v_group:=gen_random_uuid();v_number:=v_ticket;
  for v_person in select (x->>'participant_index')::int idx,max(x->>'participant_name') name,sum((x->>'price')::numeric) total from jsonb_array_elements(v_items) x group by 1 order by 1 loop
   v_queue:=case when v_person.idx=1 then v_group else gen_random_uuid() end;
   insert into public.lacorte_queue(id,customer_id,queue_date,queue_number,status,total_amount,commission_percent,commission_amount,payment_method,gross_amount,observation,group_id,group_ticket_number,group_request_id,participant_index,participant_name)
   values(v_queue,v_order.customer_id,v_day,v_number,'waiting',v_person.total,0,0,'pix',v_person.total,'Pix online confirmado manualmente pelo administrador',v_group,v_ticket,p_order_id,v_person.idx,v_person.name);
   insert into public.lacorte_queue_items(queue_id,service_id,service_name,unit_price)
   select v_queue,x->>'id',x->>'name',(x->>'price')::numeric from jsonb_array_elements(v_items) x where (x->>'participant_index')::int=v_person.idx;
   v_number:=v_number+1;
  end loop;
  v_queue:=v_group;
 else
  insert into public.lacorte_queue(customer_id,queue_date,queue_number,status,total_amount,commission_percent,commission_amount,payment_method,gross_amount,observation)
  values(v_order.customer_id,v_day,v_ticket,'waiting',v_order.amount,0,0,'pix',v_order.amount,'Pix online confirmado manualmente pelo administrador') returning id into v_queue;
  insert into public.lacorte_queue_items(queue_id,service_id,service_name,unit_price)
  select v_queue,x.id,x.name,x.price from jsonb_to_recordset(v_items) x(id text,name text,price numeric);
 end if;
 update public.lacorte_whatsapp_orders set status='approved',queue_id=v_queue,approved_by=auth.uid(),approved_at=now() where id=p_order_id;
 return query select v_ticket,v_queue,v_day;
end $$;
revoke all on function public.lacorte_whatsapp_approve(uuid) from public,anon;
grant execute on function public.lacorte_whatsapp_approve(uuid) to authenticated;

create or replace function public.lacorte_whatsapp_my_orders_v2()
returns table(order_id uuid,status text,ticket_number integer,service_name text,amount numeric,queue_status text)
language sql security definer set search_path='pg_catalog','public','pg_temp'
as $$ select o.id,o.status::text,coalesce(q.group_ticket_number,q.queue_number),o.service_name,o.amount,
 case when q.group_id is null then case when q.status in ('waiting','in_progress') and q.queue_date<>(now() at time zone 'America/Sao_Paulo')::date then 'expired' else q.status::text end
 when q.queue_date<>(now() at time zone 'America/Sao_Paulo')::date and g.active then 'expired'
 when g.in_progress then 'in_progress' when g.waiting then 'waiting' when g.completed then 'completed' else 'cancelled' end
 from public.lacorte_whatsapp_orders o join public.customers c on c.id=o.customer_id left join public.lacorte_queue q on q.id=o.queue_id
 left join lateral(select bool_or(x.status in ('waiting','in_progress')) active,bool_or(x.status='in_progress') in_progress,bool_or(x.status='waiting') waiting,bool_or(x.status='completed') completed from public.lacorte_queue x where x.group_id=q.group_id) g on q.group_id is not null
 where c.user_id=auth.uid() order by o.created_at desc limit 20 $$;

create or replace function public.lacorte_online_queue_estimate()
returns table(ticket_number integer,people_ahead bigint,estimated_minutes integer,queue_status text)
language plpgsql security definer set search_path='pg_catalog','public','pg_temp'
as $$
declare v_queue public.lacorte_queue%rowtype;v_ahead bigint;v_minutes int;
begin
 if auth.uid() is null then raise exception 'Autenticação obrigatória'; end if;
 select x.* into v_queue from public.lacorte_whatsapp_orders o join public.customers c on c.id=o.customer_id join public.lacorte_queue q on q.id=o.queue_id join public.lacorte_queue x on x.id=q.id or (q.group_id is not null and x.group_id=q.group_id)
 where c.user_id=auth.uid() and o.status='approved' and x.queue_date=(now() at time zone 'America/Sao_Paulo')::date and x.status in ('waiting','in_progress')
 order by o.approved_at desc,(x.status='in_progress') desc,x.queue_number limit 1;
 if not found then return;end if;
 if v_queue.status='in_progress' then v_ahead:=0;v_minutes:=0;
 else select p.people_ahead,p.estimated_minutes into v_ahead,v_minutes from public.lacorte_online_wait_preview(v_queue.queue_number) p;end if;
 return query select coalesce(v_queue.group_ticket_number,v_queue.queue_number),v_ahead,v_minutes,v_queue.status::text;
end $$;