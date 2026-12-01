function nonNegativeInteger(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function ticketLabel(value) {
  const number = nonNegativeInteger(value);
  return number === null ? "Sua senha" : "Senha #" + number;
}

function estimateLabel(value) {
  const minutes = nonNegativeInteger(value);
  if (minutes === null) return "Previsão de espera indisponível";
  if (minutes === 0) return "Sem espera estimada";
  return "Espera aproximada: " + minutes + " min";
}

export function formatWaitPreview(queue, error = null) {
  if (error || !queue) return "Previsão temporariamente indisponível.";

  const activeBarbers = nonNegativeInteger(queue.active_barbers);
  if (activeBarbers === null) {
    return "Não foi possível confirmar quantos barbeiros estão ativos no momento.";
  }
  if (activeBarbers === 0) return "Nenhum barbeiro ativo no momento.";

  const peopleAhead = nonNegativeInteger(queue.people_ahead);
  const peopleLabel = peopleAhead === null
    ? "Posição na fila indisponível"
    : peopleAhead + " atendimento" + (peopleAhead === 1 ? "" : "s") + " à frente";
  const barberLabel = activeBarbers + " barbeiro" + (activeBarbers === 1 ? "" : "s") + " ativo" + (activeBarbers === 1 ? "" : "s");

  return estimateLabel(queue.estimated_minutes) + " • " + peopleLabel + " • " + barberLabel + ". A previsão pode mudar conforme o movimento da barbearia.";
}

export function formatQueueStatus(queue) {
  if (!queue) return "Não foi possível atualizar sua posição na fila.";

  const ticket = ticketLabel(queue.ticket_number);
  if (queue.queue_status === "in_progress") {
    return ticket + " • Seu atendimento está em andamento.";
  }

  if (queue.queue_status !== "waiting") {
    return ticket + " • Situação da fila indisponível.";
  }

  const peopleAhead = nonNegativeInteger(queue.people_ahead);
  const positionLabel = peopleAhead === null
    ? "Posição na fila indisponível"
    : peopleAhead === 0
      ? "Você é o próximo!"
      : peopleAhead + " senha" + (peopleAhead === 1 ? "" : "s") + " à sua frente";

  return ticket + " • " + positionLabel + " • " + estimateLabel(queue.estimated_minutes) + ". Este tempo pode mudar.";
}
