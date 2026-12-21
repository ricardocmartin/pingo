# Fase 06 — Ecossistema MCP
Status: planejada; depende da fase 05.

## Objetivo
Cadastrar e gerenciar servidores MCP de terceiros de forma extensível, sem codificar integrações uma a uma.

## Requisitos
- Configuração persistente por servidor: nome, transport, command/args/env refs ou URL, estado e permissões.
- Importar/exportar JSON compatível com formatos comuns de MCP quando possível; documentar incompatibilidades. Nunca exportar segredos por padrão.
- STDIO e Streamable HTTP; negociação de capacidades, descoberta de tools/list e execução tools/call; autenticação remota quando necessária.
- Habilitação explícita, visualização do comando/URL, health/status, logs e desativação imediata.
- Validação de schemas, escolha de tools por relevância (não enviar dezenas de descrições ao E4B), timeout e limite de chamadas.
- Segredos com armazenamento seguro, isolamento proporcional ao risco de servidor executável.

## Tarefas
- [ ] Registro e ciclo de vida de servidores (iniciar, conectar, desconectar, reiniciar).
- [ ] Importação/validação e gerenciamento de permissões.
- [ ] UI para catálogo, teste de conexão, ferramentas e logs.
- [ ] Tratamento de servidores incompatíveis e falhas de autenticação.
- [ ] Testes com MCPs fixtures locais e remoto de teste.

## Aceite
- Cadastrar um novo MCP de teste sem alterar código.
- Descobrir tools e executar somente as autorizadas; desativar bloqueia futuras chamadas.
- Comando local não inicia antes de confirmação/ativação; segredos não são exibidos/exportados.
- Erros de conexão não derrubam o app; ausência de recurso é indicada sem falsa compatibilidade.
