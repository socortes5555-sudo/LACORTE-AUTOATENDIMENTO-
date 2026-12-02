import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261202175414_lacorte_cpf_registration.sql');
const kiosk = read('supabase/functions/lacorte-kiosk/index.ts');
const app = read('app.js');
const online = read('online/index.html');
const admin = read('admin.js');
const barber = read('barber.js');

function functionBlock(signature) {
  const start = migration.indexOf(signature);
  assert.notEqual(start, -1, 'function not found: ' + signature);
  const next = migration.indexOf('\ncreate function ', start + signature.length);
  return migration.slice(start, next === -1 ? migration.length : next);
}

test('CPF stays in dedicated tables instead of public customer, queue or order columns', () => {
  assert.match(migration, /create table public\.lacorte_customer_cpfs/);
  assert.match(migration, /create table public\.lacorte_completed_service_cpfs/);
  assert.doesNotMatch(migration, /alter table public\.(customers|lacorte_queue|lacorte_whatsapp_orders)\s+add\b/i);
  assert.ok(migration.includes("cpf text not null check (cpf ~ '^[0-9]{11}$')"));
});

test('CPF tables are RLS-protected and readable only through the administrator policy', () => {
  assert.ok(migration.includes('alter table public.lacorte_customer_cpfs enable row level security'));
  assert.ok(migration.includes('alter table public.lacorte_completed_service_cpfs enable row level security'));
  assert.ok(migration.includes('revoke all on public.lacorte_customer_cpfs, public.lacorte_completed_service_cpfs from public, anon, authenticated'));
  assert.ok(migration.includes('create policy cpf_admin_read on public.lacorte_customer_cpfs for select to authenticated'));
  assert.ok(migration.includes('create policy service_cpf_admin_read on public.lacorte_completed_service_cpfs for select to authenticated'));

  const gate = functionBlock('create function private.lacorte_cpf_is_admin()');
  assert.match(gate, /security definer/i);
  assert.match(gate, /auth\.uid\(\) is not null/i);
  assert.ok(gate.includes("role='admin'"));
});

test('each CPF lookup RPC checks the administrator role independently', () => {
  for (const name of ['lacorte_admin_order_cpfs', 'lacorte_admin_booking_cpfs']) {
    const body = functionBlock('create function private.' + name + '(');
    assert.ok(body.includes("if not private.lacorte_cpf_is_admin() then raise exception 'Acesso restrito ao administrador.'"));
    assert.ok(migration.includes('revoke all on function public.' + name + '(uuid[]) from public, anon;'));
    assert.ok(migration.includes('grant execute on function public.' + name + '(uuid[]) to authenticated;'));
    assert.ok(!migration.includes('grant execute on function public.' + name + '(uuid[]) to anon;'));
  }
});

test('the public kiosk response and customer browser storage never contain CPF', () => {
  const start = kiosk.indexOf('if (payload.action === "register")');
  const end = kiosk.indexOf('if (payload.action === "identify")', start + 1);
  assert.ok(start >= 0 && end > start, 'registration handler must exist');
  const registration = kiosk.slice(start, end);
  assert.match(registration, /lacorte_kiosk_register_cpf/);
  const customerResponse = registration.match(/customer:\s*\{([^}]+)\}/);
  assert.ok(customerResponse, 'registration response must include a customer object');
  assert.doesNotMatch(customerResponse[1], /\bcpf\b/i);

  const remember = app.slice(app.indexOf('function rememberKioskSelection(){'), app.indexOf('function takeKioskSelectionForReload(){'));
  assert.ok(remember.length > 0);
  assert.doesNotMatch(remember, /\bcpf\b/i);
  assert.doesNotMatch(kiosk, /customer:\s*\{[^}]*\bcpf\s*:/s);
});

test('CPF access stays in administrator-only screens and guarded staff booking views', () => {
  for (const source of [barber, online, kiosk]) {
    assert.doesNotMatch(source, /lacorte_customer_cpfs|lacorte_completed_service_cpfs|lacorte_admin_order_cpfs|lacorte_admin_booking_cpfs/);
  }
  assert.doesNotMatch(app, /lacorte_customer_cpfs|lacorte_completed_service_cpfs|lacorte_admin_order_cpfs/);
  const bookingView = app.slice(app.indexOf('async function renderStaffBookings(){'), app.indexOf('async function appendUpcomingBookingNotice('));
  assert.ok(bookingView.length > 0);
  assert.match(bookingView, /if\(isAdmin&&rows\.length\).*lacorte_admin_booking_cpfs/s);
  assert.match(bookingView, /if\(isAdmin\)\{const cpf=document\.createElement\('p'\);cpf\.textContent='CPF: '/);

  assert.match(admin, /lacorte_customer_cpfs/);
  assert.match(admin, /lacorte_completed_service_cpfs/);
  assert.match(admin, /lacorte_admin_order_cpfs/);
  assert.match(admin, /safe\(cpfByQueue\[row\.id\]\|\|"Não informado"\)/);
  assert.match(admin, /safe\(cpfByCustomer\[customer\.id\]\|\|"Não informado"\)/);
  assert.match(admin, /cpf\.textContent="CPF: "\+\(cpfByOrder\[order\.order_id\]\|\|"Não informado"\)/);
});
