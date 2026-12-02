-- Notificações de agendamentos: inscrição por cliente autenticado e envio por serviço interno.
create table private.lacorte_booking_push_subscriptions (
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,
 endpoint text not null unique,p256dh text not null,auth_key text not null,updated_at timestamptz not null default now()
);
create table private.lacorte_booking_push_delivery (
 booking_id uuid not null references private.lacorte_bookings(id) on delete cascade,
 subscription_id uuid not null references private.lacorte_booking_push_subscriptions(id) on delete cascade,
 claimed_at timestamptz not null default now(),sent_at timestamptz,primary key(booking_id,subscription_id)
);
alter table private.lacorte_booking_push_subscriptions enable row level security;
alter table private.lacorte_booking_push_delivery enable row level security;
revoke all on private.lacorte_booking_push_subscriptions,private.lacorte_booking_push_delivery from public,anon,authenticated;
create or replace function private.lacorte_booking_push_register(p_endpoint text,p_p256dh text,p_auth text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.customers c where c.user_id=auth.uid() and c.deleted_at is null) then raise exception 'Cadastro obrigatório.';end if;
 if p_endpoint is null or length(p_endpoint)>2048 or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$' or p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{80,100}={0,2}$' or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{20,30}={0,2}$' then raise exception 'Inscrição de notificação inválida.';end if;
 insert into private.lacorte_booking_push_subscriptions(user_id,endpoint,p256dh,auth_key) values(auth.uid(),p_endpoint,p_p256dh,p_auth)
 on conflict(endpoint) do update set user_id=excluded.user_id,p256dh=excluded.p256dh,auth_key=excluded.auth_key,updated_at=now();
end $$;
revoke all on function private.lacorte_booking_push_register(text,text,text) from public,anon;
grant execute on function private.lacorte_booking_push_register(text,text,text) to authenticated;
create or replace function public.lacorte_booking_push_register(p_endpoint text,p_p256dh text,p_auth text) returns void language sql security invoker set search_path='' as $$ select private.lacorte_booking_push_register(p_endpoint,p_p256dh,p_auth); $$;
revoke all on function public.lacorte_booking_push_register(text,text,text) from public,anon;
grant execute on function public.lacorte_booking_push_register(text,text,text) to authenticated;

create or replace function private.lacorte_booking_push_unregister(p_endpoint text) returns void language sql security definer set search_path='' as $$ delete from private.lacorte_booking_push_subscriptions where user_id=auth.uid() and endpoint=p_endpoint; $$;
revoke all on function private.lacorte_booking_push_unregister(text) from public,anon;
grant execute on function private.lacorte_booking_push_unregister(text) to authenticated;
create or replace function public.lacorte_booking_push_unregister(p_endpoint text) returns void language sql security invoker set search_path='' as $$ select private.lacorte_booking_push_unregister(p_endpoint); $$;
revoke all on function public.lacorte_booking_push_unregister(text) from public,anon;
grant execute on function public.lacorte_booking_push_unregister(text) to authenticated;

create or replace function public.lacorte_booking_push_claim() returns table(booking_id uuid,subscription_id uuid,endpoint text,p256dh text,auth_key text,starts_at timestamptz)
language sql security definer set search_path='' as $$
 with eligible as (
  select k.id booking_id,s.id subscription_id,k.starts_at,s.endpoint,s.p256dh,s.auth_key
  from private.lacorte_bookings k join public.customers c on c.id=k.customer_id join private.lacorte_booking_push_subscriptions s on s.user_id=c.user_id
  where k.status='paid' and k.starts_at between now() and now()+interval '30 minutes' and c.deleted_at is null and not exists(select 1 from private.lacorte_booking_push_delivery d where d.booking_id=k.id and d.subscription_id=s.id and (d.sent_at is not null or d.claimed_at>now()-interval '3 minutes'))
  order by k.starts_at limit 100
 ), claimed as (
  insert into private.lacorte_booking_push_delivery as d(booking_id,subscription_id,claimed_at) select e.booking_id,e.subscription_id,now() from eligible e
  on conflict(booking_id,subscription_id) do update set claimed_at=excluded.claimed_at where d.sent_at is null and d.claimed_at<=now()-interval '3 minutes'
  returning d.booking_id,d.subscription_id
 ) select e.booking_id,e.subscription_id,e.endpoint,e.p256dh,e.auth_key,e.starts_at from eligible e join claimed c using(booking_id,subscription_id);
$$;
revoke all on function public.lacorte_booking_push_claim() from public,anon,authenticated;
grant execute on function public.lacorte_booking_push_claim() to service_role;
create or replace function public.lacorte_booking_push_ack(p_booking_id uuid,p_subscription_id uuid,p_gone boolean default false) returns void language plpgsql security definer set search_path='' as $$
begin
 if p_gone then delete from private.lacorte_booking_push_subscriptions where id=p_subscription_id;
 else update private.lacorte_booking_push_delivery set sent_at=now() where booking_id=p_booking_id and subscription_id=p_subscription_id;end if;
end $$;
revoke all on function public.lacorte_booking_push_ack(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.lacorte_booking_push_ack(uuid,uuid,boolean) to service_role;

-- O segredo já existente permanece no Vault e nunca é retornado ao cliente.
select cron.schedule('lacorte-booking-reminders','* * * * *', $job$
 select net.http_post(url:='https://xwctsfpqwugygxpsrcfw.supabase.co/functions/v1/lacorte-booking-push',headers:=jsonb_build_object('Content-Type','application/json','x-lacorte-push-secret',(select decrypted_secret from vault.decrypted_secrets where name='lacorte_push_internal' limit 1)),body:='{}'::jsonb);
$job$);
