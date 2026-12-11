-- O código continua no histórico quando o cadastro tem um código. A venda usa o ID do produto.
alter table public.lacorte_product_sales alter column product_code drop not null;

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
    where id=p_product_id and active for update;
  if not found then raise exception 'Produto indisponível. Busque o produto novamente.'; end if;
  if product.price <> p_unit_price then raise exception 'O preço mudou. Busque o produto novamente.'; end if;
  if product.stock_quantity < p_quantity then raise exception 'Estoque insuficiente. Busque o produto novamente.'; end if;

  insert into public.lacorte_product_sales
    (id,customer_id,customer_name,sold_by,product_id,product_name,product_code,quantity,unit_price,payment_method,barber_id,commission_percent)
    values (p_request_id,p_customer_id,buyer_name,seller,product.id,product.name,product.sku,p_quantity,product.price,p_payment_method,seller_barber_id,sale_commission)
    returning * into sale;
  update public.lacorte_products set stock_quantity=stock_quantity-p_quantity where id=product.id;
  insert into public.lacorte_product_stock_movements(product_id,quantity_delta,reason,created_by)
    values (product.id,-p_quantity,'Venda avulsa #'||sale.id::text,seller);
  return jsonb_build_object('sale_id',sale.id,'total_amount',sale.total_amount,'commission_amount',sale.commission_amount);
end $$;

create function public.lacorte_search_sale_products(p_query text)
returns table(id uuid, name text, sku text, description text, image_url text, price numeric, stock_quantity integer)
language sql stable security invoker set search_path='' as $$
  with input as (
    select translate(lower(btrim(p_query)),
      'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc') as term
    where char_length(btrim(p_query)) between 1 and 100
  )
  select p.id,p.name,p.sku,p.description,p.image_url,p.price,p.stock_quantity
  from public.lacorte_products p
  cross join input i
  cross join lateral (select translate(lower(p.name),
    'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc') as name) normalized
  where ((select private.is_lacorte_admin()) or (select private.lacorte_product_seller_barber_id()) is not null)
    and p.active and p.stock_quantity>0 and strpos(normalized.name,i.term)>0
  order by (normalized.name=i.term) desc,(strpos(normalized.name,i.term)=1) desc,p.name,p.id
  limit 20
$$;
revoke all on function public.lacorte_search_sale_products(text) from public,anon,authenticated;
grant execute on function public.lacorte_search_sale_products(text) to authenticated;
