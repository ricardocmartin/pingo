const crypto = require('node:crypto')
const { execFile, execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const DEFAULT_RATE_WPM = 185
const MIN_RATE_WPM = 120
const MAX_RATE_WPM = 280
const DEFAULT_VOLUME = 0.88
const DEFAULT_PITCH_MOD = 18
const DEFAULT_KOKORO_SPEED = 1.05
const DEFAULT_PAUSE_MS = 60
const MAX_QUEUE_SIZE = 24
const MAX_UTTERANCE_CHARS = 600
const DOWNLOAD_TIMEOUT_MS = 300_000

const KOKORO_MODEL_URL =
  'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx'
const KOKORO_VOICES_URL =
  'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin'

const KOKORO_VOICES = Object.freeze([
  { name: 'blend:pf_dora:0.7,af_heart:0.3', locale: 'pt-br', label: 'Dora Calorosa (Blend · PT-BR)' },
  { name: 'pf_dora', locale: 'pt-br', label: 'Dora (Feminina · PT-BR)' },
  { name: 'blend:pm_alex:0.7,am_michael:0.3', locale: 'pt-br', label: 'Alex Expressivo (Blend · PT-BR)' },
  { name: 'pm_alex', locale: 'pt-br', label: 'Alex (Masculina · PT-BR)' },
  { name: 'pm_santa', locale: 'pt-br', label: 'Santa (Masculina · PT-BR)' },
])

const TTS_PRESETS = Object.freeze({
  natural: Object.freeze({ rate: 185, pitchMod: 18, volume: 0.88, kokoroSpeed: 1.05, pauseMs: 60 }),
  calm: Object.freeze({ rate: 165, pitchMod: 10, volume: 0.82, kokoroSpeed: 0.88, pauseMs: 140 }),
  lively: Object.freeze({ rate: 205, pitchMod: 28, volume: 0.94, kokoroSpeed: 1.2, pauseMs: 30 }),
})

function listMacOsVoices() {
  if (process.platform !== 'darwin') return []
  try {
    const out = execFileSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8', timeout: 3000 })
    const voices = []
    for (const line of out.split('\n')) {
      const match = /^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/.exec(line)
      if (!match) continue
      voices.push({
        name: match[1].trim(),
        locale: match[2].trim(),
      })
    }
    voices.sort((a, b) => {
      const aPt = a.locale.toLowerCase().startsWith('pt_br') ? 0 : a.locale.toLowerCase().startsWith('pt') ? 1 : 2
      const bPt = b.locale.toLowerCase().startsWith('pt_br') ? 0 : b.locale.toLowerCase().startsWith('pt') ? 1 : 2
      if (aPt !== bPt) return aPt - bPt
      const aEnh = /(enhanced|premium)/i.test(a.name) ? 0 : 1
      const bEnh = /(enhanced|premium)/i.test(b.name) ? 0 : 1
      if (aEnh !== bEnh) return aEnh - bEnh
      return a.name.localeCompare(b.name)
    })
    return voices
  } catch {
    return []
  }
}

function pickDefaultPortugueseVoice(voices) {
  const enhancedPtBr = voices.find((v) => v.locale.toLowerCase() === 'pt_br' && /(enhanced|premium)/i.test(v.name))
  if (enhancedPtBr) return enhancedPtBr.name
  const ptBr = voices.find((v) => v.locale.toLowerCase() === 'pt_br')
  if (ptBr) return ptBr.name
  const ptAny = voices.find((v) => v.locale.toLowerCase().startsWith('pt'))
  return ptAny ? ptAny.name : ''
}

function detectKokoroModels(modelsDir) {
  const candidates = [
    modelsDir ? path.join(modelsDir, 'kokoro') : null,
    path.join(os.tmpdir(), 'kokoro-test'),
  ].filter(Boolean)

  for (const dir of candidates) {
    const modelPath = path.join(dir, 'kokoro-v1.0.onnx')
    const voicesPath = path.join(dir, 'voices-v1.0.bin')
    if (fs.existsSync(modelPath) && fs.existsSync(voicesPath)) {
      return { found: true, modelPath, voicesPath }
    }
  }
  return { found: false, modelPath: '', voicesPath: '' }
}

function detectKokoroRunner(projectRoot) {
  const venvPython =
    process.platform === 'win32'
      ? path.join(projectRoot, '.venv', 'Scripts', 'python.exe')
      : path.join(projectRoot, '.venv', 'bin', 'python')
  if (fs.existsSync(venvPython)) {
    return { command: venvPython, baseArgs: [] }
  }

  const uvCandidates =
    process.platform === 'win32'
      ? ['uv.exe', 'uv']
      : [path.join(os.homedir(), '.local', 'bin', 'uv'), '/opt/homebrew/bin/uv', '/usr/local/bin/uv', 'uv']

  for (const candidate of uvCandidates) {
    if (candidate === 'uv' || candidate === 'uv.exe') {
      return {
        command: candidate,
        baseArgs: ['run', '--native-tls', '--with', 'kokoro-onnx', '--with', 'soundfile', 'python'],
      }
    }
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return {
        command: candidate,
        baseArgs: ['run', '--native-tls', '--with', 'kokoro-onnx', '--with', 'soundfile', 'python'],
      }
    } catch {
      // continua procurando
    }
  }
  return null
}

