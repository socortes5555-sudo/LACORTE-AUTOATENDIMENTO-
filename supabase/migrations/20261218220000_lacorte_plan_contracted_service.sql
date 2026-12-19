alter table public.lacorte_customer_plans
  add column if not exists included_service_id text references public.services(id);

do $migration$
declare
  d text;
  old_block text := $old$
 IF cardinality(p_service_ids)=1 AND p_service_ids[1] IN ('corte','corte-barba') THEN
  SELECT cp.id,cp.plan_name INTO v_plan_id,v_plan_name FROM public.lacorte_customer_plans cp
  WHERE cp.customer_id=p_customer_id AND cp.status='active' AND cp.start_date<=v_date AND cp.expires_at>=v_date AND cp.used_cuts<cp.included_cuts
  ORDER BY cp.created_at DESC LIMIT 1 FOR UPDATE;
  IF v_plan_id IS NOT NULL THEN
   SELECT COUNT(*) INTO v_reserved_count FROM public.lacorte_plan_cut_reservations r WHERE r.customer_plan_id=v_plan_id AND r.status='reserved';
   IF (SELECT cp.used_cuts+v_reserved_count<cp.included_cuts FROM public.lacorte_customer_plans cp WHERE cp.id=v_plan_id) THEN
    IF p_service_ids[1]='corte' THEN v_total:=0;
    ELSE SELECT s.price INTO v_beard_price FROM public.services s WHERE s.id='barba' AND s.active=true; IF NOT FOUND THEN RAISE EXCEPTION 'Serviço Barba indisponível.'; END IF; v_total:=v_beard_price; END IF;
   ELSE v_plan_id:=NULL;v_plan_name:=NULL;END IF;
  END IF;
 END IF;
$old$;
  new_block text := $new$
 IF cardinality(p_service_ids)>0 THEN
  SELECT cp.id,cp.plan_name,cp.included_service_id
    INTO v_plan_id,v_plan_name,v_plan_service_id
  FROM public.lacorte_customer_plans cp
  WHERE cp.customer_id=p_customer_id AND cp.status='active'
    AND cp.start_date<=v_date AND cp.expires_at>=v_date
    AND cp.used_cuts<cp.included_cuts
    AND cp.included_service_id=ANY(p_service_ids)
  ORDER BY cp.created_at DESC LIMIT 1 FOR UPDATE;
  IF v_plan_id IS NOT NULL THEN
   SELECT COUNT(*) INTO v_reserved_count
   FROM public.lacorte_plan_cut_reservations r
   WHERE r.customer_plan_id=v_plan_id AND r.status='reserved';
   IF (SELECT cp.used_cuts+v_reserved_count<cp.included_cuts
       FROM public.lacorte_customer_plans cp WHERE cp.id=v_plan_id) THEN
    SELECT s.price INTO v_service_price
    FROM public.services s WHERE s.id=v_plan_service_id AND s.active=true;
    IF NOT FOUND THEN RAISE EXCEPTION 'O serviço contratado no plano está indisponível.'; END IF;
    v_total:=greatest(0,v_total-v_service_price);
   ELSE
    v_plan_id:=NULL;v_plan_name:=NULL;v_plan_service_id:=NULL;
   END IF;
  END IF;
 END IF;
$new$;
begin
  d:=pg_get_functiondef('public.lacorte_create_queue_entry_kiosk(uuid,text[])'::regprocedure);
  if position('v_beard_price numeric(10,2);' in d)=0 then
    raise exception 'A declaração original da função mudou; migração interrompida.';
  end if;
  d:=replace(d,'v_reserved_count integer; v_beard_price numeric(10,2);',
    'v_reserved_count integer; v_plan_service_id text; v_service_price numeric(10,2);');
  if position(old_block in d)=0 then
    raise exception 'A regra original de plano não foi encontrada; migração interrompida.';
  end if;
  d:=replace(d,old_block,new_block);
  d:=replace(d,
    'CASE WHEN v_plan_id IS NOT NULL THEN v_total ELSE s.price END',
    'CASE WHEN v_plan_id IS NOT NULL AND s.id=v_plan_service_id THEN 0 ELSE s.price END');
  d:=replace(d,
    'VALUES(v_queue_id,v_plan_id,p_service_ids[1],v_plan_name,v_original_total,v_total,''reserved'');',
    'VALUES(v_queue_id,v_plan_id,v_plan_service_id,v_plan_name,v_service_price,0,''reserved'');');
  if position('v_plan_service_id' in d)=0 or position('CASE WHEN v_plan_id IS NOT NULL AND s.id=v_plan_service_id THEN 0 ELSE s.price END' in d)=0 then
    raise exception 'Não foi possível aplicar a precificação do serviço coberto.';
  end if;
  execute d;
end;
$migration$;