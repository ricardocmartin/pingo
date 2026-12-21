# Fase 01 — Desktop e personagem
Status: **fundação iniciada, não concluída**. Código inicial: janela frameless/transparente/always-on-top; chat determinístico e mascote CSS; expansão/recolhimento via IPC; preview web; testes da resposta simulada.

## Objetivo
Antes de adicionar inteligência, o Pingo deve ser agradável, discreto e útil como demonstração visual.

## Requisitos
- REQ-01: janela nativa arrastável e transparente, recolhível sem bloquear áreas maiores que o mascote.
- REQ-02: abrir chat, enviar texto, mostrar autor/ordem, resposta estática e estados idle/thinking/concluído.
- REQ-03: tray/menu nativo com abrir/recolher, silenciar e sair; atalho de teclado configurável.
- REQ-04: respeitar acessibilidade, foco, teclado, reduced motion e modo não perturbe.
- REQ-05: lembrar posição/estado **visual** (sem histórico pessoal ainda) e restaurar em uma área de tela válida após troca de monitor.
- REQ-06: funcionamento offline sem LLM e sem dados reais.

## Tarefas
- [x] Scaffold e comandos de desenvolvimento Vue + Electron.
- [x] Tokens, mascote original CSS, chat simulado e indicação de demo.
- [x] IPC específico para ajustar tamanho; isolamento básico.
- [ ] Verificar janela e posicionamento no Mac real, inclusive diferentes Spaces/monitores.
- [ ] Tray/menu nativo, atalho, modo silencioso e acessível.
- [ ] Ajustar drag também no modo compacto e persistir posição/estado visual.
- [ ] Revisar foco, erros, teclado, layout e comportamento quando recolhido.
- [ ] Testes de UI/IPC e checklist manual real.

## Validação da fundação
- Dependências instaladas com o binário Electron omitido no ambiente de build; lockfile gerado.
- Cinco testes unitários, checagem de tipos e build do renderer aprovados.
- A janela nativa, layout visual e comportamento de IPC ainda precisam ser validados no macOS.

## Critérios de aceite
1. Abrir app sem internet/Ollama; chat e mascote aparecem.
2. Clique recolhe/expande; a área nativa encolhe e mantém posição razoável.
3. Arrastar janela/reabrir e alternar monitores não posiciona o mascote fora da área útil.
4. Mensagem recebe resposta simulada determinística; input vazio não dispara ação; interface não alega agendamento real.
5. Tray/atalho abrem/recolhem; sair termina o app; modo silencioso não emite avisos.
6. Teclado e leitor de tela identificam botões/status, sem animações indevidas com reduced-motion.
7. npm run check passa e smoke test em macOS é registrado.

## Fora do escopo
LLM, chat persistente, MCP, leitura de arquivos, autenticação, notificações agendadas, distribuição assinada.
