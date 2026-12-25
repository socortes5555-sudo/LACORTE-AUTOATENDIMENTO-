import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('index.html', 'utf8');

test('o totem mantém os canais oficiais de contato da LaCorte', () => {
  assert.match(html, /href="https:\/\/instagram\.com\/la_corte_oficial"/);
  assert.match(html, /id="instagram-qr"/);
  assert.match(html, /@la_corte_oficial/);
  assert.match(html, /href="https:\/\/wa\.me\/5548999426466"/);
  assert.match(html, /id="whatsapp-qr"/);
  assert.match(html, /\(48\) 99942-6466/);
});

test('a tela inicial informa que o Wi-Fi está disponível sem publicar QR ou credenciais', () => {
  const wifiCard = html.match(/<div class="connection-card"[^>]*>[\s\S]*?<\/div>\s*<\/div>/i)?.[0] || '';
  assert.match(wifiCard, /WI-FI/);
  assert.match(wifiCard, /Peça o acesso à equipe da La Corte/);
  assert.doesNotMatch(html, /(?:lacorte_5g|wifi[_-]?(?:password|senha|qr)|makeQr\(["']wifi)/i);
  assert.doesNotMatch(wifiCard, /<img|<canvas|QRCode/i);
});

test('a página do totem usa viewport responsivo', () => {
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
});
