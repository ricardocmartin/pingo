# Aprendizado 02 — Benchmark local de LLMs no macOS (Ollama)

Data: 2026-12-21  
Fase relacionada: [Fase 02 — LLM local](../../specs/02-local-llm.md)

## Contexto e motivação
Durante o primeiro teste manual do Pingo com `gemma4:e4b-mlx` via Ollama local, a percepção de latência foi alta mesmo em perguntas curtas. Realizamos um mini-benchmark controlado no Mac Apple Silicon para entender a causa da lentidão e comparar alternativas já instaladas localmente.

## Metodologia
- Endpoint local: `http://127.0.0.1:11434` (`/api/chat` com streaming NDJSON).
- Prompt de sistema: `PINGO_SYSTEM_PROMPT` real da Fase 02 (PT-BR e limites explícitos).
- Contexto: `num_ctx: 4096`.
- Conversa de 3 turnos por modelo:
  1. Saudação curta em PT-BR (mede *cold load* + TTFT frio).
  2. Pedido de agendamento de lembrete (testa aderência aos limites da Fase 02, sem alucinar ação).
  3. Pedido de 3 dicas rápidas para foco trabalhando em casa (mede geração mais longa com histórico acumulado).
- Entre cada modelo, o anterior foi descarregado com `keep_alive: 0` para evitar competição por memória unificada.
- Nota: o modelo 8B da família Gemma 4 instalado no Ollama é `gemma4:e4b-mlx` (8.1B parâmetros totais, incluindo visão/áudio).

## Resultados medidos

| Modelo | VRAM (GPU) | Cold Load | TTFT frio | TTFT médio (warm) | Velocidade média (warm) | Turno 2 (total) | Turno 3 (total) | Qualidade PT-BR e limites |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| **`gemma4:e4b-mlx` (`think: false`)** | 9.36 GB | 13.2 s | 15.1 s | **162 ms** | **45.9 tok/s** | **0.76 s** | **2.21 s** (115 tok) | Excelente, natural e respeitou limites |
| `gemma4:e4b-mlx` (`think: true`, padrão) | 9.36 GB | 7.1 s | 11.8 s (4.7 s pós-load) | — | 61.2 tok/s | — | — | Gerou 1.046 chars de raciocínio oculto (297 tok para 1 frase) |
| **`gemma4:12b-mlx` (`think: false`)** | 7.79 GB | 4.0 s | 5.6 s | 622 ms | 20.9 tok/s | 1.58 s | 5.50 s (102 tok) | Excelente, respostas muito limpas |
| `llama3.1:latest` | 5.26 GB | 3.6 s | 4.9 s | 277 ms | 18.4 tok/s | 2.47 s | 3.56 s (59 tok) | Bom, pequenos deslizes de PT-BR (*"pausas curtos"*) |
| `llama3.2:latest` | **2.55 GB** | **1.8 s** | **2.3 s** | **94 ms** | 36.5 tok/s | 2.07 s | 3.85 s (132 tok) | Fraco nos limites (vazou restrições do system prompt na saudação) |

## Principais aprendizados
1. **`thinking: true` por padrão no Gemma 4 era o maior gargalo de percepção:** o `ollama show gemma4:e4b-mlx` confirmou `thinking.default = true`. Sem enviar `think: false`, o modelo gerava centenas de tokens em `message.thinking` antes de emitir o primeiro caractere visível em `message.content`, travando a UI em *"Pensando…"* por vários segundos mesmo em saudações simples.
2. **Desempenho real do `gemma4:e4b-mlx` com `think: false`:** após o carregamento inicial, o modelo entregou **162 ms de TTFT** e **45.9 tok/s** (pico de 53.7 tok/s no Turno 3), mais de 2× mais rápido que o `gemma4:12b-mlx` e com PT-BR muito superior ao `llama3.2`.
3. **Memória e *cold load*:** `gemma4:e4b-mlx` ocupa **9.36 GB** de VRAM (com *cold load* de ~13 s), enquanto `gemma4:12b-mlx` ocupa **7.79 GB** (com *cold load* de ~4 s). Em Macs de 16 GB com muitas abas/IDE abertas, o `12b-mlx` pode aliviar memória apesar de gerar a ~21 tok/s.
4. **Compatibilidade do parâmetro `think`:** modelos que não possuem capacidade de *thinking* (como `llama3.1` e `llama3.2`) podem rejeitar `think` com HTTP 400. O provedor do Pingo deve enviar `think` conforme o perfil e repetir automaticamente sem `think` se o Ollama responder que o modelo não suporta o campo.

## Decisão de produto: perfis `fast`, `default` e `ultra`
Para dar ao usuário controle claro do tradeoff entre velocidade e profundidade sem precisar mexer em parâmetros técnicos:

| Perfil | `think` | Temperatura | Limite de saída | Uso indicado |
|---|---|---|---|---|
| **Fast** (`fast`) | `false` | `0.5` | `num_predict: 256`, `num_ctx <= 4096` | Respostas curtas e imediatas no dia a dia |
| **Default** (`default`) | `false` | `0.7` | Sem corte artificial (`num_ctx` configurado) | Equilíbrio padrão entre fluidez e qualidade |
| **Ultra** (`ultra`) | `true` (quando suportado) | `0.8` | Sem corte artificial (`num_ctx` configurado) | Perguntas complexas que se beneficiam de raciocínio interno |

Na evolução futura (Fase 03+), esses perfis também podem ser estendidos para sugerir modelos distintos por perfil (ex.: modelo leve em `fast` e maior em `ultra`), mantendo a escolha explícita do usuário.
