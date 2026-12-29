-- Read-only public projection for the in-store TV.
-- Expose only active queue fields required by the screen; never expose phone, CPF or financial data.
-- SECURITY INVOKER keeps table privileges and RLS in force.
revoke all on table public.lacorte_queue from anon;
grant select (id,customer_id,barber_id,queue_date,queue_number,group_ticket_number,participant_name,status,started_at,created_at)
 on public.lacorte_queue to anon;
drop policy if exists lacorte_tv_public_read on public.lacorte_queue;
create policy lacorte_tv_public_read on public.lacorte_queue for select to anon
 using (queue_date=(now() at time zone 'America/Sao_Paulo')::date and status in ('waiting','in_progress'));

revoke all on table public.lacorte_queue_items from anon;
grant select (queue_id,service_name) on public.lacorte_queue_items to anon;
drop policy if exists lacorte_tv_public_items_read on public.lacorte_queue_items;
create policy lacorte_tv_public_items_read on public.lacorte_queue_items for select to anon
 using (exists(select 1 from public.lacorte_queue q where q.id=queue_id and q.queue_date=(now() at time zone 'America/Sao_Paulo')::date and q.status in ('waiting','in_progress')));

revoke all on table public.customers from anon;
grant select (id,first_name,last_name) on public.customers to anon;
drop policy if exists lacorte_tv_public_customer_read on public.customers;
create policy lacorte_tv_public_customer_read on public.customers for select to anon
 using (exists(select 1 from public.lacorte_queue q where q.customer_id=customers.id and q.queue_date=(now() at time zone 'America/Sao_Paulo')::date and q.status in ('waiting','in_progress')));

revoke all on table public.barbers from anon;
grant select (id,name,active) on public.barbers to anon;
drop policy if exists lacorte_tv_public_barber_read on public.barbers;
create policy lacorte_tv_public_barber_read on public.barbers for select to anon using (active is true);

create or replace function public.lacorte_tv_queue()
returns table(ticket_number integer,customer_name text,barber_name text,service_names text,queue_status text,event_at timestamptz)
language sql stable security invoker set search_path=pg_catalog,public
as $function$
 select coalesce(q.group_ticket_number,q.queue_number)::integer,
  coalesce(nullif(btrim(q.participant_name),''),nullif(btrim(concat_ws(' ',c.first_name,c.last_name)),''),'Cliente')::text,
  coalesce(b.name,'Equipe')::text,
  coalesce((select string_agg(i.service_name,' + ' order by i.service_name) from public.lacorte_queue_items i where i.queue_id=q.id),'Atendimento')::text,
  q.status::text,coalesce(q.started_at,q.created_at)
 from public.lacorte_queue q
 left join public.customers c on c.id=q.customer_id
 left join public.barbers b on b.id=q.barber_id
 where q.queue_date=(now() at time zone 'America/Sao_Paulo')::date and q.status in ('waiting','in_progress')
 order by case when q.status='in_progress' then 0 else 1 end,coalesce(q.group_ticket_number,q.queue_number);
$function$;
revoke all on function public.lacorte_tv_queue() from public;
grant execute on function public.lacorte_tv_queue() to anon,authenticated;
