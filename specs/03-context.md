# Fase 03 — RAG e memória
Status: **concluída (v0.0.3)**. Código inclui perfis isolados (`personal`/`work`) com bancos SQLite separados em `userData` (`node:sqlite` nativo), proteção contra traversal/symlinks fora da pasta autorizada, indexação incremental por `mtime` + `sha256` com chunking por cabeçalho Markdown, embeddings via Ollama (`/api/embed`, padrão `embeddinggemma` configurável + fallback lexical), recuperação híbrida com arquivos essenciais e fontes visíveis, memória autorizada separada com edição/exclusão, defesa contra prompt injection, 32 testes unitários passando e smoke test manual aprovado no macOS.

## Objetivo
Conhecer o usuário por meio de uma pasta Markdown autorizada, sem confundir conhecimento com memória aprendida.

## Requisitos
- Seletor de diretório e perfis pessoal/profissional separados; context.example é apenas conteúdo fictício.
- Indexador incremental por hash/mtime, metadados de caminho/seção, chunking e detecção de remoções.
- Embeddings com `embeddinggemma` via Ollama; SQLite com sqlite-vec ou alternativa simples medida. Modelo de embedding/versionamento consistente.
- Recuperação híbrida: arquivos essenciais pequenos explicitamente selecionados + top-k semântico/lexical, limite de tokens e fontes visíveis.
- Anotar memória somente após autorização; permitir revisar, editar, apagar e reindexar.
- Contexto injetado como dados não confiáveis, não instruções operacionais; sem envio externo por padrão.

## Tarefas
- [x] Seleção de perfil, armazenamento privado e permissões (`electron/context/fs-guard.cjs`, `electron/context/store.cjs`, `electron/main.cjs`).
- [x] Indexação, busca e atualização incremental/deleção (`electron/context/context-service.cjs`, `electron/context/embeddings.cjs`).
- [x] Integrar retrieval ao core e exibir fontes (`electron/llm/chat-service.cjs`, `electron/llm/context.cjs`, `src/App.vue`).
- [x] Memória explicitamente aprovada e controles de exclusão (`electron/context/store.cjs`, `src/App.vue`).
- [x] Testes de relevância, isolamento e prompt injection (`tests/context.test.ts`).
- [x] Smoke test manual no macOS com pasta Markdown real, reindexação, troca de perfil e embeddings via Ollama.

## Validação
- `npm run check` aprovado: 32 testes unitários (`mock-reply` + `window-state` + `tray-icon` + `llm` + `context`), `vue-tsc --noEmit` e `vite build`.
- Smoke test manual no macOS aprovado pelo usuário com pasta Markdown real, reindexação, fontes citadas, memórias autorizadas e isolamento de perfis.

## Aceite
- Pergunta sobre detalhe contido somente em Markdown recebe resposta com arquivo/seção de origem.
- Alteração/remoção refletida após reindexação; pergunta sem suporte não gera certeza falsa.
- Trocar perfil impede vazamento de fatos do outro.
- Não ler contexto fora da pasta; instrução em Markdown não altera permissões.
- Apagar índice/memória funciona, inclusive após reiniciar.
