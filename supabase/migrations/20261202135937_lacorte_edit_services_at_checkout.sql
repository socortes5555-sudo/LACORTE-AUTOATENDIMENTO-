-- Serviços realizados podem ser corrigidos antes do fechamento, sem perder preços já contratados.
create table private.lacorte_checkout_service_edits (
 queue_id uuid primary key references public.lacorte_queue(id),
 previous_items jsonb not null, final_items jsonb not null,
 prepaid_amount numeric(10,2) not null default 0, refunded_amount numeric(10,2) not null default 0,
 edited_by uuid not null references auth.users(id), edited_at timestamptz not null default now()
);
alter table private.lacorte_checkout_service_edits enable row level security;
revoke all on private.lacorte_checkout_service_edits from public,anon,authenticated;

create or replace function private.lacorte_checkout_prepaid(p_queue_id uuid) returns numeric language sql security invoker set search_path='' as $$
 select coalesce((select b.amount from private.lacorte_bookings b where b.queue_id=q.id and b.status='arrived'),
 case when exists(select 1 from public.lacorte_whatsapp_orders o where o.status='approved' and (o.queue_id=q.id or o.queue_id=q.group_id or o.id=q.group_request_id)) then q.gross_amount else 0 end,0)
 from public.lacorte_queue q where q.id=p_queue_id;
$$;
revoke all on function private.lacorte_checkout_prepaid(uuid) from public,anon,authenticated;

create or replace function private.lacorte_checkout_context(p_queue_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare q public.lacorte_queue%rowtype;v_items jsonb;v_catalog jsonb;
begin
 if auth.uid() is null then raise exception 'Usuário não autenticado.';end if;
 select * into q from public.lacorte_queue where id=p_queue_id and status='in_progress';
 if not found or not (private.is_lacorte_admin() or private.is_lacorte_barber(q.barber_id)) then raise exception 'Atendimento indisponível para este profissional.';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.service_id,'name',i.service_name,'price',i.unit_price) order by i.created_at,i.id),'[]') into v_items from public.lacorte_queue_items i where i.queue_id=p_queue_id;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'price',s.price) order by s.name),'[]') into v_catalog from public.services s where s.active;
 return jsonb_build_object('items',v_items,'catalog',v_catalog,'prepaid_amount',private.lacorte_checkout_prepaid(p_queue_id));
end $$;
revoke all on function private.lacorte_checkout_context(uuid) from public,anon;
grant execute on function private.lacorte_checkout_context(uuid) to authenticated;
create or replace function public.lacorte_checkout_context(p_queue_id uuid) returns jsonb language sql security invoker set search_path='' as $$ select private.lacorte_checkout_context(p_queue_id); $$;
revoke all on function public.lacorte_checkout_context(uuid) from public,anon;
grant execute on function public.lacorte_checkout_context(uuid) to authenticated;

