-- A fila compartilhada é recalculada pelo servidor a cada minuto. Não altera o horário contratado.
alter table private.lacorte_bookings add column estimated_at timestamptz,add column people_ahead integer,add column arrival_deadline timestamptz,add column forecast_updated_at timestamptz;
alter table private.lacorte_booking_push_delivery add column notified_estimated_at timestamptz,add column notified_ahead integer,add column claimed_estimated_at timestamptz,add column claimed_ahead integer,add column claim_token uuid;

create or replace function private.lacorte_booking_projection(p_booking_id uuid,p_now timestamptz default now())
returns table(estimated_at timestamptz,people_ahead integer) language plpgsql security invoker set search_path='' as $$
declare
 k private.lacorte_bookings%rowtype; v_day date; v_ids text[]; v_times timestamptz[]; v_target int; v_index int; v_i int; v_row record;
 v_ahead int:=0; v_time timestamptz; v_initial timestamptz; v_open time; v_pause time; v_resume time; v_lunch_start timestamptz; v_lunch_end timestamptz;
begin
 select * into k from private.lacorte_bookings where id=p_booking_id;
 if not found then return;end if;
 v_day:=(k.starts_at at time zone 'America/Sao_Paulo')::date;
 if v_day<>(p_now at time zone 'America/Sao_Paulo')::date then return query select k.starts_at,0;return;end if;
 select opening_time,lunch_start,lunch_end into v_open,v_pause,v_resume from public.lacorte_shop_settings where id=1;
 v_lunch_start:=(v_day+v_pause) at time zone 'America/Sao_Paulo';v_lunch_end:=(v_day+v_resume) at time zone 'America/Sao_Paulo';
 select array_agg(b.id order by b.id) into v_ids from public.barbers b where b.active;
 if coalesce(cardinality(v_ids),0)=0 then return query select k.starts_at,0;return;end if;
 v_target:=array_position(v_ids,k.barber_id);if v_target is null then return query select k.starts_at,0;return;end if;
 v_time:=greatest(p_now,(v_day+v_open) at time zone 'America/Sao_Paulo');if v_time>=v_lunch_start and v_time<v_lunch_end then v_time:=v_lunch_end;end if;
 v_initial:=v_time;v_times:=array_fill(v_time,array[cardinality(v_ids)]);
 -- Serviços em execução: use a duração real do catálogo e o tempo já decorrido.
 for v_row in select q.barber_id,greatest(5,coalesce((select sum(coalesce(s.duration_minutes,30))::int from public.lacorte_queue_items i left join public.services s on s.id=i.service_id where i.queue_id=q.id),30)-floor(extract(epoch from (p_now-coalesce(q.started_at,q.created_at,p_now)))/60)::int) remaining
 from public.lacorte_queue q where q.queue_date=v_day and q.status='in_progress' and q.barber_id=any(v_ids)
 loop v_index:=array_position(v_ids,v_row.barber_id);v_times[v_index]:=v_times[v_index]+make_interval(mins=>v_row.remaining);v_ahead:=v_ahead+1;end loop;
 -- Só entram na frente os pedidos que estavam na fila quando se iniciou a janela de 30 min.
 -- Novos clientes não podem empurrar indefinidamente o agendamento pago.
 for v_row in select q.id,coalesce((select sum(coalesce(s.duration_minutes,30))::int from public.lacorte_queue_items i left join public.services s on s.id=i.service_id where i.queue_id=q.id),30) duration
 from public.lacorte_queue q where q.queue_date=v_day and q.status='waiting' and q.created_at<=k.starts_at-interval '30 minutes' order by q.queue_number,q.created_at
 loop
  v_index:=1;for v_i in 1..cardinality(v_ids) loop if v_times[v_i]<v_times[v_index] then v_index:=v_i;end if;end loop;
  v_time:=v_times[v_index];if v_time<v_lunch_end and v_time+make_interval(mins=>v_row.duration)>v_lunch_start then v_time:=v_lunch_end;end if;
  v_times[v_index]:=v_time+make_interval(mins=>v_row.duration);v_ahead:=v_ahead+1;
 end loop;
 -- Agendamentos anteriores confirmados ocupam o profissional reservado.
 for v_row in select a.barber_id,a.starts_at,a.ends_at from private.lacorte_bookings a where a.id<>k.id and a.status='paid' and a.starts_at<k.starts_at and (a.starts_at at time zone 'America/Sao_Paulo')::date=v_day and coalesce(a.arrival_deadline,a.starts_at+interval '15 minutes')>=p_now order by a.starts_at
 loop v_index:=array_position(v_ids,v_row.barber_id);if v_index is not null then v_times[v_index]:=greatest(v_times[v_index],v_row.starts_at)+(v_row.ends_at-v_row.starts_at);v_ahead:=v_ahead+1;end if;end loop;
 -- Se a cadeira está livre, não faça a previsão avançar indefinidamente por falta do cliente.
 if v_times[v_target]<=v_initial then v_time:=greatest(k.starts_at,least(coalesce(k.estimated_at,k.starts_at),p_now));else v_time:=greatest(k.starts_at,v_times[v_target]);end if;
 if v_time>k.starts_at then v_time:=to_timestamp(ceil(extract(epoch from v_time)/300)*300);end if;
 return query select v_time,v_ahead;
