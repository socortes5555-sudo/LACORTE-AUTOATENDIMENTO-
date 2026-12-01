create table public.lacorte_commission_settlement_items (
 queue_id uuid primary key references public.lacorte_queue(id) on delete restrict,
 settlement_id uuid not null,
 barber_id text not null,
 barber_name text not null,
 service_date date not null,
 amount numeric(12,2) not null check(amount > 0),
 paid_at timestamptz not null default now(),
 paid_by uuid not null
);
alter table public.lacorte_commission_settlement_items enable row level security;
revoke all on public.lacorte_commission_settlement_items from public, anon, authenticated;
grant select on public.lacorte_commission_settlement_items to authenticated;
create policy commission_settlement_read on public.lacorte_commission_settlement_items for select to authenticated using ((select private.is_lacorte_admin()) or private.is_lacorte_barber(barber_id));
create index commission_settlement_barber_paid_idx on public.lacorte_commission_settlement_items(barber_id, paid_at desc);
create index commission_pending_queue_idx on public.lacorte_queue(barber_id, queue_date) where status='completed' and commission_amount>0;
create function public.lacorte_commission_summary() returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if auth.uid() is null or not private.is_lacorte_admin() then raise exception 'Acesso restrito'; end if;
 return jsonb_build_object(
 'pending',coalesce((select jsonb_agg(to_jsonb(x) order by x.barber_name) from (
 select b.id barber_id,b.name barber_name,coalesce(sum(q.commission_amount),0) amount,count(q.id) services,min(q.queue_date) period_start,max(q.queue_date) period_end
 from public.barbers b left join public.lacorte_queue q on q.barber_id=b.id and q.status='completed' and q.commission_amount>0 and not exists(select 1 from public.lacorte_commission_settlement_items s where s.queue_id=q.id)
 where b.id<>'barbeiro-1' group by b.id,b.name,b.active having b.active or count(q.id)>0
 ) x),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.paid_at desc) from (
 select settlement_id,barber_id,barber_name,min(service_date) period_start,max(service_date) period_end,sum(amount) amount,count(*) services,max(paid_at) paid_at
 from public.lacorte_commission_settlement_items group by settlement_id,barber_id,barber_name
 ) h),'[]'::jsonb));
end $$;
create function private.lacorte_settle_commission_internal(p_barber_id text,p_expected_amount numeric,p_expected_count bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid:=gen_random_uuid(); v_amount numeric; v_count bigint; v_name text; v_rows uuid[];
begin
 if auth.uid() is null or not private.is_lacorte_admin() then raise exception 'Acesso restrito'; end if;
 if p_barber_id is null or p_barber_id='barbeiro-1' then raise exception 'Profissional inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended('lacorte_commission:'||p_barber_id,0));
 select name into v_name from public.barbers where id=p_barber_id;
 if not found then raise exception 'Profissional não encontrado'; end if;
 select coalesce(sum(t.commission_amount),0),count(*),array_agg(t.id) into v_amount,v_count,v_rows from (
 select q.id,q.commission_amount from public.lacorte_queue q where q.barber_id=p_barber_id and q.status='completed' and q.commission_amount>0
 and not exists(select 1 from public.lacorte_commission_settlement_items s where s.queue_id=q.id) for update of q
 ) t;
 if v_count=0 or v_amount is distinct from p_expected_amount or v_count is distinct from p_expected_count then raise exception 'O saldo mudou. Atualize e confira antes de quitar.'; end if;
 insert into public.lacorte_commission_settlement_items(queue_id,settlement_id,barber_id,barber_name,service_date,amount,paid_by)
 select id,v_id,p_barber_id,v_name,queue_date,commission_amount,auth.uid() from public.lacorte_queue where id=any(v_rows);
 return jsonb_build_object('settlement_id',v_id,'amount',v_amount,'services',v_count);
end $$;
create function public.lacorte_settle_commission(p_barber_id text,p_expected_amount numeric,p_expected_count bigint) returns jsonb language sql security invoker set search_path='' as $$ select private.lacorte_settle_commission_internal(p_barber_id,p_expected_amount,p_expected_count) $$;
revoke all on function private.lacorte_settle_commission_internal(text,numeric,bigint),public.lacorte_settle_commission(text,numeric,bigint),public.lacorte_commission_summary() from public,anon,authenticated;
grant execute on function private.lacorte_settle_commission_internal(text,numeric,bigint),public.lacorte_settle_commission(text,numeric,bigint),public.lacorte_commission_summary() to authenticated;