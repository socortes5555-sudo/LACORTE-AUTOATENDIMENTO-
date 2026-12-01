import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatWaitPreview, formatQueueStatus } from "../integrations/queue-wait-estimate.mjs";

test("preview trata falha de consulta sem expor erro técnico", () => {
  assert.equal(formatWaitPreview(null, new Error("RPC indisponível")), "Previsão temporariamente indisponível.");
  assert.equal(formatWaitPreview(null), "Previsão temporariamente indisponível.");
});

test("preview informa quando não há barbeiros ativos", () => {
  assert.equal(formatWaitPreview({ active_barbers: 0, people_ahead: 3, estimated_minutes: 90 }), "Nenhum barbeiro ativo no momento.");
});

test("preview mostra contagens singulares e a estimativa retornada pelo servidor", () => {
  const text = formatWaitPreview({ active_barbers: 1, people_ahead: 1, estimated_minutes: 30 });
  assert.match(text, /Espera aproximada: 30 min/);
  assert.match(text, /1 atendimento à frente/);
  assert.match(text, /1 barbeiro ativo/);
  assert.doesNotMatch(text, /média de 30 min por atendimento/i);
});

test("preview pluraliza profissionais e atendimentos", () => {
  const text = formatWaitPreview({ active_barbers: 3, people_ahead: 4, estimated_minutes: 45 });
  assert.match(text, /4 atendimentos à frente/);
  assert.match(text, /3 barbeiros ativos/);
});

test("preview não transforma minutos ausentes em zero", () => {
  const text = formatWaitPreview({ active_barbers: 2, people_ahead: null, estimated_minutes: null });
  assert.match(text, /Previsão de espera indisponível/);
  assert.match(text, /Posição na fila indisponível/);
  assert.doesNotMatch(text, /null min|0 min/);
});

test("fila informa atendimento em andamento sem previsão artificial", () => {
  assert.equal(
    formatQueueStatus({ ticket_number: 12, queue_status: "in_progress", people_ahead: 0, estimated_minutes: 0 }),
    "Senha #12 • Seu atendimento está em andamento."
  );
});

test("fila destaca o próximo cliente e a estimativa retornada", () => {
  const text = formatQueueStatus({ ticket_number: 7, queue_status: "waiting", people_ahead: 0, estimated_minutes: 5 });
  assert.match(text, /Senha #7/);
  assert.match(text, /Você é o próximo!/);
  assert.match(text, /Espera aproximada: 5 min/);
});

test("fila pluraliza senhas à frente e lida com estimativa ausente", () => {
  const text = formatQueueStatus({ ticket_number: 8, queue_status: "waiting", people_ahead: 2, estimated_minutes: null });
  assert.match(text, /2 senhas à sua frente/);
  assert.match(text, /Previsão de espera indisponível/);
  assert.doesNotMatch(text, /null min/);
});

test("página online usa os formatadores compartilhados", () => {
  const page = readFileSync("online/index.html", "utf8");
  assert.match(page, /formatWaitPreview/);
  assert.match(page, /formatQueueStatus/);
  assert.doesNotMatch(page, /Média de 30 min por atendimento/i);
  assert.doesNotMatch(page, /média de 30 min por atendimento/i);
});
