-- Identifica exclusivamente senhas originadas de pedido Pix online.
create or replace function public.lacorte_is_online_queue(p_queue_id uuid)
returns boolean language sql stable security definer
set search_path='pg_catalog','public','pg_temp'
as $$
 select auth.uid() is not null
 and exists(select 1 from public.lacorte_user_roles where user_id=auth.uid() and role in ('admin','barber'))
 and exists(select 1 from public.lacorte_whatsapp_orders where queue_id=p_queue_id and status='approved');
$$;
revoke all on function public.lacorte_is_online_queue(uuid) from public,anon;
grant execute on function public.lacorte_is_online_queue(uuid) to authenticated;