function loadJsonSafe(filePath) {
  if (!filePath) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function saveJsonSection(filePath, sectionKey, data) {
  if (!filePath) return
  const current = loadJsonSafe(filePath)
  current[sectionKey] = data
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(current, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, filePath)
}

function downloadFileWithCurl(execFileImpl, url, destPath) {
  return new Promise((resolve) => {
    const partPath = `${destPath}.part`
    const curlBin = process.platform === 'darwin' ? '/usr/bin/curl' : 'curl'
    execFileImpl(
      curlBin,
      ['-fSL', '--max-time', String(Math.floor(DOWNLOAD_TIMEOUT_MS / 1000)), '-o', partPath, '--', url],
      { timeout: DOWNLOAD_TIMEOUT_MS + 5000 },
      (err) => {
        if (err) {
          try {
            fs.unlinkSync(partPath)
          } catch {
            // ignora
          }
          resolve({ ok: false, error: `Falha ao baixar ${path.basename(destPath)}.` })
          return
        }
        try {
          fs.renameSync(partPath, destPath)
          resolve({ ok: true })
        } catch {
          resolve({ ok: false, error: `Erro ao salvar ${path.basename(destPath)}.` })
        }
      },
    )
  })
}

function createTtsService(options = {}) {
  const spawnImpl = options.spawnImpl || spawn
  const execFileImpl = options.execFileImpl || execFile
  const configFilePath = options.configFilePath || null
  const modelsDir = options.modelsDir || (configFilePath ? path.join(path.dirname(configFilePath), 'models') : null)
  const projectRoot = options.projectRoot || path.resolve(__dirname, '..', '..')
  const workerScriptPath = path.join(__dirname, 'kokoro-worker.py')
  const isMuted = typeof options.isMuted === 'function' ? options.isMuted : () => false
  const onSpeakingChange = typeof options.onSpeakingChange === 'function' ? options.onSpeakingChange : () => {}
  const onAudioChunk = typeof options.onAudioChunk === 'function' ? options.onAudioChunk : () => {}

  let voices = options.voices || listMacOsVoices()
  let kokoroModels = options.kokoroModels || detectKokoroModels(modelsDir)
  const saved = loadJsonSafe(configFilePath).tts || {}

  let engine =
    saved.engine === 'kokoro' || saved.engine === 'native'
      ? saved.engine
      : kokoroModels.found
        ? 'kokoro'
        : 'native'
  let enabled = typeof saved.enabled === 'boolean' ? saved.enabled : false
  let voice =
    typeof saved.voice === 'string' && (!voices.length || voices.some((v) => v.name === saved.voice))
      ? saved.voice
      : pickDefaultPortugueseVoice(voices)
  let kokoroVoice =
    typeof saved.kokoroVoice === 'string' && KOKORO_VOICES.some((v) => v.name === saved.kokoroVoice)
      ? saved.kokoroVoice
      : 'blend:pf_dora:0.7,af_heart:0.3'
  let kokoroSpeed =
    typeof saved.kokoroSpeed === 'number' && Number.isFinite(saved.kokoroSpeed)
      ? Number(Math.max(0.7, Math.min(1.4, saved.kokoroSpeed)).toFixed(2))
      : DEFAULT_KOKORO_SPEED
  let pauseMs =
    typeof saved.pauseMs === 'number' && Number.isFinite(saved.pauseMs)
      ? Math.max(0, Math.min(300, Math.round(saved.pauseMs)))
      : DEFAULT_PAUSE_MS
  let rate =
    typeof saved.rate === 'number' && Number.isFinite(saved.rate)
      ? Math.max(MIN_RATE_WPM, Math.min(MAX_RATE_WPM, Math.round(saved.rate)))
      : DEFAULT_RATE_WPM
  let volume =
    typeof saved.volume === 'number' && Number.isFinite(saved.volume)
      ? Number(Math.max(0.1, Math.min(1, saved.volume)).toFixed(2))
      : DEFAULT_VOLUME
  let pitchMod =
    typeof saved.pitchMod === 'number' && Number.isFinite(saved.pitchMod)
      ? Math.max(0, Math.min(40, Math.round(saved.pitchMod)))
      : DEFAULT_PITCH_MOD
  let preset =
    saved.preset === 'natural' || saved.preset === 'calm' || saved.preset === 'lively' || saved.preset === 'custom'
      ? saved.preset
      : 'natural'

  let queue = []
  let activeChild = null
  let speaking = false
  let downloadingKokoro = false
  let kokoroError = null

  // Worker persistente do Kokoro-82M
  let kokoroProc = null
  let kokoroReady = false
  let kokoroReadyPromise = null
  let kokoroStdoutBuffer = ''
  let kokoroGeneration = 0
  let kokoroProcessing = false
  const kokoroPending = new Map()

  function persist() {
    saveJsonSection(configFilePath, 'tts', {
      engine,
      enabled,
      voice,
      kokoroVoice,
      kokoroSpeed,
      pauseMs,
      rate,
      volume,
      pitchMod,
      preset,
    })
  }

  function setSpeaking(next) {
    if (speaking === next) return
    speaking = next
    onSpeakingChange(speaking)
  }

  function buildUtterancePayload(text) {
    const withPauses = text
      .replace(/(\.{3,}|…)/g, ' [[slnc 340]] ')
      .replace(/\s+[—–]\s+/g, ' [[slnc 220]] ')
      .replace(/\s+/g, ' ')
      .trim()
    const directives = `[[volm ${volume}]][[pmod ${pitchMod}]] `
    return `${directives}${withPauses}`
  }

  function teardownKokoroWorker() {
    if (kokoroProc) {
      const p = kokoroProc
      kokoroProc = null
      try {
        p.kill('SIGTERM')
      } catch {
        // ignora
      }
    }
    kokoroReady = false
    kokoroReadyPromise = null
    kokoroStdoutBuffer = ''
    for (const entry of kokoroPending.values()) {
      entry.resolve({ ok: false, error: 'Worker encerrado.' })
    }
    kokoroPending.clear()
  }

  function ensureKokoroWorker() {
    if (kokoroProc && kokoroReady) return Promise.resolve({ ok: true })
    if (kokoroReadyPromise) return kokoroReadyPromise

    kokoroModels = options.kokoroModels || detectKokoroModels(modelsDir)
    if (!kokoroModels.found) {
      return Promise.resolve({
        ok: false,
        error: 'Modelos do Kokoro-82M não encontrados. Clique em "Baixar Kokoro-82M" nas configurações.',
      })
    }

    const runner = options.kokoroRunner || detectKokoroRunner(projectRoot)
    if (!runner) {
      return Promise.resolve({
        ok: false,
        error: 'Ambiente Python/uv não encontrado para executar o Kokoro-82M.',
      })
    }

    kokoroReadyPromise = new Promise((resolve) => {
      let settled = false
      const finishInit = (result) => {
        if (settled) return
        settled = true
        if (!result.ok) {
          kokoroError = result.error
          teardownKokoroWorker()
        } else {
          kokoroError = null
        }
        resolve(result)
      }

      const env = { ...process.env }
      if (process.platform === 'darwin') {
        // Garante que Homebrew (/opt/homebrew/bin) e espeak-ng estejam visíveis no app GUI
        const extraPaths = ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin')]
        env.PATH = [...extraPaths, env.PATH || ''].filter(Boolean).join(':')
      }

      const args = [...runner.baseArgs, workerScriptPath, kokoroModels.modelPath, kokoroModels.voicesPath]
      const child = spawnImpl(runner.command, args, { stdio: ['pipe', 'pipe', 'pipe'], env })
      kokoroProc = child

      const initTimer = setTimeout(() => {
        finishInit({ ok: false, error: 'Tempo esgotado ao carregar Kokoro-82M.' })
      }, 45_000)
      if (typeof initTimer.unref === 'function') initTimer.unref()

      child.stdout?.on('data', (chunk) => {
        kokoroStdoutBuffer += chunk.toString('utf8')
        let idx = kokoroStdoutBuffer.indexOf('\n')
        while (idx !== -1) {
          const line = kokoroStdoutBuffer.slice(0, idx).trim()
          kokoroStdoutBuffer = kokoroStdoutBuffer.slice(idx + 1)
          idx = kokoroStdoutBuffer.indexOf('\n')
          if (!line) continue
          let msg
          try {
            msg = JSON.parse(line)
          } catch {
            continue
          }
          if (msg.type === 'ready') {
            clearTimeout(initTimer)
            kokoroReady = true
            finishInit({ ok: true })
          } else if (msg.type === 'fatal') {
            clearTimeout(initTimer)
            finishInit({ ok: false, error: msg.error || 'Erro ao iniciar Kokoro-82M.' })
          } else if (msg.type === 'result' && msg.id) {
            const pending = kokoroPending.get(msg.id)
            if (pending) {
              kokoroPending.delete(msg.id)
              pending.resolve(msg)
            }
          }
        }
      })

      child.once('error', () => {
        clearTimeout(initTimer)
        finishInit({ ok: false, error: 'Não foi possível iniciar o processo do Kokoro-82M.' })
      })

      child.once('exit', () => {
        clearTimeout(initTimer)
        if (!settled) {
          finishInit({ ok: false, error: 'Processo Kokoro-82M encerrou inesperadamente.' })
        } else if (kokoroProc === child) {
          teardownKokoroWorker()
        }
      })
    })

    return kokoroReadyPromise
  }

  async function pumpKokoro() {
    if (kokoroProcessing) return
    if (!enabled || isMuted() || queue.length === 0) return

    kokoroProcessing = true
    const myGen = kokoroGeneration
    try {
      const ready = await ensureKokoroWorker()
      if (!ready.ok || myGen !== kokoroGeneration || !enabled || isMuted()) {
        queue = []
        return
      }

      while (queue.length > 0 && myGen === kokoroGeneration && enabled && !isMuted()) {
        const nextText = queue.shift()
        if (!nextText) continue
        const reqId = crypto.randomUUID().slice(0, 8)
        const result = await new Promise((resolve) => {
          kokoroPending.set(reqId, { resolve })
          try {
            kokoroProc.stdin.write(
              `${JSON.stringify({
                id: reqId,
                text: nextText,
                voice: kokoroVoice,
                speed: kokoroSpeed,
                lang: 'pt-br',
              })}\n`,
            )
          } catch {
            kokoroPending.delete(reqId)
            resolve({ ok: false, error: 'Falha ao enviar texto ao Kokoro-82M.' })
          }
        })
        if (myGen !== kokoroGeneration || !enabled || isMuted()) break
        if (result.ok && result.wavBase64) {
          onAudioChunk({ wavBase64: result.wavBase64, volume, pauseMs })
        }
      }
    } finally {
      kokoroProcessing = false
      if (queue.length > 0 && myGen === kokoroGeneration && enabled && !isMuted()) {
        void pumpKokoro()
      }
    }
  }

  function pumpNative() {
    if (activeChild) return
    if (!enabled || isMuted() || queue.length === 0) {
      if (queue.length === 0) setSpeaking(false)
      return
    }
    if (process.platform !== 'darwin' && !options.spawnImpl) {
      queue = []
      setSpeaking(false)
      return
    }

    const nextText = queue.shift()
    if (!nextText) {
      pumpNative()
      return
    }

    const args = []
    if (voice) args.push('-v', voice)
    args.push('-r', String(rate))
    args.push('--', buildUtterancePayload(nextText))

    setSpeaking(true)
    const child = spawnImpl('/usr/bin/say', args, { stdio: 'ignore' })
    activeChild = child

    const finish = () => {
      if (activeChild === child) {
        activeChild = null
      }
      if (queue.length > 0 && enabled && !isMuted()) {
        pumpNative()
      } else {
        setSpeaking(false)
      }
    }

    child.once('exit', finish)
    child.once('error', finish)
  }

  function speak(rawText) {
    if (!enabled || isMuted()) return { ok: false, skipped: true }
    const clean = typeof rawText === 'string' ? rawText.replace(/\s+/g, ' ').trim().slice(0, MAX_UTTERANCE_CHARS) : ''
    if (!clean) return { ok: false, skipped: true }
    if (queue.length >= MAX_QUEUE_SIZE) {
      queue = queue.slice(-(MAX_QUEUE_SIZE - 1))
    }
    queue.push(clean)
    if (engine === 'kokoro') {
      void pumpKokoro()
    } else {
      pumpNative()
    }
    return { ok: true }
  }

  function stop() {
    kokoroGeneration += 1
    queue = []
    if (activeChild) {
      const proc = activeChild
      activeChild = null
      try {
        proc.kill('SIGTERM')
      } catch {
        // ignora
      }
    }
    setSpeaking(false)
    return { ok: true }
  }

  function shutdown() {
    stop()
    teardownKokoroWorker()
  }

  async function downloadKokoroModels() {
    if (downloadingKokoro) {
      return { ok: false, error: 'Download do Kokoro-82M já está em andamento.', state: getState() }
    }
    if (!modelsDir) {
      return { ok: false, error: 'Pasta de modelos indisponível.', state: getState() }
    }
    const targetDir = path.join(modelsDir, 'kokoro')
    fs.mkdirSync(targetDir, { recursive: true })
    downloadingKokoro = true
    kokoroError = null
    try {
      const modelDest = path.join(targetDir, 'kokoro-v1.0.onnx')
      const voicesDest = path.join(targetDir, 'voices-v1.0.bin')
      if (!fs.existsSync(modelDest)) {
        const r1 = await downloadFileWithCurl(execFileImpl, KOKORO_MODEL_URL, modelDest)
        if (!r1.ok) return { ok: false, error: r1.error, state: getState() }
      }
      if (!fs.existsSync(voicesDest)) {
        const r2 = await downloadFileWithCurl(execFileImpl, KOKORO_VOICES_URL, voicesDest)
        if (!r2.ok) return { ok: false, error: r2.error, state: getState() }
      }
      kokoroModels = detectKokoroModels(modelsDir)
      engine = 'kokoro'
      persist()
      return { ok: true, state: getState() }
    } finally {
      downloadingKokoro = false
    }
  }

  function refreshVoices() {
    if (!options.voices) {
      voices = listMacOsVoices()
      if (!voice || !voices.some((v) => v.name === voice)) {
        voice = pickDefaultPortugueseVoice(voices)
        persist()
      }
    }
    kokoroModels = options.kokoroModels || detectKokoroModels(modelsDir)
    return { ok: true, state: getState() }
  }

  function updateConfig(patch) {
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'Configuração de voz inválida.' }
    if (patch.engine === 'kokoro' || patch.engine === 'native') {
      if (engine !== patch.engine) stop()
      engine = patch.engine
    }
    if (typeof patch.enabled === 'boolean') {
      enabled = patch.enabled
      if (!enabled) stop()
    }
    if (typeof patch.preset === 'string' && patch.preset in TTS_PRESETS) {
      preset = patch.preset
      const p = TTS_PRESETS[preset]
      rate = p.rate
      pitchMod = p.pitchMod
      volume = p.volume
      kokoroSpeed = p.kokoroSpeed
      pauseMs = p.pauseMs
    }
    if (typeof patch.voice === 'string') {
      const cleanVoice = patch.voice.trim().slice(0, 64)
      if (!cleanVoice || voices.length === 0 || voices.some((v) => v.name === cleanVoice)) {
        voice = cleanVoice
      }
    }
    if (typeof patch.kokoroVoice === 'string' && KOKORO_VOICES.some((v) => v.name === patch.kokoroVoice)) {
      kokoroVoice = patch.kokoroVoice
    }
    if (typeof patch.kokoroSpeed === 'number' && Number.isFinite(patch.kokoroSpeed)) {
      kokoroSpeed = Number(Math.max(0.7, Math.min(1.4, patch.kokoroSpeed)).toFixed(2))
      if (!patch.preset) preset = 'custom'
    }
    if (typeof patch.pauseMs === 'number' && Number.isFinite(patch.pauseMs)) {
      pauseMs = Math.max(0, Math.min(300, Math.round(patch.pauseMs)))
      if (!patch.preset) preset = 'custom'
    }
    if (typeof patch.rate === 'number' && Number.isFinite(patch.rate)) {
      rate = Math.max(MIN_RATE_WPM, Math.min(MAX_RATE_WPM, Math.round(patch.rate)))
      if (!patch.preset) preset = 'custom'
    }
    if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
      volume = Number(Math.max(0.1, Math.min(1, patch.volume)).toFixed(2))
      if (!patch.preset) preset = 'custom'
    }
    if (typeof patch.pitchMod === 'number' && Number.isFinite(patch.pitchMod)) {
      pitchMod = Math.max(0, Math.min(40, Math.round(patch.pitchMod)))
      if (!patch.preset) preset = 'custom'
    }
    persist()
    return { ok: true, state: getState() }
  }

  function getState() {
    return {
      engine,
      enabled,
      voice,
      kokoroVoice,
      kokoroSpeed,
      pauseMs,
      kokoroReady: kokoroModels.found,
      kokoroDownloading: downloadingKokoro,
      kokoroError,
      kokoroVoices: KOKORO_VOICES,
      rate,
      volume,
      pitchMod,
      preset,
      speaking,
      supported: true,
      nativeSupported: process.platform === 'darwin' || Boolean(options.spawnImpl),
      voices: voices.slice(0, 30),
    }
  }

  return {
    speak,
    stop,
    shutdown,
    downloadKokoroModels,
    refreshVoices,
    updateConfig,
    getState,
  }
}

module.exports = {
  KOKORO_VOICES,
  TTS_PRESETS,
  detectKokoroModels,
  listMacOsVoices,
  pickDefaultPortugueseVoice,
  createTtsService,
}
