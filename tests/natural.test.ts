import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { cleanTextForSpeech, extractSpeakableSentences } from '../src/core/speech-text.ts'

const require = createRequire(import.meta.url)
const { createTtsService } = require('../electron/natural/tts.cjs')
const { createSttService } = require('../electron/natural/stt.cjs')
const { captureScreenPreview, stripDataUrlPrefix } = require('../electron/natural/screenshot.cjs')
const { createChatService } = require('../electron/llm/chat-service.cjs')

test('cleanTextForSpeech e extractSpeakableSentences limpam Markdown e fatiamento por frase', () => {
  const cleaned = cleanTextForSpeech('## Título\nVeja **negrito**, `code` e [site](https://example.com).\n```js\nalert(1)\n```')
  assert.doesNotMatch(cleaned, /\*\*|`|https:\/\//)
  assert.match(cleaned, /Título/)
  assert.match(cleaned, /negrito/)
  assert.match(cleaned, /bloco de código/)

  // Remove emojis, ícones BMP (✨, ✅, ❤️, ☀️, ⚠️, ➡️) e emoticons ASCII (:), :-D, <3) sem quebrar PT-BR
  const noEmojis = cleanTextForSpeech('Olá! ✨ Tudo bem? 🚀 ✅ ❤️ ☀️ ⚠️ ➡️ :) :-D <3 Vamos 100%!')
  assert.equal(noEmojis, 'Olá! Tudo bem? Vamos 100%!')

  const step1 = extractSpeakableSentences('Primeira frase pronta. Segunda frase ainda')
  assert.deepEqual(step1.sentences, ['Primeira frase pronta.'])
  assert.equal(step1.remainder.trim(), 'Segunda frase ainda')

  // Não deve quebrar frase no meio de reticências (...)
  const ellipsis = extractSpeakableSentences('Olá... Bom dia! Vamos sim, hum... Sobre o que')
  assert.deepEqual(ellipsis.sentences, ['Olá... Bom dia!'])
  assert.equal(ellipsis.remainder.trim(), 'Vamos sim, hum... Sobre o que')

  // Com minChunkChars, agrupa frases curtas para manter prosódia fluida no Kokoro
  const grouped = extractSpeakableSentences('Oi! Tudo bem? Como posso te ajudar hoje com o seu projeto? ', 42)
  assert.equal(grouped.sentences.length, 1)
  assert.equal(grouped.sentences[0], 'Oi! Tudo bem? Como posso te ajudar hoje com o seu projeto?')
})

test('TTS respeita modo silencioso, enfileira frases e interrompe imediatamente com stop()', () => {
  let muted = true
  const spawned: any[] = []
  const fakeSpawn = (_bin: string, args: string[]) => {
    const proc = new EventEmitter() as any
    proc.args = args
    proc.killedWith = null
    proc.kill = (sig: string) => {
      proc.killedWith = sig
      proc.emit('exit', 0)
    }
    spawned.push(proc)
    return proc
  }

  const tts = createTtsService({
    spawnImpl: fakeSpawn,
    isMuted: () => muted,
    voices: [{ name: 'Luciana', locale: 'pt_BR' }],
    kokoroModels: { found: false, modelPath: '', voicesPath: '' },
  })
  tts.updateConfig({ enabled: true, engine: 'native' })

  // Em modo silencioso, não dispara processo de fala
  assert.equal(tts.speak('Teste silenciado').skipped, true)
  assert.equal(spawned.length, 0)

  // Desativa modo silencioso: fala imediatamente e enfileira a próxima
  muted = false
  assert.equal(tts.speak('Frase um.').ok, true)
  assert.equal(tts.speak('Frase dois.').ok, true)
  assert.equal(spawned.length, 1)
  assert.equal(tts.getState().speaking, true)

  // Interrupção imediata mata processo ativo e limpa fila
  tts.stop()
  assert.equal(spawned[0].killedWith, 'SIGTERM')
  assert.equal(tts.getState().speaking, false)
  assert.equal(spawned.length, 1)
})

test('STT local transcreve WAV temporário, remove arquivo após uso e trata cancelamento', async () => {
  let seenTempPath = ''
  const stt = createSttService({
    whisperBinaryPath: '/fake/whisper-cli',
    whisperModelPath: '/fake/ggml-small.bin',
    execFileImpl: (_bin: string, args: string[], _opts: any, cb: any) => {
      seenTempPath = args[args.length - 1]
      assert.equal(fs.existsSync(seenTempPath), true)
      cb(null, '[00:00:00.000 --> 00:00:02.000] Olá Pingo, tudo bem?\n')
      return { kill() {} }
    },
  })

  const fakeWavBase64 = Buffer.from('RIFF....WAVE').toString('base64')
  const res = await stt.transcribeWavBase64(fakeWavBase64)
  assert.equal(res.ok, true)
  assert.equal(res.text, 'Olá Pingo, tudo bem?')
  // Arquivo temporário de áudio deve ser removido imediatamente
  assert.equal(fs.existsSync(seenTempPath), false)
})

test('Screenshot respeita permissão negada e imagem efêmera não é persistida no histórico', async () => {
  const denied = await captureScreenPreview({
    platform: 'darwin',
    systemPreferences: { getMediaAccessStatus: () => 'denied' },
    desktopCapturer: { getSources: async () => [] },
  })
  assert.equal(denied.ok, false)
  assert.equal(denied.code, 'PERMISSION_DENIED')

  const samplePngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const parsed = stripDataUrlPrefix(samplePngDataUrl)
  assert.ok(parsed)
  assert.equal(parsed.mimeType, 'image/png')

  // Integração com ChatService: envia base64 ao Ollama mas nunca salva imagem no arquivo de histórico
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-vision-'))
  const historyPath = path.join(tmpDir, 'chat-history.json')
  try {
    let capturedMessages: any[] = []
    const chatService = createChatService({
      configFilePath: path.join(tmpDir, 'chat-config.json'),
      historyFilePath: historyPath,
      providerFactory: () => ({
        name: 'stub',
        async checkHealth() {
          return { ok: true, reachable: true, models: ['gemma4:e4b-mlx'], modelInstalled: true }
        },
        async *stream(messages: any[]) {
          capturedMessages = messages
          yield { type: 'delta', content: 'Vejo uma imagem de teste.' }
          yield { type: 'done', metrics: null }
        },
      }),
    })
    chatService.updateConfig({ persistHistory: true })
    const sent = chatService.sendMessage({
      text: 'O que tem na tela?',
      imageDataUrl: samplePngDataUrl,
    })
    assert.equal(sent.ok, true)
    await sent.done

    const lastUserMsg = [...capturedMessages].reverse().find((m) => m.role === 'user')
    assert.deepEqual(lastUserMsg.images, [parsed.base64])

    // Histórico persistido em disco não pode conter o base64 da captura
    const savedRaw = fs.readFileSync(historyPath, 'utf8')
    assert.doesNotMatch(savedRaw, /iVBORw0KGgo/)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Modo voz injeta diretiva conversacional no prompt e TTS aplica presets/diretivas nativas', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-voice-mode-'))
  const cfgPath = path.join(tmpDir, 'natural-config.json')
  try {
    const seenArgs: string[][] = []
    const tts = createTtsService({
      configFilePath: cfgPath,
      voices: [{ name: 'Luciana', locale: 'pt_BR' }],
      kokoroModels: { found: false, modelPath: '', voicesPath: '' },
      spawnImpl: (_bin: string, args: string[]) => {
        seenArgs.push(args)
        const proc = new EventEmitter() as any
        proc.kill = () => proc.emit('exit', 0)
        setImmediate(() => proc.emit('exit', 0))
        return proc
      },
    })
    tts.updateConfig({ enabled: true, engine: 'native', preset: 'lively' })
    assert.equal(tts.getState().rate, 205)
    assert.equal(tts.getState().pitchMod, 28)
    tts.speak('Olá... Bom dia!')
    assert.match(seenArgs[0][seenArgs[0].length - 1], /\[\[volm 0\.94\]\]\[\[pmod 28\]\] Olá \[\[slnc 340\]\] Bom dia!/)

    // Verifica que ChatService adapta o prompt do sistema quando voiceMode === true
    let capturedSystem = ''
    const chatService = createChatService({
      configFilePath: path.join(tmpDir, 'chat-config.json'),
      historyFilePath: path.join(tmpDir, 'chat-history.json'),
      providerFactory: () => ({
        name: 'stub',
        async checkHealth() {
          return { ok: true, reachable: true, models: ['stub'], modelInstalled: true }
        },
        async *stream(messages: any[]) {
          capturedSystem = messages[0].content
          yield { type: 'delta', content: 'Oi! Tudo certo por aqui.' }
          yield { type: 'done', metrics: null }
        },
      }),
    })
    const sent = chatService.sendMessage({ text: 'Tudo bem?', voiceMode: true })
    await sent.done
    assert.match(capturedSystem, /MODO VOZ ATIVO/)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('TTS Kokoro-82M usa worker persistente, emite chunks WAV, respeita mute/stop e encerra limpo', async () => {
  let muted = true
  const chunks: Array<{ wavBase64: string; volume: number }> = []
  const requests: any[] = []
  let fakeWorker: any = null

  const fakeSpawn = () => {
    const proc = new EventEmitter() as any
    proc.stdout = new EventEmitter()
    proc.killedWith = null
    proc.stdin = {
      write(line: string) {
        const req = JSON.parse(line.trim())
        requests.push(req)
        if (req.text === 'Frase cancelada.') {
          // Simula resposta atrasada após stop()
          setTimeout(() => {
            proc.stdout.emit('data', Buffer.from(`${JSON.stringify({ type: 'result', id: req.id, ok: true, wavBase64: 'STALE' })}\n`))
          }, 15)
        } else {
          setImmediate(() => {
            proc.stdout.emit('data', Buffer.from(`${JSON.stringify({ type: 'result', id: req.id, ok: true, wavBase64: 'UklGRg==' })}\n`))
          })
        }
      },
    }
    proc.kill = (sig: string) => {
      proc.killedWith = sig
      proc.emit('exit', 0)
    }
    fakeWorker = proc
    setImmediate(() => {
      proc.stdout.emit('data', Buffer.from('{"type":"ready"}\n'))
    })
    return proc
  }

  const tts = createTtsService({
    spawnImpl: fakeSpawn,
    isMuted: () => muted,
    voices: [],
    kokoroModels: { found: true, modelPath: '/fake/kokoro-v1.0.onnx', voicesPath: '/fake/voices-v1.0.bin' },
    kokoroRunner: { command: 'python', baseArgs: [] },
    onAudioChunk: (chunk: { wavBase64: string; volume: number }) => chunks.push(chunk),
  })

  assert.equal(tts.getState().engine, 'kokoro')
  assert.equal(tts.getState().kokoroReady, true)
  tts.updateConfig({ enabled: true, kokoroVoice: 'pf_dora', kokoroSpeed: 1.05 })

  // Em modo silencioso, não dispara worker
  assert.equal(tts.speak('Silenciado').skipped, true)
  assert.equal(fakeWorker, null)

  // Com som ativo, inicializa worker e entrega WAV em base64
  muted = false
  assert.equal(tts.speak('Olá, bom dia!').ok, true)
  await new Promise((r) => setTimeout(r, 30))

  assert.ok(fakeWorker)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].voice, 'pf_dora')
  assert.equal(requests[0].speed, 1.05)
  assert.equal(requests[0].lang, 'pt-br')
  assert.deepEqual(chunks, [{ wavBase64: 'UklGRg==', volume: 0.88, pauseMs: 60 }])

  // stop() invalida geração atual e descarta áudio atrasado
  tts.speak('Frase cancelada.')
  await new Promise((r) => setTimeout(r, 5))
  tts.stop()
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(chunks.length, 1)

  // shutdown() encerra worker persistente
  tts.shutdown()
  assert.equal(fakeWorker.killedWith, 'SIGTERM')
})
