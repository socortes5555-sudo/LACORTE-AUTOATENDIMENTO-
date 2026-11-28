import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(
  "supabase/migrations/20261128173821_whatsapp_manual_order_rate_limit_lock.sql",
  "utf8",
);
const start = sql.indexOf("create or replace function public.lacorte_whatsapp_request");
const end = sql.indexOf("revoke all on function public.lacorte_whatsapp_request", start);
assert.notEqual(start, -1);
assert.notEqual(end, -1);
const request = sql.slice(start, end);

test("serializa pedidos concorrentes por cliente antes de verificar o limite diário", () => {
  const customerLookup = request.indexOf("select id into v_customer");
  const lock = request.indexOf("pg_advisory_xact_lock");
  const pendingCount = request.indexOf("select count(*)");
  const insert = request.indexOf("insert into public.lacorte_whatsapp_orders");
  assert.ok(customerLookup >= 0);
  assert.ok(lock > customerLookup, "o cliente precisa ser resolvido antes do lock");
  assert.match(request, /lacorte:whatsapp-order:/);
  assert.match(request, /v_customer::text/);
  assert.ok(pendingCount > lock, "o limite deve ser consultado sob o lock");
  assert.ok(insert > pendingCount, "a inserção deve ocorrer após a checagem");
});

test("mantém o limite de três pedidos pendentes em 24 horas", () => {
  assert.match(request, /status\s*=\s*'awaiting_payment'/);
  assert.match(request, /created_at\s*>\s*now\(\)\s*-\s*interval\s*'1 day'/);
  assert.match(request, /\)\s*>=\s*3/);
});

test("mantém autenticação, serviço ativo e permissões da RPC", () => {
  assert.match(request, /auth\.uid\(\) is null/);
  assert.match(request, /where id=p_service_id and active=true/);
  assert.match(sql, /revoke all on function public\.lacorte_whatsapp_request\(text\) from public,anon/);
  assert.match(sql, /grant execute on function public\.lacorte_whatsapp_request\(text\) to authenticated/);
});
