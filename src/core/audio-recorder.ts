const TARGET_SAMPLE_RATE = 16000
const DEFAULT_MAX_DURATION_MS = 30_000

function downsampleBuffer(samples: Float32Array, inputRate: number, targetRate: number): Float32Array {
  if (inputRate <= targetRate) return samples
  const ratio = inputRate / targetRate
  const newLength = Math.round(samples.length / ratio)
  const result = new Float32Array(newLength)
  let offsetResult = 0
  let offsetBuffer = 0
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(samples.length, Math.round((offsetResult + 1) * ratio))
    let sum = 0
    let count = 0
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      sum += samples[i]
      count += 1
    }
    result[offsetResult] = count > 0 ? sum / count : 0
    offsetResult += 1
    offsetBuffer = nextOffsetBuffer
  }
  return result
}

function encodeWav16kMono(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM
  view.setUint16(20, 1, true) // linear PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, samples.length * 2, true)

  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
    offset += 2
  }
  return buffer
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export interface PushToTalkSession {
  stop(): Promise<string>
  cancel(): void
}

export async function startPushToTalkRecording(options?: {
  maxDurationMs?: number
  onTimeout?: (wavBase64: string) => void
}): Promise<PushToTalkSession> {
  const maxDurationMs = options?.maxDurationMs ?? DEFAULT_MAX_DURATION_MS
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
  const audioCtx = new AudioContext()
  const source = audioCtx.createMediaStreamSource(stream)
  const processor = audioCtx.createScriptProcessor(4096, 1, 1)
  const chunks: Float32Array[] = []
  let closed = false
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  processor.onaudioprocess = (event) => {
    if (closed) return
    const input = event.inputBuffer.getChannelData(0)
    chunks.push(new Float32Array(input))
  }

  source.connect(processor)
  processor.connect(audioCtx.destination)

  const cleanup = () => {
    if (closed) return
    closed = true
    if (timeoutId) {
      clearTimeout(timeoutId)
      timeoutId = undefined
    }
    try {
      processor.disconnect()
      source.disconnect()
    } catch {
      // ignora
    }
    for (const track of stream.getTracks()) {
      track.stop()
    }
    void audioCtx.close().catch(() => {})
  }

  const finalizeWavBase64 = (): string => {
    const sampleRate = audioCtx.sampleRate || 48000
    cleanup()
    const totalLength = chunks.reduce((acc, c) => acc + c.length, 0)
    const merged = new Float32Array(totalLength)
    let offset = 0
    for (const c of chunks) {
      merged.set(c, offset)
      offset += c.length
    }
    const downsampled = downsampleBuffer(merged, sampleRate, TARGET_SAMPLE_RATE)
    const wav = encodeWav16kMono(downsampled, TARGET_SAMPLE_RATE)
    return arrayBufferToBase64(wav)
  }

  timeoutId = setTimeout(() => {
    if (closed) return
    const wavBase64 = finalizeWavBase64()
    options?.onTimeout?.(wavBase64)
  }, maxDurationMs)

  return {
    async stop() {
      return finalizeWavBase64()
    },
    cancel() {
      cleanup()
    },
  }
}
