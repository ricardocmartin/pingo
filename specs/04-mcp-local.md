# Fase 04 — MCP local
Status: **concluída (v0.0.4)**. Código inclui cliente MCP STDIO via SDK oficial (`@modelcontextprotocol/sdk`), 3 servidores locais (`system`, `filesystem` somente leitura e `tasks` persistente em SQLite), `PermissionManager` com liga/desliga por ferramenta, confirmação explícita para criação/cancelamento de lembretes, auditoria sem dados sensíveis, loop limitado de tool calling no Ollama, `ReminderRunner` com notificação nativa respeitando modo silencioso (removendo lembretes da lista após o disparo), 37 testes unitários passando e smoke test manual aprovado no macOS.

## Objetivo
Habilitar consultas locais seguras. Implementar primeiro MCPs simples e somente leitura.

## Habilidades mínimas
- filesystem: pesquisar nomes/conteúdos e ler arquivos de pastas autorizadas.
- system: CPU, memória, disco, uptime, processos (somente métricas/leitura).
- tasks: criar/listar/cancelar lembretes simples mediante validação e confirmação.
- Clipboard e abrir aplicativo são opcionais nesta fase, mediante permissão explícita e sem execução arbitrária.

## Tarefas
- [x] Cliente MCP STDIO via SDK oficial e catálogo pequeno de tools (`electron/mcp/mcp-manager.cjs`).
- [x] Loop limitado de chamadas com schema, seleção de ferramenta e limites de tempo/tamanho (`electron/llm/providers.cjs`, `electron/llm/chat-service.cjs`).
- [x] PermissionManager, confirmação e auditoria sem dados sensíveis (`electron/mcp/permission-manager.cjs`, `src/App.vue`).
- [x] Servidores locais de exemplo e testes determinísticos (`electron/mcp/servers/*.cjs`, `tests/mcp.test.ts`).
- [x] Lembrete básico persistente; notificação nativa sob permissão com fuso explícito e comunicação da limitação quando app fechado (`electron/mcp/reminders-store.cjs`, `electron/mcp/reminder-runner.cjs`, `electron/main.cjs`).
- [x] Smoke test manual no macOS (métricas do sistema, busca em pasta autorizada, criação/cancelamento de lembrete com confirmação e notificação nativa).

## Validação
- `npm run check` aprovado: 37 testes unitários (`mock-reply` + `window-state` + `tray-icon` + `llm` + `context` + `mcp` com servidores STDIO reais), `vue-tsc --noEmit` e `vite build`.
- Smoke test manual no macOS aprovado pelo usuário; lembretes disparados são removidos automaticamente da lista e do banco local.

## Aceite
- Pergunta de disco/memória recebe dados reais da ferramenta com unidade e timestamp.
- Busca retorna caminhos válidos somente em diretórios permitidos (bloquear traversal/symlinks).
- Desativar ferramenta impede chamada; tool call inválida não executa.
- Lembrete confirmado mostra data/hora/fuso e aparece na lista; cancelar impede disparo.
- Se o modelo errar uma tool call, core retorna erro seguro; não declara sucesso falso.

Fora: shell genérico, alterações arbitrárias, servidor externo, execução em daemon.
