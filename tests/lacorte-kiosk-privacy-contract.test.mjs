import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync('supabase/functions/lacorte-kiosk/index.ts', 'utf8');

test('kiosk accepts only the published site and the explicitly approved preview origin', () => {
  assert.match(source, /const allowedOrigins = new Set\(\[/);
  assert.match(source, /https:\/\/socortes5555-sudo\.github\.io/);
  assert.match(source, /origin !== null && allowedOrigins\.has\(origin\)/);
  assert.match(source, /if \(!isAllowedOrigin\) return reply\(403/);
});

test('customer lookup is rate-limited by IP and by normalized identifier before querying records', () => {
  const identify = source.indexOf('if (payload.action === "identify") {');
  const lookup = source.indexOf('lacorte_find_customer_for_kiosk', identify);
  const identifierLimit = source.indexOf('identify_identifier', identify);
  assert.notEqual(identify, -1);
  assert.notEqual(identifierLimit, -1);
  assert.notEqual(lookup, -1);
  assert.ok(identifierLimit < lookup, 'identifier rate limit must run before customer lookup');
  assert.match(source, /identify: \{ limit: 90, window: 600 \}/);
});

test('public customer responses never include CPF or birth date', () => {
  const register = source.slice(source.indexOf('if (payload.action === "register")'), source.indexOf('if (payload.action === "identify")', source.indexOf('if (payload.action === "register")') + 1));
  const identify = source.slice(source.indexOf('if (payload.action === "identify") {', source.indexOf('if (payload.action === "register")') + 1), source.indexOf('if (payload.action === "plan")'));
  for (const response of [register, identify]) {
    assert.match(response, /customer: \{/);
    assert.doesNotMatch(response, /customer:\s*\{[^}]*\bcpf\b/s);
    assert.doesNotMatch(response, /customer:\s*\{[^}]*birth_date/s);
  }
});

test('plan and queue actions require a short-lived signed lookup token', () => {
  assert.match(source, /async function verifyLookup\(/);
  assert.match(source, /expires > Date\.now\(\) \+ 11 \* 60 \* 1000/);
  assert.match(source, /payload\.action === "plan"[\s\S]*?verifyLookup\(String\(payload\.lookup_token/);
  assert.match(source, /payload\.action === "queue"[\s\S]*?verifyLookup\(token/);
});

test('queue group requests require a UUID request id before the database RPC', () => {
  const group = source.indexOf('lacorte_create_queue_group_kiosk');
  const validation = source.lastIndexOf('payload.request_id', group);
  assert.notEqual(group, -1);
  assert.notEqual(validation, -1);
  assert.match(source.slice(validation, group), /Solicitação inválida/);
});


test('customer identification does not query birth date or CPF when neither is needed', () => {
  const identifyStart = source.indexOf('if (payload.action === \"identify\") {', source.indexOf('if (payload.action === \"register\")') + 1);
  const identifyEnd = source.indexOf('if (payload.action === \"plan\")', identifyStart);
  const identify = source.slice(identifyStart, identifyEnd);
  assert.match(identify, /\\.select\\(\"id,first_name,last_name,phone\"\\)/);
  assert.doesNotMatch(identify, /\\.select\\([^)]*birth_date|\\.select\\([^)]*cpf/i);
});
