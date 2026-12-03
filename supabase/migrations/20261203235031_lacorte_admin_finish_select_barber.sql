-- Admin can choose the responsible barber at checkout; changes roll back if checkout fails.
create or replace function private.lacorte_admin_finish_checkout(p_queue_id uuid,p_barber_id text,p_service_ids text[],p_discount_amount numeric,p_payments jsonb,p_observation text,p_products jsonb,p_refund_confirmed boolean)
returns void language plpgsql security definer set search_path='' as $$
declare q public.lacorte_queue%rowtype; b public.barbers%rowtype;
begin
 if auth.uid() is null or private.is_lacorte_admin() is distinct from true then raise exception 'Acesso exclusivo do administrador.'; end if;
 select * into q from public.lacorte_queue where id=p_queue_id and status='in_progress' for update;
 if not found then raise exception 'Atendimento não está em andamento.'; end if;
 select * into b from public.barbers where id=p_barber_id and active=true for share;
 if not found then raise exception 'Selecione um barbeiro ativo.'; end if;
 if q.barber_id is distinct from b.id then
   update public.lacorte_queue set barber_id=b.id, commission_percent=b.commission_percent where id=p_queue_id;
 end if;
 perform private.lacorte_finish_checkout_edited(p_queue_id,p_service_ids,p_discount_amount,p_payments,p_observation,p_products,p_refund_confirmed);
end $$;
revoke all on function private.lacorte_admin_finish_checkout(uuid,text,text[],numeric,jsonb,text,jsonb,boolean) from public,anon;
grant execute on function private.lacorte_admin_finish_checkout(uuid,text,text[],numeric,jsonb,text,jsonb,boolean) to authenticated;
create or replace function public.lacorte_admin_finish_checkout(p_queue_id uuid,p_barber_id text,p_service_ids text[],p_discount_amount numeric,p_payments jsonb,p_observation text,p_products jsonb,p_refund_confirmed boolean)
returns void language sql security invoker set search_path='' as $$ select private.lacorte_admin_finish_checkout(p_queue_id,p_barber_id,p_service_ids,p_discount_amount,p_payments,p_observation,p_products,p_refund_confirmed); $$;
revoke all on function public.lacorte_admin_finish_checkout(uuid,text,text[],numeric,jsonb,text,jsonb,boolean) from public,anon;
grant execute on function public.lacorte_admin_finish_checkout(uuid,text,text[],numeric,jsonb,text,jsonb,boolean) to authenticated;
