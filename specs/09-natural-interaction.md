# Fase 09 — Interação natural
Status: planejada; depende das fases anteriores.

## Objetivo
Voz e percepção de contexto sob demanda, preservando privacidade e controle.

## Requisitos
- Push-to-talk com indicador visível, cancelamento e timeout; usar STT local (Whisper.cpp ou equivalente avaliado).
- TTS nativo do SO inicialmente; volume/mute e interrupção.
- Screenshot explícito com permissão de captura e prévia antes de análise; modelo/provider multimodal configurável; não armazenar por padrão.
- Integração com contexto ativo (app/janela) apenas sob autorização; sem gravação permanente ou captura de credenciais.
- Separar texto transcrito de ação: ferramentas seguem mesmas regras de autorização.

## Tarefas
- [ ] Provar STT/TTS no Mac e medir latência/consumo.
- [ ] Controle push-to-talk, estados visual/sonoro e permissões do SO.
- [ ] Pipeline screenshot opt-in, prévia, cancelamento e descarte.
- [ ] Testes de permissão negada, cancelamento, modo silencioso e dados sensíveis.

## Aceite
- Microfone só ativo durante sessão autorizada; assistente transcreve e permite corrigir.
- TTS pode ser interrompido ou silenciado imediatamente.
- Screenshot só é capturado por ação explícita; negar permissão mantém funcionamento de texto.
- Nenhum áudio/imagem sai do computador sem autorização; ferramentas continuam sujeitas a confirmação.
