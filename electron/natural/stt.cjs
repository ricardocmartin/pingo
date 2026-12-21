const crypto = require('node:crypto')
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const MAX_AUDIO_BASE64_BYTES = 10 * 1024 * 1024
const STT_TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 300_000

const WHISPER_MODEL_URLS = Object.freeze({
  base: {
    filename: 'ggml-base.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    sizeLabel: '~142 MB',
  },
  small: {
    filename: 'ggml-small.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    sizeLabel: '~466 MB',
  },
})

const DEFAULT_WHISPER_CANDIDATES = [
  '/opt/homebrew/bin/whisper-cli',
  '/usr/local/bin/whisper-cli',
  '/opt/homebrew/bin/whisper-cpp',
  '/usr/local/bin/whisper-cpp',
]

function detectWhisperBinary(customPath) {
  const candidates = []
  if (typeof customPath === 'string' && customPath.trim()) {
    candidates.push(customPath.trim())
  }
  candidates.push(...DEFAULT_WHISPER_CANDIDATES)
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      // continua procurando
    }
  }
  return null
}

function detectWhisperModel(modelsDir) {
  const dirs = [
    modelsDir,
    path.join(os.homedir(), '.cache', 'whisper'),
    '/opt/homebrew/share/whisper-cpp',
    '/usr/local/share/whisper-cpp',
  ].filter(Boolean)

  for (const dir of dirs) {
    try {
      const entries = fs.readdirSync(dir)
      const preferred = entries.find((f) => /^ggml-(small|base|medium|turbo).*\.bin$/i.test(f))
      const anyBin = preferred || entries.find((f) => f.toLowerCase().endsWith('.bin'))
      if (anyBin) return path.join(dir, anyBin)
    } catch {
      // ignora pasta inexistente
    }
  }
  return ''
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

function createSttService(options = {}) {
  const execFileImpl = options.execFileImpl || execFile
  const configFilePath = options.configFilePath || null
  const modelsDir = options.modelsDir || (configFilePath ? path.join(path.dirname(configFilePath), 'models') : null)
  const saved = loadJsonSafe(configFilePath).stt || {}

  let whisperBinaryPath =
    typeof options.whisperBinaryPath === 'string'
      ? options.whisperBinaryPath
      : typeof saved.whisperBinaryPath === 'string'
        ? saved.whisperBinaryPath
        : ''
  let whisperModelPath =
    typeof options.whisperModelPath === 'string'
      ? options.whisperModelPath
      : typeof saved.whisperModelPath === 'string'
        ? saved.whisperModelPath
        : ''

  if (!whisperModelPath && !options.execFileImpl) {
    whisperModelPath = detectWhisperModel(modelsDir)
  }

  let downloading = false

  function persist() {
    saveJsonSection(configFilePath, 'stt', { whisperBinaryPath, whisperModelPath })
  }

  function getStatus() {
    const detectedBin = options.execFileImpl
      ? whisperBinaryPath || '/usr/local/bin/whisper-cli'
      : detectWhisperBinary(whisperBinaryPath)
    const modelOk = Boolean(whisperModelPath && (options.execFileImpl || fs.existsSync(whisperModelPath)))
    return {
      available: Boolean(detectedBin && modelOk),
      binaryFound: Boolean(detectedBin),
      binaryPath: detectedBin || whisperBinaryPath || '',
      modelPath: whisperModelPath || '',
      modelFound: modelOk,
      downloading,
    }
  }

  function updateConfig(patch) {
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'Configuração de STT inválida.' }
    if (typeof patch.whisperBinaryPath === 'string') {
      whisperBinaryPath = patch.whisperBinaryPath.trim().slice(0, 300)
    }
    if (typeof patch.whisperModelPath === 'string') {
      whisperModelPath = patch.whisperModelPath.trim().slice(0, 300)
    }
    persist()
    return { ok: true, status: getStatus() }
  }

  function downloadModel(preset = 'base') {
    return new Promise((resolve) => {
      if (downloading) {
        resolve({ ok: false, error: 'Já existe um download de modelo em andamento.' })
        return
      }
      const spec = WHISPER_MODEL_URLS[preset]
      if (!spec) {
        resolve({ ok: false, error: 'Modelo inválido. Use "base" ou "small".' })
        return
      }
      if (!modelsDir) {
        resolve({ ok: false, error: 'Pasta de modelos indisponível.' })
        return
      }
      fs.mkdirSync(modelsDir, { recursive: true })
      const destPath = path.join(modelsDir, spec.filename)
      const partPath = `${destPath}.part`
      downloading = true

      // Usa /usr/bin/curl no macOS para respeitar o Keychain do sistema (TLS estrito, sem -k)
      const curlBin = process.platform === 'darwin' ? '/usr/bin/curl' : 'curl'
      execFileImpl(
        curlBin,
        ['-fSL', '--max-time', String(Math.floor(DOWNLOAD_TIMEOUT_MS / 1000)), '-o', partPath, '--', spec.url],
        { timeout: DOWNLOAD_TIMEOUT_MS + 5000 },
        (err) => {
          downloading = false
          if (err) {
            try {
              fs.unlinkSync(partPath)
            } catch {
              // ignora
            }
            resolve({
              ok: false,
              error: `Não foi possível baixar ${spec.filename}. Verifique sua conexão e tente novamente.`,
              status: getStatus(),
            })
            return
          }
          try {
            fs.renameSync(partPath, destPath)
            whisperModelPath = destPath
            persist()
            resolve({ ok: true, modelPath: destPath, status: getStatus() })
          } catch {
            resolve({ ok: false, error: 'Erro ao salvar o modelo baixado.', status: getStatus() })
          }
        },
      )
    })
  }

  function transcribeWavBase64(audioBase64, signal) {
    return new Promise((resolve) => {
      if (typeof audioBase64 !== 'string' || !audioBase64.trim()) {
        resolve({ ok: false, code: 'INVALID_AUDIO', error: 'Áudio vazio.' })
        return
      }
      if (audioBase64.length > MAX_AUDIO_BASE64_BYTES) {
        resolve({ ok: false, code: 'AUDIO_TOO_LARGE', error: 'Gravação excede o tamanho máximo permitido.' })
        return
      }

      const status = getStatus()
      if (!status.binaryFound) {
        resolve({
          ok: false,
          code: 'STT_NOT_INSTALLED',
          error:
            'Whisper.cpp (whisper-cli) não encontrado neste Mac. Instale com "brew install whisper-cpp" e baixe o modelo nas configurações.',
        })
        return
      }
      if (!status.modelFound) {
        resolve({
          ok: false,
          code: 'STT_MODEL_MISSING',
          error: 'Nenhum modelo Whisper (.bin) configurado. Clique em "Configurar ditado" para baixar com 1 clique.',
        })
        return
      }

      const tempWav = path.join(os.tmpdir(), `pingo-ptt-${crypto.randomUUID()}.wav`)
      try {
        const buffer = Buffer.from(audioBase64, 'base64')
        fs.writeFileSync(tempWav, buffer, { mode: 0o600 })
      } catch {
        resolve({ ok: false, code: 'IO_ERROR', error: 'Não foi possível preparar o áudio temporário.' })
        return
      }

      const cleanup = () => {
        try {
          fs.unlinkSync(tempWav)
        } catch {
          // ignora
        }
      }

      const child = execFileImpl(
        status.binaryPath,
        ['-m', status.modelPath, '-l', 'pt', '-nt', '-f', tempWav],
        { encoding: 'utf8', timeout: STT_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
        (err, stdout) => {
          cleanup()
          if (signal?.aborted) {
            resolve({ ok: false, code: 'ABORTED', error: 'Transcrição cancelada.' })
            return
          }
          if (err) {
            const isTimeout = err.killed || err.code === 'ETIMEDOUT'
            resolve({
              ok: false,
              code: isTimeout ? 'TIMEOUT' : 'STT_ERROR',
              error: isTimeout
                ? 'Tempo esgotado na transcrição local.'
                : 'Falha ao transcrever o áudio localmente.',
            })
            return
          }
          const text = String(stdout || '')
            .replace(/\[[^\]]*\]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
          if (!text) {
            resolve({ ok: false, code: 'EMPTY_TRANSCRIPT', error: 'Não detectei fala no áudio gravado.' })
            return
          }
          resolve({ ok: true, text })
        },
      )

      if (signal && child && typeof child.kill === 'function') {
        const onAbort = () => {
          try {
            child.kill('SIGTERM')
          } catch {
            // ignora
          }
        }
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      }
    })
  }

  return {
    getStatus,
    updateConfig,
    downloadModel,
    transcribeWavBase64,
  }
}

module.exports = {
  WHISPER_MODEL_URLS,
  detectWhisperBinary,
  detectWhisperModel,
  createSttService,
}
