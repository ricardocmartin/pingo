# Fase 05 — MCP externo
Status: **concluída (v0.0.5)**. Código inclui opt-in explícito de rede (`networkEnabled: false` por padrão), servidor MCP STDIO externo (`Open-Meteo` para clima com previsão por período e `Yahoo Finance`/`AwesomeAPI` para índices, ações e câmbio com fonte, horário/fuso e indicador de atraso), fallback seguro para trust store do Keychain do macOS quando há CA intermediária, rate limit (10 req/min), timeout (8 s), cidade padrão configurável, indicador de consulta externa e proveniência na UI, 40 testes unitários passando e smoke test opt-in com API real aprovado no macOS.

## Objetivo
Obter informações atuais de fontes externas autorizadas.

## Requisitos
- Weather (localização informada/configurada), Finance (índice/cotação).
- Search, News, Calendar são extensões opcionais, inicialmente leitura.
- Fontes/APIs documentadas com limites de uso, timeout, rate limit e chave no cofre de credenciais quando necessário.
- Separar perguntas factuais de consultas que precisam de dados atuais.
- Informar fonte, timestamp, fuso e unidade; diferenciar cotação atrasada de tempo real.
- Opt-in de rede/servidor, menor dado necessário, sem enviar RAG/perfis por padrão.

## Tarefas
- [x] Escolher providers verificáveis com configuração local (`Open-Meteo`, `Yahoo Finance`, `AwesomeAPI`, sem segredo no Git).
- [x] Adaptadores MCP com schema, erros de rede, rate limit, timeout e provenance (`electron/mcp/servers/external-server.cjs`, `electron/mcp/mcp-manager.cjs`, `electron/mcp/permission-manager.cjs`).
- [x] Seleção de ferramenta, opt-in de rede, indicador de consulta externa e proveniência na UI (`electron/llm/chat-service.cjs`, `src/App.vue`).
- [x] Testes determinísticos usando fixtures HTTP locais (`tests/mcp-external.test.ts`).
- [x] Smoke test opt-in com API real no macOS (clima + Ibovespa/dólar + rede desligada).

## Validação
- `npm run check` aprovado: 40 testes unitários (`mock-reply` + `window-state` + `tray-icon` + `llm` + `context` + `mcp` + `mcp-external`), `vue-tsc --noEmit` e `vite build`.
- Smoke test opt-in no macOS aprovado pelo usuário com Open-Meteo, Yahoo Finance (`^BVSP`) e AwesomeAPI (`USD-BRL`).

## Aceite
- 'Vai chover hoje?' consulta fonte meteorológica para cidade explícita e informa período.
- 'Qual a cotação do Ibovespa?' informa valor, fonte, timestamp/fuso e atraso se houver.
- Erro ou falta de chave não gera valores inventados.
- Rede desabilitada impede execução e não vaza contexto pessoal.
