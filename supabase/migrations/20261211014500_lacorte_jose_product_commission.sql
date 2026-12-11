alter table public.barbers add column product_sales_enabled boolean not null default false;
grant select (product_sales_enabled) on public.barbers to authenticated;

-- O número exibido no painel não é o identificador do cadastro do José.
do $$
declare jose_id text;
begin
  select b.id into strict jose_id
  from public.barbers b
  where b.active and lower(btrim(b.name)) = 'josé conceição'
    and exists (select 1 from public.lacorte_user_roles r where r.barber_id=b.id and r.role='barber');
  update public.barbers set product_sales_enabled=true where id=jose_id;
end $$;

create function private.lacorte_product_seller_barber_id() returns text
language sql stable security invoker set search_path='' as $$
  select b.id from public.barbers b
  where b.active and b.product_sales_enabled and private.is_lacorte_barber(b.id)
$$;
revoke all on function private.lacorte_product_seller_barber_id() from public, anon;
grant execute on function private.lacorte_product_seller_barber_id() to authenticated;

-- A comissão avulsa é gravada na venda e mantém a taxa histórica de cada registro.
alter table public.lacorte_product_sales
  add column barber_id text references public.barbers(id) on delete restrict,
  add column commission_percent numeric(5,2) not null default 0 check (commission_percent between 0 and 100),
  add column commission_amount numeric(12,2) generated always as
    (round(quantity * unit_price * commission_percent / 100, 2)) stored;
create index lacorte_product_sales_barber_commission_idx
  on public.lacorte_product_sales(barber_id, created_at) where commission_amount > 0;

alter policy lacorte_product_sales_admin_read on public.lacorte_product_sales
  using ((select private.is_lacorte_admin()) or (
    barber_id = (select private.lacorte_product_seller_barber_id())
    and sold_by = (select auth.uid())
  ));

