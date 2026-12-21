# Fase 02 — LLM local
Status: **concluída (v0.0.2)**. Código inclui `LLMProvider` no processo principal (`Ollama` + `Demo`), streaming `/api/chat` com `AbortController` e timeout, perfis `fast`/`default`/`ultra` com `think: false` por padrão e fallback automático, validação estrita de endpoint loopback, truncamento de contexto (4–8K tokens), configuração e histórico opcional em `userData`, IPC dedicado, UI de streaming/cancelamento/retry/configurações, 26 testes unitários passando e smoke test manual validado no macOS com Ollama local.

## Objetivo
Trocar respostas simuladas por conversas reais via Ollama, sem perder o modo demo.

## Requisitos
- LLMProvider substituível e testável, endpoint/modelo configuráveis (loopback por padrão); inicial `gemma4:e4b-mlx`.
- LLM no core/main, não no renderer. API Ollama /api/chat com streaming, timeout, AbortController e erros tipados.
- System prompt com personalidade e limites: não afirmar ações, acesso a arquivos ou dados ao vivo nesta fase.
- Contexto limitado (começar por 4–8K tokens) e política de truncamento; histórico de sessão e opcional persistência local com escolha de limpar.
- Configuração explícita de modelo, estado da conexão e retry. Nada de download automático do modelo sem solicitação.
- Medir TTFT, latência, memória e tokens/s; não gravar dados crus em logs.

## Tarefas
- [x] Abstração e adaptador Ollama + mock (`electron/llm/providers.cjs`, `electron/llm/config.cjs`, `electron/llm/context.cjs`).
- [x] IPC de chat específico e eventos de streaming/cancelamento (`electron/main.cjs`, `electron/preload.cjs`, `src/env.d.ts`).
- [x] Mensagens, histórico e configurações locais (`electron/llm/chat-service.cjs`, `src/App.vue`).
- [x] Tratamento de Ollama indisponível, modelo ausente, timeout e geração cancelada.
- [x] Perfis de resposta (`fast`, `default`, `ultra`) com `think: false` por padrão no Ollama e fallback automático para modelos sem suporte a `think`.
- [x] Testes com HTTP simulado (`tests/llm.test.ts`).
- [x] Avaliação real de modelos no Mac com Ollama (TTFT, latência total, tokens/s e VRAM) documentada em [02-local-llm-benchmark.md](../docs/learnings/02-local-llm-benchmark.md).
- [x] Validação manual final na UI nativa do Pingo (streaming, cancelar, retry e troca de perfil `fast`/`default`/`ultra`).

## Validação
- `npm run check` aprovado: 26 testes unitários (`mock-reply` + `window-state` + `tray-icon` + `llm` com servidor HTTP local simulado), `vue-tsc --noEmit` e `vite build`.
- Smoke test manual no macOS aprovado pelo usuário com Ollama local (`gemma4:e4b-mlx` e perfis `fast`/`default`/`ultra`).
- Benchmark real no macOS via Ollama local (`num_ctx: 4096`, `PINGO_SYSTEM_PROMPT`):
  - `gemma4:e4b-mlx` (`think: false`): VRAM 9.36 GB, cold load 13.2 s, warm TTFT 162 ms, 45.9 tok/s.
  - `gemma4:12b-mlx` (`think: false`): VRAM 7.79 GB, cold load 4.0 s, warm TTFT 622 ms, 20.9 tok/s.
  - `llama3.1:latest`: VRAM 5.26 GB, cold load 3.6 s, warm TTFT 277 ms, 18.4 tok/s.
  - `llama3.2:latest`: VRAM 2.55 GB, cold load 1.8 s, warm TTFT 94 ms, 36.5 tok/s.
  - Relatório completo em [docs/learnings/02-local-llm-benchmark.md](../docs/learnings/02-local-llm-benchmark.md).

## Aceite
- Com `ollama run gemma4:e4b-mlx` instalado, responde em PT-BR e atualiza texto incrementalmente.
- Cancelar geração não deixa spinner eterno; interrupção/conexão ausente mostra mensagem útil.
- Não ocorrer tráfego externo na configuração padrão.
- Configuração permite mudar o modelo sem reescrever UI.
- Avaliação real no Mac M3 16 GB com tempo de resposta e memória registrada, sem inventar benchmark.

Fora: RAG, tools, automações, voz.
