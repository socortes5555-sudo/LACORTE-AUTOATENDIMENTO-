-- Read-only projection: only today's active queue; no phone, CPF, payment or financial fields.
create or replace function public.lacorte_tv_queue()
returns table(ticket_number integer,customer_name text,barber_name text,service_names text,queue_status text,event_at timestamptz)
language sql stable security definer set search_path=pg_catalog,public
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
revoke all on function public.lacorte_tv_queue() from public,anon,authenticated;
grant execute on function public.lacorte_tv_queue() to anon,authenticated;