end $$;
revoke all on function private.lacorte_booking_projection(uuid,timestamptz) from public,anon,authenticated;

create or replace function private.lacorte_refresh_booking_forecasts(p_now timestamptz default now())
returns void language plpgsql security invoker set search_path='' as $$
declare k record; f record;
begin
 for k in select b.id,b.starts_at,b.arrival_deadline from private.lacorte_bookings b where b.status='paid' and b.starts_at<=p_now+interval '30 minutes' and coalesce(b.arrival_deadline,b.starts_at+interval '15 minutes')>=p_now and (b.starts_at at time zone 'America/Sao_Paulo')::date=(p_now at time zone 'America/Sao_Paulo')::date order by b.starts_at for update skip locked
 loop
  select * into f from private.lacorte_booking_projection(k.id,p_now);
  update private.lacorte_bookings b set estimated_at=f.estimated_at,people_ahead=f.people_ahead,forecast_updated_at=p_now,arrival_deadline=greatest(coalesce(b.arrival_deadline,b.starts_at+interval '15 minutes'),f.estimated_at+interval '15 minutes') where b.id=k.id and b.status='paid';
 end loop;
end $$;
revoke all on function private.lacorte_refresh_booking_forecasts(timestamptz) from public,anon,authenticated;

-- Os clientes que já estavam na fila antes da janela do agendamento podem terminar.
-- Os novos pedidos não ultrapassam o agendamento; a tolerância acompanha a previsão enviada.
create or replace function private.lacorte_booking_guard_start(p_queue_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_barber text;v_duration int;v_created timestamptz;
begin
 select r.barber_id into v_barber from public.lacorte_user_roles r join public.barbers b on b.id=r.barber_id where r.user_id=auth.uid() and r.role in ('admin','barber') and b.active;
 if v_barber is null then raise exception 'Acesso restrito à equipe ativa.';end if;
 perform pg_advisory_xact_lock(hashtextextended('lacorte-booking-start:'||v_barber,0));
 select created_at into v_created from public.lacorte_queue where id=p_queue_id;
 select coalesce(sum(coalesce(s.duration_minutes,30)),30)::int into v_duration from public.lacorte_queue_items i left join public.services s on s.id=i.service_id where i.queue_id=p_queue_id;
 if exists(select 1 from private.lacorte_bookings k where k.barber_id=v_barber and k.status='paid' and k.starts_at<now()+make_interval(mins=>v_duration) and coalesce(k.arrival_deadline,k.starts_at+interval '15 minutes')>now() and coalesce(v_created,now())>k.starts_at-interval '30 minutes') then
  raise exception 'Há um agendamento pago à frente. Este novo pedido deve aguardar.';
 end if;
end $$;

-- A mesma tarefa cron já instalada chama este endpoint de minuto em minuto.
create or replace function public.lacorte_booking_push_claim_v2() returns table(booking_id uuid,subscription_id uuid,endpoint text,p256dh text,auth_key text,starts_at timestamptz,estimated_at timestamptz,people_ahead integer,claim_token uuid,previous_estimated_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 perform private.lacorte_refresh_booking_forecasts(now());
 return query with eligible as (
  select k.id bid,s.id sid,s.endpoint,s.p256dh,s.auth_key,k.starts_at booked,coalesce(k.estimated_at,k.starts_at) eta,coalesce(k.people_ahead,0) ahead,coalesce(d.notified_estimated_at,case when d.sent_at is not null then k.starts_at end) prior
  from private.lacorte_bookings k join public.customers c on c.id=k.customer_id join private.lacorte_booking_push_subscriptions s on s.user_id=c.user_id
  left join private.lacorte_booking_push_delivery d on d.booking_id=k.id and d.subscription_id=s.id
  where k.status='paid' and k.starts_at<=now()+interval '30 minutes' and coalesce(k.arrival_deadline,k.starts_at+interval '15 minutes')>=now() and c.deleted_at is null
   and (d.booking_id is null or d.claimed_at<=d.sent_at or d.claimed_at<=now()-interval '3 minutes')
   and (d.sent_at is null or ((now()-d.sent_at)>=interval '3 minutes' and (abs(extract(epoch from (coalesce(k.estimated_at,k.starts_at)-coalesce(d.notified_estimated_at,k.starts_at))))>=600 or (coalesce(d.notified_estimated_at,k.starts_at)<=k.starts_at and k.estimated_at>=k.starts_at+interval '5 minutes') or (coalesce(k.people_ahead,0)=0 and coalesce(d.notified_ahead,0)>0))))
  order by k.starts_at limit 100
 ), claimed as (
  insert into private.lacorte_booking_push_delivery as d(booking_id,subscription_id,claimed_at,claimed_estimated_at,claimed_ahead,claim_token) select e.bid,e.sid,now(),e.eta,e.ahead,gen_random_uuid() from eligible e
  on conflict on constraint lacorte_booking_push_delivery_pkey do update set claimed_at=excluded.claimed_at,claimed_estimated_at=excluded.claimed_estimated_at,claimed_ahead=excluded.claimed_ahead,claim_token=excluded.claim_token where d.claimed_at<=d.sent_at or d.claimed_at<=now()-interval '3 minutes'
  returning d.booking_id,d.subscription_id,d.claim_token
 ) select e.bid,e.sid,e.endpoint,e.p256dh,e.auth_key,e.booked,e.eta,e.ahead,cl.claim_token,e.prior from eligible e join claimed cl on cl.booking_id=e.bid and cl.subscription_id=e.sid;
end $$;
revoke all on function public.lacorte_booking_push_claim_v2() from public,anon,authenticated;
grant execute on function public.lacorte_booking_push_claim_v2() to service_role;
create or replace function public.lacorte_booking_push_ack_v2(p_booking_id uuid,p_subscription_id uuid,p_claim_token uuid,p_gone boolean default false) returns void language plpgsql security definer set search_path='' as $$
begin
 if p_gone then delete from private.lacorte_booking_push_subscriptions s where s.id=p_subscription_id and exists(select 1 from private.lacorte_booking_push_delivery d where d.subscription_id=s.id and d.booking_id=p_booking_id and d.claim_token=p_claim_token);
 else update private.lacorte_booking_push_delivery d set sent_at=now(),notified_estimated_at=d.claimed_estimated_at,notified_ahead=d.claimed_ahead where d.booking_id=p_booking_id and d.subscription_id=p_subscription_id and d.claim_token=p_claim_token;end if;
end $$;
revoke all on function public.lacorte_booking_push_ack_v2(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.lacorte_booking_push_ack_v2(uuid,uuid,uuid,boolean) to service_role;

create or replace function private.lacorte_booking_action(p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_uid uuid:=auth.uid(); v_customer uuid; v_role text; v_staff_barber text; v_barber text;
 v_ids text[]; v_items jsonb; v_amount numeric; v_duration int; v_day date;
 v_start timestamptz; v_end timestamptz; v_hold timestamptz; v_id uuid; v_code text;
 v_booking private.lacorte_bookings%rowtype; v_queue uuid; v_number int; v_ticket int; v_percent numeric;
 v_open time; v_pause time; v_resume time; v_close time;
 v_result jsonb; v_now timestamptz:=now(); v_today date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if v_uid is null then raise exception 'Autenticação obrigatória.';end if;
 select r.role,r.barber_id into v_role,v_staff_barber from public.lacorte_user_roles r where r.user_id=v_uid and r.role in ('admin','barber');
 select c.id into v_customer from public.customers c where c.user_id=v_uid and c.deleted_at is null limit 1;
 if p_action in ('slots','request','mine') and v_customer is null then raise exception 'Cadastro de cliente não encontrado.';end if;
 if p_action in ('staff','confirm','cancel','arrive') and not (coalesce(v_role='admin',false) or (coalesce(v_role='barber',false) and exists(select 1 from public.barbers b where b.id=v_staff_barber and b.active))) then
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
 if p_action='slots' then
  v_day:=(p_payload->>'day')::date;
  if v_day<v_today or v_day>v_today+30 or extract(isodow from v_day)=7 then return '[]'::jsonb;end if;
  select coalesce(jsonb_agg(to_jsonb(t.slot) order by t.slot),'[]') into v_result from
  (select x.slot from generate_series((v_day+v_open) at time zone 'America/Sao_Paulo',((v_day+v_close) at time zone 'America/Sao_Paulo') - make_interval(mins=>v_duration),interval '15 minutes') x(slot)
   where x.slot>v_now+interval '30 minutes' and ((x.slot+make_interval(mins=>v_duration))<=(v_day+v_pause) at time zone 'America/Sao_Paulo' or x.slot>=(v_day+v_resume) at time zone 'America/Sao_Paulo') and exists(select 1 from public.barbers b where b.active and not exists(select 1 from private.lacorte_bookings k where k.barber_id=b.id and (k.status in ('paid','arrived') or (k.status='pending' and k.hold_until>v_now)) and k.starts_at<x.slot+make_interval(mins=>v_duration) and k.ends_at>x.slot))) t;
  return v_result;
 elsif p_action='request' then
  v_start:=(p_payload->>'starts_at')::timestamptz;v_day:=(v_start at time zone 'America/Sao_Paulo')::date;v_end:=v_start+make_interval(mins=>v_duration);
  if v_start is null or v_start<=v_now+interval '30 minutes' or v_day>v_today+30 or extract(isodow from v_day)=7 or v_start<(v_day+v_open) at time zone 'America/Sao_Paulo' or v_end>(v_day+v_close) at time zone 'America/Sao_Paulo' or not (v_end<=(v_day+v_pause) at time zone 'America/Sao_Paulo' or v_start>=(v_day+v_resume) at time zone 'America/Sao_Paulo') or extract(minute from v_start at time zone 'America/Sao_Paulo')::int%15<>0 or extract(second from v_start)<>0 then raise exception 'Horário inválido.';end if;
  perform pg_advisory_xact_lock(hashtextextended('lacorte-bookings-customer:'||v_customer::text,0));
  perform pg_advisory_xact_lock(hashtextextended('lacorte-bookings:'||v_day::text,0));
  select * into v_booking from private.lacorte_bookings k where k.customer_id=v_customer and k.starts_at=v_start and k.status='pending' and k.hold_until>v_now limit 1;
  if found then
   if v_booking.service_items<>v_items then raise exception 'Já existe um agendamento pendente neste horário.';end if;
   return jsonb_build_object('order_id',v_booking.id,'service_name',(select string_agg(x->>'name',' + ') from jsonb_array_elements(v_booking.service_items) x),'amount',v_booking.amount,'starts_at',v_booking.starts_at,'hold_until',v_booking.hold_until);
  end if;
  if exists(select 1 from private.lacorte_bookings k where k.customer_id=v_customer and k.status='pending' and k.hold_until>v_now) then raise exception 'Finalize seu agendamento pendente antes de criar outro.';end if;
  select b.id into v_barber from public.barbers b where b.active and not exists(select 1 from private.lacorte_bookings k where k.barber_id=b.id and (k.status in ('paid','arrived') or(k.status='pending' and k.hold_until>v_now)) and k.starts_at<v_end and k.ends_at>v_start) order by b.id limit 1;
  if v_barber is null then raise exception 'Horário indisponível. Escolha outro antes de pagar.';end if;
  v_hold:=least(v_now+interval '30 minutes',v_start);
  insert into private.lacorte_bookings(customer_id,barber_id,starts_at,ends_at,service_items,amount,hold_until) values(v_customer,v_barber,v_start,v_end,v_items,v_amount,v_hold) returning id into v_id;
  return jsonb_build_object('order_id',v_id,'service_name',(select string_agg(x->>'name',' + ') from jsonb_array_elements(v_items) x),'amount',v_amount,'starts_at',v_start,'hold_until',v_hold);
 elsif p_action in ('mine','staff') then
  select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'customer_name',case when p_action='staff' then concat_ws(' ',c.first_name,c.last_name) end,'barber_name',b.name,'barber_id',k.barber_id,'starts_at',k.starts_at,'estimated_at',coalesce(k.estimated_at,k.starts_at),'people_ahead',k.people_ahead,'arrival_deadline',coalesce(k.arrival_deadline,k.starts_at+interval '15 minutes'),'forecast_updated_at',k.forecast_updated_at,'ends_at',k.ends_at,'amount',k.amount,'services',(select string_agg(x->>'name',' + ') from jsonb_array_elements(k.service_items)x),'status',case when k.status='pending' and k.hold_until<=v_now then 'expired' else k.status end,'code',case when p_action='mine' and k.status in ('paid','arrived') then k.code end,'hold_until',k.hold_until,'queue_status',q.status,'ticket_number',coalesce(q.group_ticket_number,q.queue_number)) order by k.starts_at),'[]') into v_result
  from private.lacorte_bookings k join public.customers c on c.id=k.customer_id join public.barbers b on b.id=k.barber_id left join public.lacorte_queue q on q.id=k.queue_id where ((p_action='mine' and k.customer_id=v_customer) or (p_action='staff' and (v_role='admin' or k.barber_id=v_staff_barber))) and k.starts_at>=v_now-interval '30 days';
  return v_result;
 elsif p_action in ('confirm','cancel','arrive') then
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
   if v_now<v_booking.starts_at-interval '15 minutes' or v_now>coalesce(v_booking.arrival_deadline,v_booking.starts_at+interval '15 minutes') then raise exception 'Código disponível a partir de 15 minutos antes do horário e até a tolerância da última previsão informada.';end if;
   perform pg_advisory_xact_lock(hashtextextended('lacorte-booking-start:'||v_booking.barber_id,0));
   if exists(select 1 from public.lacorte_queue q where q.barber_id=v_booking.barber_id and q.status='in_progress' and q.queue_date=v_today) then raise exception 'O barbeiro reservado está em atendimento. Aguarde a finalização.';end if;
   select b.commission_percent into v_percent from public.barbers b where b.id=v_booking.barber_id and b.active;
   if not found then raise exception 'Barbeiro indisponível. Fale com a administração.';end if;
   perform private.lacorte_expire_previous_queue();
   perform pg_advisory_xact_lock(hashtextextended('lacorte:'||v_today::text,0));
   select coalesce(max(greatest(q.queue_number,coalesce(q.group_ticket_number,0))),0)+1 into v_number from public.lacorte_queue q where q.queue_date=v_today;
   insert into public.lacorte_queue(customer_id,barber_id,queue_date,queue_number,status,total_amount,gross_amount,commission_percent,commission_amount,payment_method,started_at,observation)
   values(v_booking.customer_id,v_booking.barber_id,v_today,v_number,'in_progress',v_booking.amount,v_booking.amount,v_percent,round(v_booking.amount*v_percent/100,2),'pix',v_now,'Agendamento pago via Pix • chegada validada') returning id into v_queue;
   insert into public.lacorte_queue_items(queue_id,service_id,service_name,unit_price) select v_queue,x->>'id',x->>'name',(x->>'price')::numeric from jsonb_array_elements(v_booking.service_items)x;
   update private.lacorte_bookings set status='arrived',queue_id=v_queue where id=v_id;
   return jsonb_build_object('status','arrived','queue_id',v_queue,'ticket_number',v_number);
  end if;
 else raise exception 'Ação inválida.';end if;
end;
$$;