create or replace function private.lacorte_record_product_sale(
  p_request_id uuid, p_customer_id uuid, p_product_id uuid, p_quantity integer,
  p_unit_price numeric, p_payment_method text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  seller uuid := auth.uid();
  buyer_name text;
  seller_barber_id text := private.lacorte_product_seller_barber_id();
  sale_commission numeric(5,2) := case when seller_barber_id is not null then 5 else 0 end;
  product public.lacorte_products%rowtype;
  sale public.lacorte_product_sales%rowtype;
begin
  if seller is null or (not private.is_lacorte_admin() and seller_barber_id is null) then
    raise exception 'Você não tem permissão para vender produtos.';
  end if;
  if p_request_id is null or p_customer_id is null or p_product_id is null
    or p_quantity is null or p_quantity not between 1 and 99
    or p_unit_price is null or p_unit_price < 0 or p_payment_method is null
    or p_payment_method not in ('pix','dinheiro','credito','debito') then
    raise exception 'Confira o cliente, o produto, a quantidade e a forma de pagamento.';
  end if;

  -- Serialize retries before touching inventory. The primary key also guards uniqueness.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lacorte_product_sale:'||p_request_id::text,0));
  select * into sale from public.lacorte_product_sales where id=p_request_id;
  if found then
    if (sale.sold_by,sale.customer_id,sale.product_id,sale.quantity,sale.unit_price,sale.payment_method)
      is distinct from (seller,p_customer_id,p_product_id,p_quantity,p_unit_price,p_payment_method) then
      raise exception 'Este identificador já pertence a outra venda.';
    end if;
    return jsonb_build_object('sale_id',sale.id,'total_amount',sale.total_amount,'commission_amount',sale.commission_amount);
  end if;

  select trim(concat_ws(' ',c.first_name,c.last_name)) into buyer_name
    from public.customers c where c.id=p_customer_id and c.deleted_at is null for no key update;
  if not found then raise exception 'Cadastro não encontrado ou removido.'; end if;

  select * into product from public.lacorte_products
    where id=p_product_id and active and sku is not null for update;
  if not found then raise exception 'Produto indisponível. Confira o código cadastrado.'; end if;
  if product.price <> p_unit_price then raise exception 'O preço mudou. Busque o código novamente.'; end if;
  if product.stock_quantity < p_quantity then raise exception 'Estoque insuficiente. Busque o código novamente.'; end if;

  insert into public.lacorte_product_sales
    (id,customer_id,customer_name,sold_by,product_id,product_name,product_code,quantity,unit_price,payment_method,barber_id,commission_percent)
    values (p_request_id,p_customer_id,buyer_name,seller,product.id,product.name,product.sku,p_quantity,product.price,p_payment_method,seller_barber_id,sale_commission)
    returning * into sale;
  update public.lacorte_products set stock_quantity=stock_quantity-p_quantity where id=product.id;
  insert into public.lacorte_product_stock_movements(product_id,quantity_delta,reason,created_by)
    values (product.id,-p_quantity,'Venda avulsa #'||sale.id::text,seller);
  return jsonb_build_object('sale_id',sale.id,'total_amount',sale.total_amount,'commission_amount',sale.commission_amount);
end $$;

create or replace function public.lacorte_find_sale_product(p_code text)
returns table(id uuid, name text, sku text, description text, image_url text, price numeric, stock_quantity integer)
language sql stable security invoker set search_path='' as $$
  select p.id,p.name,p.sku,p.description,p.image_url,p.price,p.stock_quantity
  from public.lacorte_products p
  where ((select private.is_lacorte_admin()) or (select private.lacorte_product_seller_barber_id()) is not null)
    and p.active and lower(btrim(p.sku))=lower(btrim(p_code))
$$;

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
  v_product_rate numeric(5,2);
  v_seller_barber_id text := private.lacorte_product_seller_barber_id();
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

  if p_products <> '[]'::jsonb and not (
    private.is_lacorte_admin() or (v_queue.barber_id is not distinct from v_seller_barber_id and v_seller_barber_id is not null)
  ) then
    raise exception 'Você não tem permissão para incluir produtos.';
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
    v_product_rate := case when v_queue.barber_id = v_seller_barber_id then 5 else v_product.commission_percent end;

    insert into public.lacorte_queue_product_items (
      queue_id, product_id, product_name_snapshot, sku_snapshot,
      quantity, unit_price, line_total, commission_percent_snapshot, added_by
    ) values (
      p_queue_id, v_product.id, v_product.name, v_product.sku,
      v_quantity, v_product.price, v_line_total, v_product_rate, auth.uid()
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
      + (v_line_total * v_product_rate / 100);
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

-- As vendas avulsas entram na mesma quitação dos atendimentos, sem lançamentos duplicados.
alter table public.lacorte_product_sales
  add column settlement_id uuid,
  add column settled_at timestamptz,
  add column settled_by uuid,
  add column settled_barber_name text;

create or replace function public.lacorte_commission_summary() returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if auth.uid() is null or not private.is_lacorte_admin() then raise exception 'Acesso restrito'; end if;
 return jsonb_build_object(
 'pending',coalesce((select jsonb_agg(to_jsonb(x) order by x.barber_name) from (
 select b.id barber_id,b.name barber_name,coalesce(sum(p.amount),0) amount,count(p.id) services,
        count(p.id) filter (where not p.product_sale) appointments,
        count(p.id) filter (where p.product_sale) product_sales,
        min(p.sale_date) period_start,max(p.sale_date) period_end
 from public.barbers b left join lateral (
   select q.id,q.commission_amount amount,q.queue_date sale_date,false product_sale
   from public.lacorte_queue q
   where q.barber_id=b.id and q.status='completed' and q.commission_amount>0
     and not exists(select 1 from public.lacorte_commission_settlement_items s where s.queue_id=q.id)
   union all
   select s.id,s.commission_amount,timezone('America/Sao_Paulo',s.created_at)::date,true
   from public.lacorte_product_sales s
   where s.barber_id=b.id and s.commission_amount>0 and s.settlement_id is null
 ) p on true
 where b.id<>'barbeiro-1' group by b.id,b.name,b.active having b.active or count(p.id)>0
 ) x),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.paid_at desc) from (
 select settlement_id,barber_id,barber_name,min(service_date) period_start,max(service_date) period_end,sum(amount) amount,count(*) services,max(paid_at) paid_at
 from (
   select settlement_id,barber_id,barber_name,service_date,amount,paid_at
   from public.lacorte_commission_settlement_items
   union all
   select settlement_id,barber_id,settled_barber_name,timezone('America/Sao_Paulo',created_at)::date,commission_amount,settled_at
   from public.lacorte_product_sales where settlement_id is not null
 ) paid
 group by settlement_id,barber_id,barber_name
 ) h),'[]'::jsonb));
end $$;
create or replace function private.lacorte_settle_commission_internal(p_barber_id text,p_expected_amount numeric,p_expected_count bigint) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid:=gen_random_uuid(); v_amount numeric; v_count bigint; v_name text; v_rows uuid[]; v_sales uuid[]; v_sales_amount numeric; v_sales_count bigint;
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
 select coalesce(sum(t.commission_amount),0),count(*),array_agg(t.id)
 into v_sales_amount,v_sales_count,v_sales from (
   select s.id,s.commission_amount from public.lacorte_product_sales s
   where s.barber_id=p_barber_id and s.commission_amount>0 and s.settlement_id is null
   for update of s
 ) t;
 v_amount := v_amount + v_sales_amount;
 v_count := v_count + v_sales_count;
 if v_count=0 or v_amount is distinct from p_expected_amount or v_count is distinct from p_expected_count then raise exception 'O saldo mudou. Atualize e confira antes de quitar.'; end if;
 insert into public.lacorte_commission_settlement_items(queue_id,settlement_id,barber_id,barber_name,service_date,amount,paid_by)
 select id,v_id,p_barber_id,v_name,queue_date,commission_amount,auth.uid() from public.lacorte_queue where id=any(v_rows);
 update public.lacorte_product_sales
 set settlement_id=v_id,settled_at=now(),settled_by=auth.uid(),settled_barber_name=v_name
 where id=any(v_sales);
 return jsonb_build_object('settlement_id',v_id,'amount',v_amount,'services',v_count);
end $$;
