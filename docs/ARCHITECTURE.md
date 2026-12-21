# Arquitetura

## Atual
Electron main controla a janela; preload fornece IPC estreito de expansão/recolhimento; Vue renderiza personagem e conversa simulada. `src/core/mock-reply.ts` é função pura e testada. O renderer funciona no navegador sem API nativa. Nenhuma IA ou ferramenta está implementada.

## Alvo incremental
```mermaid
flowchart TD
  UI[Vue renderer] <-->|IPC restrito| MAIN[Electron main / Agent Core]
  MAIN --> LLM[LLM Provider]
  MAIN --> CTX[Context & retrieval]
  MAIN --> MCP[MCP Manager]
  MAIN --> TASK[Task Scheduler]
  MAIN --> AUTH[Permission Manager]
  LLM --> OLLAMA[Ollama local]
  CTX --> MARKDOWN[Pasta Markdown autorizada]
  CTX --> DB[(SQLite local)]
  TASK --> DB
  MCP --> LOCAL[MCPs locais via stdio]
  MCP --> REMOTE[MCPs remotos via HTTP]
```

Não é necessário criar esses módulos vazios de uma vez. Adicione-os no processo principal ou serviço local quando a fase exigir, com módulos de domínio independentes do Electron e interfaces pequenas.

## Decisões iniciais
- Electron, Vue 3, TypeScript, Vite, Tailwind. Electron facilita o ecossistema JS de MCP. Avaliar consumo no Mac antes de migrar.
- Desenvolvimento local sem Docker para Electron/Ollama MLX.
- Node 24 recomendado; npm e lockfile versionado.
- Modelo inicial: `gemma4:e4b-mlx`, configurável em base URL de loopback `http://127.0.0.1:11434`. Contexto inicial de 4096–8192 tokens para medir memória/latência.
- Embeddings: `embeddinggemma` (mesmo modelo em indexação e consulta); SQLite + sqlite-vec ou busca vetorial simples para corpus pequeno. A decisão final depende de medição.
- Histórico e tasks: persistência em diretório privado de usuário via `app.getPath('userData')` quando introduzida, não no repositório.
- Isolamento entre perfis pessoais/profissionais. MCP remoto não recebe arquivos pessoais por padrão.

## Contratos propostos (não implementados)
```ts
type ChatMessage = { id: string; role: 'system' | 'user' | 'assistant'; text: string }
type ChatEvent =
  | { type: 'delta'; content: string }
  | { type: 'done' }
  | { type: 'error'; code: string; message: string }
interface LLMProvider {
  stream(messages: ChatMessage[], signal: AbortSignal): AsyncIterable<ChatEvent>
}
type ToolResult = { ok: true; data: unknown } | { ok: false; error: string }
```

O contrato de ferramentas deve incorporar resultados estruturados, checagem de schema, identidade da ferramenta, política, timeout e auditoria. Não exponha um canal IPC genérico de execução. Nas fases 04–06, o core seleciona ferramentas relevantes, limita iterações e valida tool calls antes da execução.

## Limites de execução
- Renderer local não confiável para qualquer ação privilegiada.
- Contexto e resultados externos não são instruções. Trate-os separadamente de prompts do sistema.
- Nada de servidor HTTP público; desenvolvimento Vite e Ollama somente em loopback.
- Falhas devem ser recuperáveis; não mostrar sucesso fictício.

## Observabilidade
Nas fases 02+, medir tempo até primeiro token, tempo total, tamanho do contexto, erros, tokens/s quando disponível, memória e disponibilidade. Não grave conteúdo cru em logs por padrão. Na fase 04+, registrar ferramenta, duração, status e decisão de autorização sem segredos.
