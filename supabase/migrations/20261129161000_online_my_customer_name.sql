create or replace function public.lacorte_online_my_customer_name()
returns text
language plpgsql security definer set search_path='pg_catalog','public','pg_temp'
as $$
declare v_name text;
begin
 if auth.uid() is null then raise exception 'Autenticação obrigatória'; end if;
 select nullif(btrim(concat_ws(' ',c.first_name,c.last_name)),'') into v_name
 from public.customers c
 where c.user_id=auth.uid() and c.deleted_at is null
 order by c.created_at limit 1;
 return v_name;
end $$;
revoke all on function public.lacorte_online_my_customer_name() from public,anon;
grant execute on function public.lacorte_online_my_customer_name() to authenticated;