/**
 * Reprodutor FIFO gapless cross-platform (macOS/Windows/Linux) de chunks WAV via Web Audio API.
 * Pré-decodifica e agenda os chunks no relógio do AudioContext para eliminar engasgos entre frases.
 */
export function createWavQueuePlayer(options?: { onSpeakingChange?: (speaking: boolean) => void }) {
  const onSpeakingChange = options?.onSpeakingChange || (() => {})
  let ctx: AudioContext | null = null
  let gainNode: GainNode | null = null
  const activeSources = new Set<AudioBufferSourceNode>()
  let decodeChain: Promise<void> = Promise.resolve()
  let nextStartTime = 0
  let playing = false
  let volume = 0.88
  let pauseMs = 60
  let muted = false
  let generation = 0

  function setPlaying(next: boolean) {
    if (playing === next) return
    playing = next
    onSpeakingChange(playing)
  }

  function ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    if (!ctx) {
      ctx = new Ctor()
      gainNode = ctx.createGain()
      gainNode.gain.value = muted ? 0 : volume
      gainNode.connect(ctx.destination)
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }
    return ctx
  }

  function base64ToArrayBuffer(b64: string): ArrayBuffer {
    const binary = atob(b64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes.buffer
  }

  async function scheduleChunk(wavBase64: string, myGen: number) {
    if (myGen !== generation || muted) return
    const audioCtx = ensureContext()
    if (!audioCtx || !gainNode) return

    try {
      const arrayBuf = base64ToArrayBuffer(wavBase64)
      const audioBuffer = await audioCtx.decodeAudioData(arrayBuf)
      if (myGen !== generation || muted) return

      const source = audioCtx.createBufferSource()
      source.buffer = audioBuffer
      source.connect(gainNode)

      const now = audioCtx.currentTime
      const gapSec = Math.max(0, Math.min(0.4, pauseMs / 1000))
      const startAt = nextStartTime > now + 0.01 ? nextStartTime + gapSec : now + 0.015
      nextStartTime = startAt + audioBuffer.duration

      activeSources.add(source)
      setPlaying(true)

      source.onended = () => {
        activeSources.delete(source)
        if (activeSources.size === 0 && myGen === generation) {
          setPlaying(false)
        }
      }

      source.start(startAt)
    } catch {
      if (activeSources.size === 0 && myGen === generation) {
        setPlaying(false)
      }
    }
  }

  return {
    enqueue(wavBase64: string) {
      if (muted || !wavBase64) return
      const myGen = generation
      decodeChain = decodeChain.then(() => scheduleChunk(wavBase64, myGen))
    },
    setVolume(nextVol: number) {
      volume = Math.max(0.05, Math.min(1, Number.isFinite(nextVol) ? nextVol : 0.88))
      if (gainNode && !muted) {
        gainNode.gain.value = volume
      }
    },
    setPauseMs(nextPauseMs: number) {
      pauseMs = Math.max(0, Math.min(300, Number.isFinite(nextPauseMs) ? Math.round(nextPauseMs) : 60))
    },
    setMuted(nextMuted: boolean) {
      muted = Boolean(nextMuted)
      if (muted) {
        this.stop()
      } else if (gainNode) {
        gainNode.gain.value = volume
      }
    },
    stop() {
      generation += 1
      nextStartTime = 0
      decodeChain = Promise.resolve()
      for (const src of activeSources) {
        try {
          src.onended = null
          src.stop()
        } catch {
          // ignora
        }
      }
      activeSources.clear()
      setPlaying(false)
    },
  }
}
