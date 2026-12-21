# Fase 08 — Interação natural
Status: **concluída (v0.0.8)**. Validada com `npm run check` (54/54 testes unitários + `vue-tsc` + `vite build`) e smoke test manual no macOS com Kokoro-82M gapless em PT-BR, presets/sliders, Modo Voz conversacional, push-to-talk local (`whisper.cpp`) e screenshot opt-in com visão local.

## Objetivo
Voz fluida (cross-platform macOS/Windows) e percepção de contexto sob demanda, preservando privacidade e controle.

## Requisitos
- Push-to-talk com indicador visível, cancelamento e timeout; usar STT local (`whisper.cpp` com download opt-in de modelos `.bin`).
- TTS neural local **Kokoro-82M** (`kokoro-onnx` como dependência declarada do projeto em `pyproject.toml`, compatível com macOS e Windows) com reprodução via Web Audio API, streaming por frase, controle de velocidade/volume, interrupção imediata e fallback para TTS nativo do SO.
- Toggle rápido de **Modo Voz** direto no chat: quando ativo, instrui a LLM a gerar texto em formato de fala humana natural (frases curtas, pausas e entonação conversacional).
- Screenshot explícito com permissão de captura (com atalho direto para Ajustes do macOS) e prévia em memória antes de análise multimodal local; não armazenar por padrão.
- Separar texto transcrito de ação: ferramentas seguem mesmas regras de autorização.

## Tarefas
- [x] Declarar dependência `kokoro-onnx` + `soundfile` em `pyproject.toml` e worker persistente `electron/natural/kokoro-worker.py`.
- [x] Integrar motor **Kokoro-82M** (vozes PT-BR + download opt-in via GitHub Releases) e fallback nativo com streaming por frase e reprodução Web Audio cross-platform.
- [x] Controle push-to-talk, estados visual/sonoro, download opt-in de modelo Whisper e permissões do SO restritas à sessão.
- [x] Pipeline screenshot opt-in, prévia em memória, atalho de permissão macOS, cancelamento, descarte e envio multimodal local.
- [x] Testes unitários de TTS (Kokoro + nativo), STT, modo voz, permissão negada, cancelamento e privacidade de imagem.
- [x] Smoke test manual no macOS (Kokoro-82M em streaming no chat, interrupção, screenshot + `gemma4` vision e push-to-talk).

## Aceite
- Com Kokoro-82M ativo, respostas em Modo Voz falam de forma fluida em PT-BR frase a frase (macOS e Windows via Web Audio), com interrupção imediata e respeito ao modo silencioso.
- Microfone só ativo durante sessão autorizada; assistente transcreve e permite corrigir.
- Screenshot só é capturado por ação explícita; negar permissão mantém funcionamento de texto.
- Nenhum áudio/imagem sai do computador sem autorização; ferramentas continuam sujeitas a confirmação.
