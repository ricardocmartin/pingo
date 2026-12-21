# Fase 06 — Ecossistema MCP
Status: **concluída (v0.0.6)**. Código inclui registro persistente de servidores MCP de terceiros (STDIO e Streamable HTTP) desativados por padrão, cofre de segredos cifrado via `safeStorage`/Keychain (`electron/mcp/secret-store.cjs`), importação/exportação JSON compatível com `mcpServers` sem exportar segredos, descoberta dinâmica `tools/list`, allowlist por ferramenta, seleção de tools por relevância, tratamento de 401/403 e servidores incompatíveis, UI de catálogo/logs na aba Ferramentas, 44 testes unitários passando e smoke test manual no macOS validado com servidor MCP STDIO real de terceiros.

## Objetivo
Cadastrar e gerenciar servidores MCP de terceiros de forma extensível, sem codificar integrações uma a uma.

## Requisitos
- Configuração persistente por servidor: nome, transport, command/args/env refs ou URL, estado e permissões.
- Importar/exportar JSON compatível com formatos comuns de MCP quando possível; documentar incompatibilidades. Nunca exportar segredos por padrão.
- STDIO e Streamable HTTP; negociação de capacidades, descoberta de tools/list e execução tools/call; autenticação remota quando necessária.
- Habilitação explícita, visualização do comando/URL, health/status, logs e desativação imediata.
- Validação de schemas, escolha de tools por relevância (não enviar dezenas de descrições ao E4B), timeout e limite de chamadas.
- Segredos com armazenamento seguro, isolamento proporcional ao risco de servidor executável.

## Tarefas
- [x] Registro e ciclo de vida de servidores (iniciar, conectar, desconectar, reiniciar) (`electron/mcp/registry.cjs`, `electron/mcp/mcp-manager.cjs`).
- [x] Importação/validação, cofre de segredos e gerenciamento de permissões (`electron/mcp/secret-store.cjs`, `electron/mcp/registry.cjs`).
- [x] UI para catálogo, teste de conexão, ferramentas e logs (`src/App.vue`, `electron/main.cjs`, `electron/preload.cjs`).
- [x] Tratamento de servidores incompatíveis e falhas de autenticação (`electron/mcp/mcp-manager.cjs`).
- [x] Testes com MCPs fixtures locais e remoto de teste (`tests/mcp-ecosystem.test.ts`).
- [x] Smoke test manual no macOS cadastrando/importando um servidor MCP real de terceiros pela UI.

## Validação
- `npm run check` aprovado: 44 testes unitários (`mock-reply` + `window-state` + `tray-icon` + `llm` + `context` + `mcp` + `mcp-external` + `mcp-ecosystem`), `vue-tsc --noEmit` e `vite build`.
- Incompatibilidade documentada: transporte legado `sse` é rejeitado na importação com aviso explícito; apenas `stdio` e Streamable `http` são suportados.
- Smoke test manual no macOS aprovado pelo usuário com importação JSON, descoberta de tools, autorização seletiva e execução real de ferramenta de terceiros via STDIO.

## Aceite
- Cadastrar um novo MCP de teste sem alterar código.
- Descobrir tools e executar somente as autorizadas; desativar bloqueia futuras chamadas.
- Comando local não inicia antes de confirmação/ativação; segredos não são exibidos/exportados.
- Erros de conexão não derrubam o app; ausência de recurso é indicada sem falsa compatibilidade.
