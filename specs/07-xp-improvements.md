# Fase 07 — Melhorias de experiência
Status: **concluída (v0.0.7)**. Código inclui janela redimensionável no modo expandido com persistência de bounds, botão de **Chat Mode** (layout amplo estilo ChatGPT com barra lateral de conversas e input multilinha), múltiplas conversas isoladas por perfil (`personal`/`work`), expansão confortável para Configurações (`>= 640×560`), sons sutis de feedback sintetizados via Web Audio API respeitando o modo silencioso, renderização segura de Markdown (anti-XSS) nas respostas do assistente, 48 testes unitários passando e smoke test manual aprovado no macOS.

## Objetivo
Refinar a ergonomia, o espaço visual, a organização de conversas e o feedback sensorial do Pingo no uso diário, sem perder sua identidade de companheiro desktop local-first.

## Requisitos
- **REQ-01 (Resize da janela)**: permitir redimensionar a janela expandida (com limites mínimo/máximo seguros) e persistir o tamanho escolhido em `window-state.json`, mantendo o modo compacto (`112×116`) fixo e ancorado corretamente.
- **REQ-02 (Chat Mode)**: botão no cabeçalho para alternar entre o **Modo Companheiro** (flutuante, compacto/expandido, always-on-top) e o **Modo Chat** (layout amplo estilo ChatGPT com barra lateral de conversas, área larga de leitura e janela redimensionável sem travar por cima de outros apps).
- **REQ-03 (Múltiplas conversas)**: criar, alternar, renomear e excluir conversas locais, respeitando o isolamento entre perfis (`personal` / `work`) e a preferência de persistência em `userData`.
- **REQ-04 (Configurações confortáveis)**: oferecer área ampla e legível para as configurações (IA Local, Contexto & Memória, Ferramentas/MCP), expandindo confortavelmente o espaço quando abertas a partir do modo flutuante e aproveitando a janela ampla no Modo Chat, com retorno suave ao tamanho anterior.
- **REQ-05 (Sons de feedback)**: feedback sonoro discreto e sintetizado localmente via Web Audio API (sem dependências nem arquivos externos) para envio, conclusão de resposta, confirmação/lembrete e erro — respeitando integralmente o **modo silencioso (`muted`)**, com controle de ativar/desativar e volume nas configurações.
- **REQ-06 (Markdown seguro nas respostas)**: renderizar Markdown nas mensagens do assistente (títulos, listas, negrito, itálico, código inline, blocos de código, citações e links `http/https`), escapando todo HTML bruto para prevenir XSS.

## Tarefas
- [x] Atualizar `window-state.cjs` e `main.cjs` para suportar resize no modo expandido, modo Chat (`chatMode`) com bounds próprios, expansão confortável para Configurações e persistência segura em `userData`.
- [x] Evoluir `chat-service.cjs` para gerenciar múltiplas conversas isoladas por perfil (`personal` / `work`), com criação, troca, renomeação, exclusão e migração transparente do histórico anterior.
- [x] Criar módulo puro de síntese de sons de feedback (`src/core/sound-effects.ts`) via Web Audio API com respeito ao modo silencioso e controle de volume.
- [x] Evoluir `src/App.vue` e `src/style.css` com botão de **Chat Mode**, barra lateral de conversas, layout amplo de configurações e controles de som.
- [x] Adicionar testes unitários (`tests/window-state.test.ts`, `tests/llm.test.ts`, `tests/markdown.test.ts`) cobrindo resize/chatMode, múltiplas conversas isoladas por perfil, preferências de som e Markdown anti-XSS.
- [x] Smoke test manual no macOS (resize, Chat Mode, múltiplas conversas, configurações amplas, Markdown e sons com/sem modo silencioso).

## Validação
- `npm run check` aprovado: 48 testes unitários (`mock-reply` + `window-state` + `tray-icon` + `llm` + `markdown` + `context` + `mcp` + `mcp-external` + `mcp-ecosystem`), `vue-tsc --noEmit` e `vite build`.
- Smoke test manual no macOS aprovado pelo usuário.

## Aceite
- É possível redimensionar a janela no modo expandido e o tamanho é restaurado ao reabrir (mantendo dentro da área útil do monitor).
- O botão de **Chat Mode** alterna suavemente entre o companheiro flutuante e a visão ampla estilo ChatGPT com barra lateral de conversas.
- Criar, alternar, renomear e apagar conversas funciona sem misturar mensagens entre conversas nem entre perfis (`Pessoal` vs `Profissional`).
- Abrir Configurações apresenta espaço amplo e legível para todas as abas sem aperto visual.
- Sons de feedback tocam discretamente nos eventos principais, respeitam volume/toggle e ficam totalmente mudos quando o modo silencioso está ativo.
- `npm run check` passa sem erros e smoke test manual no macOS é validado.
