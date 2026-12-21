# Fase 01 — Desktop e personagem
Status: **implementação concluída; aguardando validação manual no macOS**. Código inclui janela frameless/transparente/always-on-top com suporte a Spaces/monitores, persistência de estado visual em `userData`, tray/menu nativo, atalho global configurável, modo silencioso, drag no modo compacto, foco/Escape/reduced-motion e 16 testes unitários passando.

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
- [x] Tray/menu nativo, atalho, modo silencioso e acessível.
- [x] Ajustar drag também no modo compacto e persistir posição/estado visual.
- [x] Revisar foco, erros, teclado, layout e comportamento quando recolhido.
- [ ] Testes de UI/IPC e checklist manual real (16 testes unitários aprovados; falta validar checklist manual no macOS).

## Validação
- `npm ci` + binário Electron instalados no macOS.
- `npm run check` aprovado: 16 testes unitários (`mock-reply` + `window-state` + `tray-icon`), `vue-tsc --noEmit` e `vite build`.
- App nativo iniciado via `npm start`; aguardando confirmação do checklist manual no macOS pelo usuário.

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
