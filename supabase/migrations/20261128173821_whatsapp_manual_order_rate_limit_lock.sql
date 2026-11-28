-- Serialize pending-order limit checks per customer.
-- This is additive and preserves all existing orders and RPC permissions.
create or replace function public.lacorte_whatsapp_request(p_service_id text)
returns table(order_id uuid, service_name text, amount numeric)
language plpgsql security definer set search_path='pg_catalog','public','pg_temp'
as $$
declare
  v_customer uuid;
  v_service public.services%rowtype;
  v_order uuid;
begin
  if auth.uid() is null then
    raise exception 'Autenticação obrigatória';
  end if;

  select id into v_customer
  from public.customers
  where user_id=auth.uid() and deleted_at is null
  order by created_at
  limit 1;

  if v_customer is null then
    raise exception 'Cadastro de cliente não encontrado';
  end if;

  -- Serialize requests for this customer before checking the daily cap.
  perform pg_advisory_xact_lock(
    hashtextextended('lacorte:whatsapp-order:' || v_customer::text, 0)
  );

  select * into v_service
  from public.services
  where id=p_service_id and active=true;

  if not found then
    raise exception 'Serviço indisponível';
  end if;

  -- Limit open requests to three per customer in a rolling 24-hour window.
  if (
    select count(*)
    from public.lacorte_whatsapp_orders
    where customer_id=v_customer
      and status='awaiting_payment'
      and created_at>now()-interval '1 day'
  ) >= 3 then
    raise exception 'Limite de pedidos pendentes atingido';
  end if;

  insert into public.lacorte_whatsapp_orders(customer_id,service_id,service_name,amount)
  values(v_customer,v_service.id,v_service.name,v_service.price)
  returning id into v_order;

  return query select v_order,v_service.name,v_service.price;
end
$$;

revoke all on function public.lacorte_whatsapp_request(text) from public,anon;
grant execute on function public.lacorte_whatsapp_request(text) to authenticated;
