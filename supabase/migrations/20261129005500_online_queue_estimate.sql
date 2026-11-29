-- Estimativa informativa para o próprio cliente autenticado, sem expor a fila de terceiros.
create or replace function public.lacorte_online_queue_estimate()
returns table(ticket_number integer, people_ahead bigint, estimated_minutes integer, queue_status text)
language plpgsql security definer set search_path='pg_catalog','public','pg_temp'
as $$
declare v_queue public.lacorte_queue%rowtype; v_ahead bigint;
begin
 if auth.uid() is null then raise exception 'Autenticação obrigatória'; end if;
 select q.* into v_queue from public.lacorte_whatsapp_orders o
 join public.customers c on c.id=o.customer_id
 join public.lacorte_queue q on q.id=o.queue_id
 where c.user_id=auth.uid() and o.status='approved' and q.status in ('waiting','in_progress')
 order by o.approved_at desc limit 1;
 if not found then return; end if;
 select count(*) into v_ahead from public.lacorte_queue q
 where q.queue_date=v_queue.queue_date and q.status='waiting'
 and q.queue_number<v_queue.queue_number;
 return query select v_queue.queue_number,v_ahead,
 case when v_queue.status='in_progress' then 0 else ceil(v_ahead::numeric/2)*30::numeric end::integer,
 v_queue.status::text;
end $$;
revoke all on function public.lacorte_online_queue_estimate() from public,anon;
grant execute on function public.lacorte_online_queue_estimate() to authenticated;
