create table if not exists public.lacorte_admin_push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 admin_user_id uuid not null references auth.users(id) on delete cascade,
 endpoint text not null unique,
 p256dh text not null,
 auth_key text not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists lacorte_push_admin_user on public.lacorte_admin_push_subscriptions(admin_user_id);
alter table public.lacorte_admin_push_subscriptions enable row level security;
revoke all on public.lacorte_admin_push_subscriptions from public,anon,authenticated;
create or replace function public.lacorte_admin_push_register(p_endpoint text,p_p256dh text,p_auth text)
returns void language plpgsql security definer set search_path='pg_catalog','public','pg_temp' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.lacorte_user_roles where user_id=auth.uid() and role='admin') then raise exception 'Acesso restrito ao administrador';end if;
 if length(p_endpoint)>2048 or p_endpoint not like 'https://%' or length(p_p256dh)>256 or length(p_auth)>256 then raise exception 'Inscrição inválida';end if;
 insert into public.lacorte_admin_push_subscriptions(admin_user_id,endpoint,p256dh,auth_key)
 values(auth.uid(),p_endpoint,p_p256dh,p_auth)
 on conflict(endpoint) do update set admin_user_id=excluded.admin_user_id,p256dh=excluded.p256dh,auth_key=excluded.auth_key,updated_at=now();
end $$;
revoke all on function public.lacorte_admin_push_register(text,text,text) from public,anon;
grant execute on function public.lacorte_admin_push_register(text,text,text) to authenticated;