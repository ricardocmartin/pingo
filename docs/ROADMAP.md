# Roadmap incremental (SDD)

| Fase | Estado | Resultado |
|---|---|---|
| 01 Desktop | Implementada; aguardando smoke test manual no macOS | Personagem e chat estático completos |
| 02 LLM | Concluída (v0.0.2) | Conversação local e streaming |
| 03 Contexto | Concluída (v0.0.3) | RAG Markdown e memória autorizada |
| 04 MCP local | Concluída (v0.0.4) | Ferramentas somente leitura e lembrete básico |
| 05 MCP externo | Concluída (v0.0.5) | Consultas online com proveniência |
| 06 Host MCP | Concluída (v0.0.6) | Cadastro genérico e controle de permissões |
| 07 Experiência | Concluída (v0.0.7) | Melhorias de experiência (UX/UI e fluidez) |
| 08 Autonomia | Planejada | Scheduler persistente completo, monitoramentos |
| 09 Voz e contexto | Planejada | Push-to-talk, fala e análise de screenshot sob demanda |

## Processo
1. Escolher uma fase e ler specs/NN-*.md.
2. Transformar os critérios e pendências em um plano de implementação curto.
3. Implementar incrementos isolados e testáveis, evitando antecipar fases.
4. Rodar npm run check e os testes específicos da fase.
5. Fazer smoke test no macOS com o usuário, registrar o resultado e atualizar o status.
6. Encerrar a fase após validação; somente então iniciar a seguinte.

Cards das fases têm os requisitos mínimos, não são contratos imutáveis. Evolua a spec antes do código se o usuário decidir mudar alguma premissa.
