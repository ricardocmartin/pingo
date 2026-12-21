# Fase 05 — MCP externo
Status: planejada; depende da fase 04.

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
- [ ] Escolher providers verificáveis com configuração local.
- [ ] Adaptadores MCP com schema, erros de rede e provenance.
- [ ] Seleção de ferramenta, indicador de consulta, fonte e atualização na UI.
- [ ] Testes usando fixtures e smoke test opt-in com API real.

## Aceite
- 'Vai chover hoje?' consulta fonte meteorológica para cidade explícita e informa período.
- 'Qual a cotação do Ibovespa?' informa valor, fonte, timestamp/fuso e atraso se houver.
- Erro ou falta de chave não gera valores inventados.
- Rede desabilitada impede execução e não vaza contexto pessoal.
