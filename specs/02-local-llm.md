# Fase 02 — LLM local
Status: planejada; depende da fase 01.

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
- [ ] Abstração e adaptador Ollama + mock.
- [ ] IPC de chat específico e eventos de streaming/cancelamento.
- [ ] Mensagens, histórico e configurações locais.
- [ ] Tratamento de Ollama indisponível, modelo ausente, timeout e geração cancelada.
- [ ] Testes com HTTP simulado e smoke test com modelo real.

## Aceite
- Com `ollama run gemma4:e4b-mlx` instalado, responde em PT-BR e atualiza texto incrementalmente.
- Cancelar geração não deixa spinner eterno; interrupção/conexão ausente mostra mensagem útil.
- Não ocorrer tráfego externo na configuração padrão.
- Configuração permite mudar o modelo sem reescrever UI.
- Avaliação real no Mac M3 16 GB com tempo de resposta e memória registrada, sem inventar benchmark.

Fora: RAG, tools, automações, voz.
