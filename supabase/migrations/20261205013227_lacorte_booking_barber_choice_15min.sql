CREATE OR REPLACE FUNCTION private.lacorte_booking_action(p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_uid uuid:=auth.uid(); v_customer uuid; v_role text; v_staff_barber text; v_barber text; v_requested_barber text:=nullif(trim(p_payload->>'barber_id'),'');
 v_ids text[]; v_items jsonb; v_amount numeric; v_duration int; v_day date;
 v_start timestamptz; v_end timestamptz; v_hold timestamptz; v_id uuid; v_code text;
 v_booking private.lacorte_bookings%rowtype; v_queue uuid; v_number int; v_ticket int; v_percent numeric;
 v_open time; v_pause time; v_resume time; v_close time;
 v_result jsonb; v_now timestamptz:=now(); v_today date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if v_uid is null then raise exception 'Autenticação obrigatória.';end if;
 select r.role,r.barber_id into v_role,v_staff_barber from public.lacorte_user_roles r where r.user_id=v_uid and r.role in ('admin','barber');
 select c.id into v_customer from public.customers c where c.user_id=v_uid and c.deleted_at is null limit 1;
 if p_action in ('slots','request','mine','barbers') and v_customer is null then raise exception 'Cadastro de cliente não encontrado.';end if;
 if p_action in ('staff','confirm','cancel','arrive','advance') and not (coalesce(v_role='admin',false) or (coalesce(v_role='barber',false) and exists(select 1 from public.barbers b where b.id=v_staff_barber and b.active))) then
  raise exception 'Acesso restrito à equipe ativa.';
 end if;
 if p_action in ('confirm','cancel') and v_role is distinct from 'admin' then raise exception 'Apenas o administrador confirma ou cancela o pagamento.';end if;
 if p_action in ('slots','request') then
  select opening_time,lunch_start,lunch_end,closing_time into strict v_open,v_pause,v_resume,v_close from public.lacorte_shop_settings where id=1;
  if jsonb_typeof(p_payload->'service_ids') is distinct from 'array' then raise exception 'Selecione serviços.';end if;
  select array_agg(value) into v_ids from jsonb_array_elements_text(p_payload->'service_ids');
  if coalesce(cardinality(v_ids),0) not between 1 and 25 or cardinality(v_ids)<>(select count(distinct x) from unnest(v_ids) x) then raise exception 'Selecione serviços válidos.';end if;
  select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'price',s.price) order by s.id),sum(s.price),sum(coalesce(s.duration_minutes,30))::int into v_items,v_amount,v_duration from public.services s where s.active and s.id=any(v_ids);
  if jsonb_array_length(coalesce(v_items,'[]'))<>cardinality(v_ids) or v_duration<=0 or v_duration>660 or v_amount<=0 then raise exception 'Serviço indisponível para agendamento.';end if;
 end if;
 if p_action='barbers' then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name),'[]') from public.barbers b where b.active);
 elsif p_action='slots' then
  v_day:=(p_payload->>'day')::date;
  if v_day<v_today or v_day>v_today+30 or extract(isodow from v_day)=7 then return '[]'::jsonb;end if;
  select coalesce(jsonb_agg(to_jsonb(t.slot) order by t.slot),'[]') into v_result from
  (select x.slot from generate_series((v_day+v_open) at time zone 'America/Sao_Paulo',((v_day+v_close) at time zone 'America/Sao_Paulo') - make_interval(mins=>v_duration),interval '15 minutes') x(slot)
   where x.slot>=date_trunc('minute',v_now)+interval '15 minutes' and ((x.slot+make_interval(mins=>v_duration))<=(v_day+v_pause) at time zone 'America/Sao_Paulo' or x.slot>=(v_day+v_resume) at time zone 'America/Sao_Paulo') and exists(select 1 from public.barbers b where b.active and (v_requested_barber is null or b.id=v_requested_barber) and not exists(select 1 from private.lacorte_bookings k where k.barber_id=b.id and (k.status in ('paid','arrived') or (k.status='pending' and k.hold_until>v_now)) and k.starts_at<x.slot+make_interval(mins=>v_duration) and k.ends_at>x.slot) and not exists(select 1 from public.lacorte_queue q where q.barber_id=b.id and q.status='in_progress' and q.queue_date=v_day and greatest(v_now,coalesce(q.started_at,q.created_at,v_now)+make_interval(mins=>coalesce((select sum(coalesce(s.duration_minutes,30))::int from public.lacorte_queue_items i left join public.services s on s.id=i.service_id where i.queue_id=q.id),30)))>x.slot))) t;
  return v_result;
 elsif p_action='request' then
  v_start:=(p_payload->>'starts_at')::timestamptz;v_day:=(v_start at time zone 'America/Sao_Paulo')::date;v_end:=v_start+make_interval(mins=>v_duration);
  if v_start is null or v_start<date_trunc('minute',v_now)+interval '15 minutes' or v_day>v_today+30 or extract(isodow from v_day)=7 or v_start<(v_day+v_open) at time zone 'America/Sao_Paulo' or v_end>(v_day+v_close) at time zone 'America/Sao_Paulo' or not (v_end<=(v_day+v_pause) at time zone 'America/Sao_Paulo' or v_start>=(v_day+v_resume) at time zone 'America/Sao_Paulo') or extract(minute from v_start at time zone 'America/Sao_Paulo')::int%15<>0 or extract(second from v_start)<>0 then raise exception 'Horário inválido.';end if;
  perform pg_advisory_xact_lock(hashtextextended('lacorte-bookings-customer:'||v_customer::text,0));
  perform pg_advisory_xact_lock(hashtextextended('lacorte-bookings:'||v_day::text,0));
  select * into v_booking from private.lacorte_bookings k where k.customer_id=v_customer and k.starts_at=v_start and k.status='pending' and k.hold_until>v_now limit 1;
  if found then
   if v_booking.service_items<>v_items or (v_requested_barber is not null and v_booking.barber_id<>v_requested_barber) then raise exception 'Já existe um agendamento pendente neste horário.';end if;
   return jsonb_build_object('order_id',v_booking.id,'service_name',(select string_agg(x->>'name',' + ') from jsonb_array_elements(v_booking.service_items) x),'amount',v_booking.amount,'barber_name',(select b.name from public.barbers b where b.id=v_booking.barber_id),'starts_at',v_booking.starts_at,'hold_until',v_booking.hold_until);
  end if;
  if exists(select 1 from private.lacorte_bookings k where k.customer_id=v_customer and k.status='pending' and k.hold_until>v_now) then raise exception 'Finalize seu agendamento pendente antes de criar outro.';end if;
  select b.id into v_barber from public.barbers b where b.active and (v_requested_barber is null or b.id=v_requested_barber) and not exists(select 1 from private.lacorte_bookings k where k.barber_id=b.id and (k.status in ('paid','arrived') or(k.status='pending' and k.hold_until>v_now)) and k.starts_at<v_end and k.ends_at>v_start) and not exists(select 1 from public.lacorte_queue q where q.barber_id=b.id and q.status='in_progress' and q.queue_date=v_day and greatest(v_now,coalesce(q.started_at,q.created_at,v_now)+make_interval(mins=>coalesce((select sum(coalesce(s.duration_minutes,30))::int from public.lacorte_queue_items i left join public.services s on s.id=i.service_id where i.queue_id=q.id),30)))>v_start) order by b.id limit 1;
  if v_barber is null then raise exception 'Horário indisponível. Escolha outro antes de pagar.';end if;
  v_hold:=least(v_now+interval '30 minutes',v_start);
  insert into private.lacorte_bookings(customer_id,barber_id,starts_at,ends_at,service_items,amount,hold_until) values(v_customer,v_barber,v_start,v_end,v_items,v_amount,v_hold) returning id into v_id;
  return jsonb_build_object('order_id',v_id,'service_name',(select string_agg(x->>'name',' + ') from jsonb_array_elements(v_items) x),'amount',v_amount,'barber_name',(select b.name from public.barbers b where b.id=v_barber),'starts_at',v_start,'hold_until',v_hold);
 elsif p_action in ('mine','staff') then
  select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'customer_name',case when p_action='staff' then concat_ws(' ',c.first_name,c.last_name) end,'barber_name',b.name,'barber_id',k.barber_id,'starts_at',k.starts_at,'advanced_from_at',k.advanced_from_at,'estimated_at',coalesce(k.estimated_at,k.starts_at),'people_ahead',k.people_ahead,'arrival_deadline',coalesce(k.arrival_deadline,k.starts_at+interval '15 minutes'),'forecast_updated_at',k.forecast_updated_at,'ends_at',k.ends_at,'amount',k.amount,'services',(select string_agg(x->>'name',' + ') from jsonb_array_elements(k.service_items)x),'status',case when k.status='pending' and k.hold_until<=v_now then 'expired' else k.status end,'code',case when p_action='mine' and k.status in ('paid','arrived') then k.code end,'hold_until',k.hold_until,'queue_status',q.status,'ticket_number',coalesce(q.group_ticket_number,q.queue_number)) order by k.starts_at),'[]') into v_result
  from private.lacorte_bookings k join public.customers c on c.id=k.customer_id join public.barbers b on b.id=k.barber_id left join public.lacorte_queue q on q.id=k.queue_id where ((p_action='mine' and k.customer_id=v_customer) or (p_action='staff' and (v_role='admin' or k.barber_id=v_staff_barber))) and k.starts_at>=v_now-interval '30 days';
  return v_result;
 elsif p_action in ('confirm','cancel','arrive','advance') then
  v_id:=(p_payload->>'id')::uuid;
  select * into v_booking from private.lacorte_bookings k where k.id=v_id for update;
  if not found then raise exception 'Agendamento não encontrado.';end if;
  if p_action='cancel' then
   if v_booking.status<>'pending' then raise exception 'Somente agendamentos não pagos podem ser removidos aqui.';end if;
   update private.lacorte_bookings set status='cancelled' where id=v_id;return jsonb_build_object('status','cancelled');
  elsif p_action='confirm' then
   if v_booking.status='paid' then return jsonb_build_object('status','paid');end if;
   if v_booking.status<>'pending' or v_booking.hold_until<=v_now then raise exception 'Reserva expirada. Confira o pagamento e combine novo horário com o cliente.';end if;
   v_code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
   update private.lacorte_bookings set status='paid',code=v_code,paid_at=v_now,paid_by=v_uid,estimated_at=starts_at,arrival_deadline=starts_at+interval '15 minutes' where id=v_id;
   return jsonb_build_object('status','paid');
  else
   if v_role<>'admin' and v_booking.barber_id is distinct from v_staff_barber then raise exception 'Agendamento reservado para outro barbeiro.';end if;
   if v_booking.status<>'paid' or upper(trim(coalesce(p_payload->>'code',''))) is distinct from v_booking.code then raise exception 'Código inválido ou pagamento ainda não confirmado.';end if;
   if p_action='arrive' and (v_now<v_booking.starts_at-interval '15 minutes' or v_now>coalesce(v_booking.arrival_deadline,v_booking.starts_at+interval '15 minutes')) then raise exception 'Código disponível a partir de 15 minutos antes do horário e até a tolerância da última previsão informada.';end if;
   perform pg_advisory_xact_lock(hashtextextended('lacorte-booking-start:'||v_booking.barber_id,0));
   if exists(select 1 from public.lacorte_queue q where q.barber_id=v_booking.barber_id and q.status='in_progress' and q.queue_date=v_today) then raise exception 'O barbeiro reservado está em atendimento. Aguarde a finalização.';end if;
   select b.commission_percent into v_percent from public.barbers b where b.id=v_booking.barber_id and b.active;
   if not found then raise exception 'Barbeiro indisponível. Fale com a administração.';end if;
   perform private.lacorte_expire_previous_queue();
   if p_action='advance' then perform pg_advisory_xact_lock(hashtextextended('lacorte-bookings:'||v_today::text,0));end if;
   perform pg_advisory_xact_lock(hashtextextended('lacorte:'||v_today::text,0));
   if p_action='advance' then
    if (v_booking.starts_at at time zone 'America/Sao_Paulo')::date<>v_today or v_now>=v_booking.starts_at or extract(isodow from v_today)=7 then raise exception 'Só é possível antecipar uma reserva do dia, antes do horário original.';end if;
    select opening_time,lunch_start,lunch_end,closing_time into strict v_open,v_pause,v_resume,v_close from public.lacorte_shop_settings where id=1;
    v_end:=v_now+(v_booking.ends_at-v_booking.starts_at);
    if not ((v_now>=(v_today+v_open) at time zone 'America/Sao_Paulo' and v_end<=(v_today+v_pause) at time zone 'America/Sao_Paulo') or (v_now>=(v_today+v_resume) at time zone 'America/Sao_Paulo' and v_end<=(v_today+v_close) at time zone 'America/Sao_Paulo')) then raise exception 'O serviço não cabe no horário de funcionamento atual.';end if;
    if exists(select 1 from public.lacorte_queue q where q.queue_date=v_today and q.status='waiting') then raise exception 'Há clientes aguardando na fila. Não é possível antecipar agora.';end if;
    if exists(select 1 from private.lacorte_bookings k where k.id<>v_booking.id and k.barber_id=v_booking.barber_id and (k.status='paid' or (k.status='pending' and k.hold_until>v_now)) and ((k.starts_at<v_end and k.ends_at>v_now) or (k.status='paid' and k.starts_at<=v_now and coalesce(k.arrival_deadline,k.starts_at+interval '15 minutes')>=v_now))) then raise exception 'Há outra reserva que precisa ser respeitada neste horário.';end if;
   end if;
   select coalesce(max(greatest(q.queue_number,coalesce(q.group_ticket_number,0))),0)+1 into v_number from public.lacorte_queue q where q.queue_date=v_today;
   insert into public.lacorte_queue(customer_id,barber_id,queue_date,queue_number,status,total_amount,gross_amount,commission_percent,commission_amount,payment_method,started_at,observation)
   values(v_booking.customer_id,v_booking.barber_id,v_today,v_number,'in_progress',v_booking.amount,v_booking.amount,v_percent,round(v_booking.amount*v_percent/100,2),'pix',v_now,case when p_action='advance' then 'Reserva na fila paga via Pix • atendimento antecipado' else 'Reserva na fila paga via Pix • chegada validada' end) returning id into v_queue;
   insert into public.lacorte_queue_items(queue_id,service_id,service_name,unit_price) select v_queue,x->>'id',x->>'name',(x->>'price')::numeric from jsonb_array_elements(v_booking.service_items)x;
   if p_action='advance' then
    update private.lacorte_bookings set status='arrived',queue_id=v_queue,advanced_from_at=v_booking.starts_at,starts_at=v_now,ends_at=v_end,estimated_at=v_now,arrival_deadline=v_now+interval '15 minutes' where id=v_id;
   else
    update private.lacorte_bookings set status='arrived',queue_id=v_queue where id=v_id;
   end if;
   return jsonb_build_object('status','arrived','queue_id',v_queue,'ticket_number',v_number,'advanced',p_action='advance');
  end if;
 else raise exception 'Ação inválida.';end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.lacorte_booking_guard_start(p_queue_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_barber text;v_duration int;v_created timestamptz;
begin
 select r.barber_id into v_barber from public.lacorte_user_roles r join public.barbers b on b.id=r.barber_id where r.user_id=auth.uid() and r.role in ('admin','barber') and b.active;
 if v_barber is null then raise exception 'Acesso restrito à equipe ativa.';end if;
 perform pg_advisory_xact_lock(hashtextextended('lacorte-booking-start:'||v_barber,0));
 perform pg_advisory_xact_lock(hashtextextended('lacorte-bookings:'||((now() at time zone 'America/Sao_Paulo')::date)::text,0));
 select created_at into v_created from public.lacorte_queue where id=p_queue_id;
 select coalesce(sum(coalesce(s.duration_minutes,30)),30)::int into v_duration from public.lacorte_queue_items i left join public.services s on s.id=i.service_id where i.queue_id=p_queue_id;
 if exists(select 1 from private.lacorte_bookings k where k.barber_id=v_barber and (k.status='paid' or (k.status='pending' and k.hold_until>now())) and k.starts_at<now()+make_interval(mins=>v_duration) and (case when k.status='paid' then coalesce(k.arrival_deadline,k.starts_at+interval '15 minutes') else k.ends_at end)>now()) then
  raise exception 'Este serviço ultrapassa o horário de um agendamento reservado. Aguarde ou escolha outro profissional.';
 end if;
end $function$
;