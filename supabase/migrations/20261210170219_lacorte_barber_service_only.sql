CREATE OR REPLACE FUNCTION private.lacorte_finish_service_details_with_products_internal(p_queue_id uuid, p_discount_amount numeric, p_payments jsonb, p_observation text, p_products jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_queue public.lacorte_queue%rowtype;
  v_product public.lacorte_products%rowtype;
  v_line jsonb;
  v_product_id uuid;
  v_quantity integer;
  v_line_total numeric(10,2);
  v_service_gross numeric(10,2);
  v_product_gross numeric(10,2) := 0;
  v_product_commission numeric(10,2) := 0;
  v_total_gross numeric(10,2);
  v_discount numeric(10,2);
  v_net numeric(10,2);
  v_commission_factor numeric(12,8);
  v_product_count integer;
  v_distinct_count integer;
  v_ticket text;
begin
  if auth.uid() is null then
    raise exception 'Usuário não autenticado.';
  end if;

  select * into v_queue
  from public.lacorte_queue
  where id = p_queue_id and status = 'in_progress'
  for update;

  if not found then
    raise exception 'Atendimento não está em andamento.';
  end if;

  if not (private.is_lacorte_admin() or private.is_lacorte_barber(v_queue.barber_id)) then
    raise exception 'Você não tem permissão para finalizar este atendimento.';
  end if;

  if jsonb_typeof(p_products) is distinct from 'array' then
    raise exception 'A lista de produtos da comanda é inválida.';
  end if;

  if p_products <> '[]'::jsonb and private.is_lacorte_admin() is distinct from true then
    raise exception 'Somente o administrador pode incluir produtos.';
  end if;

  select count(*) into v_product_count
  from jsonb_array_elements(p_products);

  if v_product_count > 30 then
    raise exception 'Adicione no máximo 30 produtos diferentes por comanda.';
  end if;

  select count(distinct value->>'product_id') into v_distinct_count
  from jsonb_array_elements(p_products);

  if v_product_count <> v_distinct_count then
    raise exception 'Não repita o mesmo produto na comanda.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_products) entry(value)
    where jsonb_typeof(value) is distinct from 'object'
       or nullif(value->>'product_id','') is null
       or nullif(value->>'quantity','') is null
  ) then
    raise exception 'Informe produto e quantidade em cada item.';
  end if;

  v_service_gross := round(
    coalesce(v_queue.gross_amount, v_queue.total_amount), 2
  );
  v_ticket := coalesce(v_queue.group_ticket_number::text, v_queue.queue_number::text);

  for v_line in
    select entry.value
    from jsonb_array_elements(p_products) entry(value)
    order by entry.value->>'product_id'
  loop
    begin
      v_product_id := (v_line->>'product_id')::uuid;
      v_quantity := (v_line->>'quantity')::integer;
      if (v_line->>'quantity')::numeric <> v_quantity then
        raise exception 'A quantidade deve ser um número inteiro.';
      end if;
    exception when others then
      raise exception 'Produto ou quantidade inválida na comanda.';
    end;

    if v_quantity < 1 or v_quantity > 99 then
      raise exception 'A quantidade de cada produto deve ficar entre 1 e 99.';
    end if;

    select * into v_product
    from public.lacorte_products
    where id = v_product_id and active = true
    for update;

    if not found then
      raise exception 'Um dos produtos foi desativado ou não existe.';
    end if;

    if v_product.stock_quantity < v_quantity then
      raise exception 'Estoque insuficiente para o produto: %.', v_product.name;
    end if;

    v_line_total := round(v_product.price * v_quantity, 2);

    insert into public.lacorte_queue_product_items (
      queue_id, product_id, product_name_snapshot, sku_snapshot,
      quantity, unit_price, line_total, commission_percent_snapshot, added_by
    ) values (
      p_queue_id, v_product.id, v_product.name, v_product.sku,
      v_quantity, v_product.price, v_line_total, v_product.commission_percent, auth.uid()
    );

    update public.lacorte_products
    set stock_quantity = stock_quantity - v_quantity
    where id = v_product.id;

    insert into public.lacorte_product_stock_movements (
      product_id, quantity_delta, reason, created_by
    ) values (
      v_product.id, -v_quantity, 'Venda na comanda #' || v_ticket, auth.uid()
    );

    v_product_gross := v_product_gross + v_line_total;
    v_product_commission := v_product_commission
      + (v_line_total * v_product.commission_percent / 100);
  end loop;

  v_total_gross := round(v_service_gross + v_product_gross, 2);
  update public.lacorte_queue
  set gross_amount = v_total_gross,
      total_amount = v_total_gross
  where id = p_queue_id;

  perform private.lacorte_finish_service_details_internal(
    p_queue_id, p_discount_amount, p_payments, p_observation
  );

  v_discount := round(coalesce(p_discount_amount, 0), 2);
  v_net := v_total_gross - v_discount;
  v_commission_factor := case
    when v_total_gross > 0 then greatest(v_net, 0) / v_total_gross
    else 0
  end;

  update public.lacorte_queue
  set commission_amount = round((
    v_service_gross * coalesce(v_queue.commission_percent, 0) / 100
    + v_product_commission
  ) * v_commission_factor, 2)
  where id = p_queue_id;
end;
$function$;
