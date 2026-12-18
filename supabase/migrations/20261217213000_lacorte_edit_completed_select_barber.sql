-- Permite corrigir o barbeiro responsável ao editar um atendimento concluído.
-- A comissão de serviços passa a usar a porcentagem cadastrada para o barbeiro escolhido.
create or replace function private.lacorte_edit_completed_appointment(
  p_queue_id uuid, p_expected_edit timestamptz, p_services jsonb,
  p_discount numeric, p_payments jsonb, p_barber_id text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  q public.lacorte_queue%rowtype;
  b public.barbers%rowtype;
  services_before jsonb;
  payments_before jsonb;
  service_total numeric;
  product_total numeric;
  product_commission numeric;
  gross numeric;
  net numeric;
  prepaid numeric;
  pix numeric;
  methods integer;
  single_method text;
  edited_at timestamptz;
begin
  if not private.is_lacorte_admin() then
    raise exception 'Apenas o administrador pode editar atendimentos concluídos.' using errcode = '42501';
  end if;
  select * into q from public.lacorte_queue where id = p_queue_id and status = 'completed' for update;
  if not found then raise exception 'Esse atendimento já não está disponível para edição.'; end if;
  if q.completed_edited_at is distinct from p_expected_edit then
    raise exception 'O atendimento foi atualizado. Feche a edição e abra novamente.';
  end if;

  select * into b from public.barbers where id = p_barber_id and active = true for share;
  if not found then raise exception 'Selecione um barbeiro ativo.'; end if;

  if jsonb_typeof(p_services) is distinct from 'array' or jsonb_typeof(p_payments) is distinct from 'array' then
    raise exception 'Informe os serviços e os pagamentos.';
  end if;
  if jsonb_array_length(p_services) > 25 or jsonb_array_length(p_payments) > 4
    or p_discount is null or p_discount not between 0 and 99999999.99 or p_discount <> round(p_discount, 2) then
    raise exception 'Confira os serviços, pagamentos e desconto.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_services) as input(item_id uuid, service_id text, price numeric)
    left join public.lacorte_queue_items i on i.id = input.item_id and i.queue_id = q.id
    left join public.services s on s.id = input.service_id
    where input.service_id is null or input.price is null or input.price not between 0 and 99999999.99
       or input.price <> round(input.price, 2) or (input.item_id is not null and i.id is null)
       or (input.service_id is distinct from i.service_id and s.active is distinct from true)
  ) or exists (
    select 1 from jsonb_to_recordset(p_services) as input(item_id uuid)
    where item_id is not null group by item_id having count(*) > 1
  ) then raise exception 'Confira os serviços e seus valores.'; end if;
  if exists (
    select 1 from public.lacorte_plan_cut_reservations r
    where r.queue_id = q.id and r.status = 'consumed' and not exists (
      select 1 from jsonb_to_recordset(p_services) as input(service_id text) where input.service_id = r.service_id
    )
  ) then raise exception 'Mantenha o serviço já utilizado no plano do cliente.'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_payments) as input(method text, amount numeric)
    where method is null or method not in ('pix','dinheiro','debito','credito')
       or amount is null or amount not between 0.01 and 99999999.99 or amount <> round(amount, 2)
  ) or exists (
    select 1 from jsonb_to_recordset(p_payments) as input(method text) group by method having count(*) > 1
  ) then raise exception 'Confira as formas e os valores dos pagamentos.'; end if;

  select coalesce(sum(line_total), 0), coalesce(sum(line_total * commission_percent_snapshot / 100), 0)
    into product_total, product_commission from public.lacorte_queue_product_items where queue_id = q.id;
  if jsonb_array_length(p_services) = 0 and not exists (
    select 1 from public.lacorte_queue_product_items where queue_id = q.id
  ) then raise exception 'Mantenha pelo menos um serviço ou produto no atendimento.'; end if;
  select coalesce(sum(price), 0) into service_total from jsonb_to_recordset(p_services) as input(price numeric);
  gross := service_total + product_total;
  net := gross - p_discount;
  if gross > 99999999.99 or net < 0 or net <> (
    select coalesce(sum(amount), 0) from jsonb_to_recordset(p_payments) as input(amount numeric)
  ) then raise exception 'A soma dos pagamentos precisa ser igual ao total após o desconto.'; end if;

  prepaid := coalesce(private.lacorte_checkout_prepaid(q.id), 0);
  select count(*), min(method), coalesce(sum(amount) filter (where method = 'pix'), 0)
    into methods, single_method, pix from jsonb_to_recordset(p_payments) as input(method text, amount numeric);
  if prepaid > 0 and pix < least(prepaid, coalesce((
    select sum(amount) from public.lacorte_queue_payments where queue_id = q.id and payment_method = 'pix'
  ), case when q.payment_method = 'pix' then q.total_amount else 0 end)) then
    raise exception 'Mantenha o Pix antecipado já registrado neste atendimento.';
  end if;

  select coalesce(jsonb_agg(to_jsonb(i)), '[]') into services_before from public.lacorte_queue_items i where i.queue_id = q.id;
  select coalesce(jsonb_agg(to_jsonb(p)), '[]') into payments_before from public.lacorte_queue_payments p where p.queue_id = q.id;
  edited_at := clock_timestamp();
  insert into private.lacorte_completed_edits
    values (q.id, edited_at, auth.uid(),
      jsonb_build_object('gross', q.gross_amount, 'discount', q.discount_amount, 'total', q.total_amount,
        'commission', q.commission_amount, 'payment_method', q.payment_method,
        'barber_id', q.barber_id, 'commission_percent', q.commission_percent), services_before, payments_before);

  delete from public.lacorte_queue_items i where i.queue_id = q.id and not exists (
    select 1 from jsonb_to_recordset(p_services) as input(item_id uuid) where input.item_id = i.id
  );
  update public.lacorte_queue_items i
    set service_id = s.id, service_name = case when i.service_id = s.id then i.service_name else s.name end,
        unit_price = input.price
    from jsonb_to_recordset(p_services) as input(item_id uuid, service_id text, price numeric)
    join public.services s on s.id = input.service_id
    where i.id = input.item_id and i.queue_id = q.id;
  insert into public.lacorte_queue_items (queue_id, service_id, service_name, unit_price)
    select q.id, s.id, s.name, input.price
    from jsonb_to_recordset(p_services) as input(item_id uuid, service_id text, price numeric)
    join public.services s on s.id = input.service_id where input.item_id is null;

  delete from public.lacorte_queue_payments where queue_id = q.id;
  insert into public.lacorte_queue_payments (queue_id, payment_method, amount)
    select q.id, method, amount from jsonb_to_recordset(p_payments) as input(method text, amount numeric);
  update public.lacorte_queue
    set barber_id = b.id,
        commission_percent = b.commission_percent,
        gross_amount = gross,
        discount_amount = p_discount,
        total_amount = net,
        payment_method = case methods when 0 then 'cortesia' when 1 then single_method else 'misto' end,
        commission_amount = case when gross = 0 then 0 else
          round((service_total * coalesce(b.commission_percent, 0) / 100 + product_commission) * net / gross, 2) end,
        completed_edited_at = edited_at
    where id = q.id;
end;
$$;

create or replace function public.lacorte_edit_completed_appointment(
  p_queue_id uuid, p_expected_edit timestamptz, p_services jsonb,
  p_discount numeric, p_payments jsonb, p_barber_id text
) returns void language sql security invoker set search_path = ''
as $$
  select private.lacorte_edit_completed_appointment(p_queue_id, p_expected_edit, p_services, p_discount, p_payments, p_barber_id);
$$;
revoke all on function private.lacorte_edit_completed_appointment(uuid,timestamptz,jsonb,numeric,jsonb,text) from public, anon;
revoke all on function public.lacorte_edit_completed_appointment(uuid,timestamptz,jsonb,numeric,jsonb,text) from public, anon;
grant execute on function private.lacorte_edit_completed_appointment(uuid,timestamptz,jsonb,numeric,jsonb,text) to authenticated;
grant execute on function public.lacorte_edit_completed_appointment(uuid,timestamptz,jsonb,numeric,jsonb,text) to authenticated;
