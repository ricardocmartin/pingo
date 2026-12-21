export type FeedbackSoundKind = 'send' | 'receive' | 'notify' | 'error'

export interface SoundOptions {
  muted: boolean
  enabled: boolean
  volume: number
}

let sharedAudioContext: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!sharedAudioContext) {
    sharedAudioContext = new Ctor()
  }
  if (sharedAudioContext.state === 'suspended') {
    void sharedAudioContext.resume().catch(() => {})
  }
  return sharedAudioContext
}

function scheduleTone(
  ctx: AudioContext,
  startOffsetSec: number,
  freqStart: number,
  freqEnd: number,
  durationSec: number,
  peakGain: number,
  type: OscillatorType = 'sine',
) {
  const now = ctx.currentTime + startOffsetSec
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freqStart, now)
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(freqEnd, now + durationSec)
  }
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.linearRampToValueAtTime(peakGain, now + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + durationSec + 0.02)
}

export function playFeedbackSound(kind: FeedbackSoundKind, options: SoundOptions): boolean {
  if (options.muted || !options.enabled) return false
  const clampedVol = Math.max(0, Math.min(1, Number.isFinite(options.volume) ? options.volume : 0))
  if (clampedVol <= 0.01) return false

  const ctx = getAudioContext()
  if (!ctx) return false

  const baseGain = clampedVol * 0.14
  try {
    if (kind === 'send') {
      scheduleTone(ctx, 0, 440, 580, 0.065, baseGain, 'sine')
    } else if (kind === 'receive') {
      scheduleTone(ctx, 0, 523.25, 523.25, 0.08, baseGain * 0.9, 'sine')
      scheduleTone(ctx, 0.075, 659.25, 659.25, 0.11, baseGain, 'sine')
    } else if (kind === 'notify') {
      scheduleTone(ctx, 0, 587.33, 587.33, 0.09, baseGain, 'triangle')
      scheduleTone(ctx, 0.11, 783.99, 783.99, 0.13, baseGain * 1.05, 'triangle')
    } else if (kind === 'error') {
      scheduleTone(ctx, 0, 290, 210, 0.14, baseGain * 0.9, 'triangle')
    }
    return true
  } catch {
    return false
  }
}
