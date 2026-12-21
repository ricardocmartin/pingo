# Fase 09 — Tarefas e autonomia
Status: planejada; depende das fases anteriores; evolui lembrete da fase 04.

## Objetivo
Agendamentos e monitoramentos executáveis em background, recuperáveis e auditáveis.

## Requisitos
- SQLite privado com tasks, schedules, runs, events e estado.
- Tarefas pontuais, recorrentes, e monitoramentos por condição; data/hora/fuso IANA explícitos, política de execução perdida documentada.
- LLM converte pedido em proposta de tarefa estruturada; validação e commit atômico antes de confirmar.
- Scheduler independente da LLM, idempotência/dedupe, retry com backoff limitado, concorrência e timeout.
- Notificação nativa com modo silencioso, pause/cancel e histórico.
- Explicitar o que ocorre durante suspensão, reinicialização e app fechado. Avaliar launch-at-login opt-in; não prometer execução se não existe daemon.
- Toda execução passa pela política de permissões vigente. Permitidos inicialmente monitoramentos read-only.

## Tarefas
- [ ] Modelo de dados e migrações, CRUD e parser de agendamento.
- [ ] Scheduler determinístico com relógio fake para testes; tratamento sleep/restart e recorrência.
- [ ] Worker MCP/LLM, limite de recursos e logs redigidos.
- [ ] UI de tarefas/runs, confirmação, pause/cancel e notificações.
- [ ] Testes de fuso, idempotência, reinício, retry e revogação de permissão.

## Aceite
- Criar lembrete com confirmação verdadeira, listar, cancelar e persistir após reiniciar.
- Recorrência respeita fuso; uma execução não se duplica.
- Monitoramento notifica apenas quando condição combinada for satisfeita; evita spam duplicado.
- Ação revogada após criação não executa; erro aparece no histórico.
- Explicar limitações de funcionamento em background/offline sem afirmar execução inexistente.