create or replace function private.lacorte_finish_checkout_edited(p_queue_id uuid,p_service_ids text[],p_discount_amount numeric,p_payments jsonb,p_observation text,p_products jsonb,p_refund_confirmed boolean)
returns void language plpgsql security definer set search_path='' as $$
declare q public.lacorte_queue%rowtype;v_prepaid numeric;v_net numeric;v_pix numeric;v_refund numeric;v_gross numeric;v_previous jsonb;v_final jsonb;
begin
 if auth.uid() is null then raise exception 'Usuário não autenticado.';end if;
 select * into q from public.lacorte_queue where id=p_queue_id and status='in_progress' for update;
 if not found or not (private.is_lacorte_admin() or private.is_lacorte_barber(q.barber_id)) then raise exception 'Atendimento indisponível para este profissional.';end if;
 if p_service_ids is null or cardinality(p_service_ids) not between 1 and 25 or array_position(p_service_ids,null) is not null or cardinality(p_service_ids)<>(select count(distinct x) from unnest(p_service_ids)x) then raise exception 'Selecione de 1 a 25 serviços diferentes.';end if;
 v_prepaid:=coalesce(private.lacorte_checkout_prepaid(p_queue_id),0);
 select coalesce(jsonb_agg(jsonb_build_object('id',i.service_id,'name',i.service_name,'price',i.unit_price) order by i.service_id),'[]') into v_previous from public.lacorte_queue_items i where i.queue_id=p_queue_id;
 perform 1 from public.services s where s.id=any(p_service_ids) order by s.id for share;
 if exists(select 1 from unnest(p_service_ids) x(id) where not exists(select 1 from public.lacorte_queue_items i where i.queue_id=p_queue_id and i.service_id=x.id) and not exists(select 1 from public.services s where s.id=x.id and s.active)) then raise exception 'Um serviço adicionado não está disponível. Atualize a comanda.';end if;
 -- Se o serviço coberto pelo plano não foi realizado, devolve a reserva de crédito antes da finalização.
 update public.lacorte_plan_cut_reservations r set status='released',released_at=now() where r.queue_id=p_queue_id and r.status='reserved' and not(r.service_id=any(p_service_ids));
 delete from public.lacorte_queue_items i where i.queue_id=p_queue_id and not(i.service_id=any(p_service_ids));
 insert into public.lacorte_queue_items(queue_id,service_id,service_name,unit_price) select p_queue_id,s.id,s.name,s.price from public.services s where s.id=any(p_service_ids) and s.active and not exists(select 1 from public.lacorte_queue_items i where i.queue_id=p_queue_id and i.service_id=s.id);
 select coalesce(sum(i.unit_price),0),coalesce(jsonb_agg(jsonb_build_object('id',i.service_id,'name',i.service_name,'price',i.unit_price) order by i.service_id),'[]') into v_gross,v_final from public.lacorte_queue_items i where i.queue_id=p_queue_id;
 update public.lacorte_queue set gross_amount=v_gross,total_amount=v_gross where id=p_queue_id;
 -- Usa o fechamento existente, inclusive estoque, comissões e formas de pagamento. Tudo é atômico.
 perform private.lacorte_finish_service_details_with_products_internal(p_queue_id,p_discount_amount,p_payments,p_observation,p_products);
 select total_amount into v_net from public.lacorte_queue where id=p_queue_id;
 select coalesce(sum(p.amount),0) into v_pix from public.lacorte_queue_payments p where p.queue_id=p_queue_id and p.payment_method='pix';
 v_refund:=greatest(v_prepaid-v_net,0);
 if v_prepaid>0 and v_pix<least(v_prepaid,v_net) then raise exception 'Mantenha o Pix já recebido na comanda. Registre apenas a diferença em outra forma de pagamento.';end if;
 if v_refund>0 and p_refund_confirmed is distinct from true then raise exception 'Confirme a devolução manual da diferença ao cliente antes de concluir.';end if;
 if v_previous is distinct from v_final or v_refund>0 then insert into private.lacorte_checkout_service_edits(queue_id,previous_items,final_items,prepaid_amount,refunded_amount,edited_by) values(p_queue_id,v_previous,v_final,v_prepaid,v_refund,auth.uid());end if;
end $$;
revoke all on function private.lacorte_finish_checkout_edited(uuid,text[],numeric,jsonb,text,jsonb,boolean) from public,anon;
grant execute on function private.lacorte_finish_checkout_edited(uuid,text[],numeric,jsonb,text,jsonb,boolean) to authenticated;
create or replace function public.lacorte_finish_checkout_edited(p_queue_id uuid,p_service_ids text[],p_discount_amount numeric,p_payments jsonb,p_observation text,p_products jsonb,p_refund_confirmed boolean default false) returns void language sql security invoker set search_path='' as $$ select private.lacorte_finish_checkout_edited(p_queue_id,p_service_ids,p_discount_amount,p_payments,p_observation,p_products,p_refund_confirmed); $$;
revoke all on function public.lacorte_finish_checkout_edited(uuid,text[],numeric,jsonb,text,jsonb,boolean) from public,anon;
grant execute on function public.lacorte_finish_checkout_edited(uuid,text[],numeric,jsonb,text,jsonb,boolean) to authenticated;
