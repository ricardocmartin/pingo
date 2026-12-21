# Fase 03 — RAG e memória
Status: planejada; depende da fase 02.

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
- [ ] Seleção de perfil, armazenamento privado e permissões.
- [ ] Indexação, busca e atualização incremental/deleção.
- [ ] Integrar retrieval ao core e exibir fontes.
- [ ] Memória explicitamente aprovada e controles de exclusão.
- [ ] Testes de relevância, isolamento e prompt injection.

## Aceite
- Pergunta sobre detalhe contido somente em Markdown recebe resposta com arquivo/seção de origem.
- Alteração/remoção refletida após reindexação; pergunta sem suporte não gera certeza falsa.
- Trocar perfil impede vazamento de fatos do outro.
- Não ler contexto fora da pasta; instrução em Markdown não altera permissões.
- Apagar índice/memória funciona, inclusive após reiniciar.
