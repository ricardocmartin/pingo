export interface PingoDesktopState {
  expanded: boolean
  muted: boolean
  shortcut: string
  shortcutActive: boolean
}

export interface PingoShortcutResult extends PingoDesktopState {
  ok: boolean
  error?: string
}

export type PingoChatMode = 'ollama' | 'demo'
export type PingoResponseMode = 'fast' | 'default' | 'ultra'

export interface PingoChatConfig {
  mode: PingoChatMode
  endpoint: string
  model: string
  responseMode: PingoResponseMode
  contextTokens: number
  persistHistory: boolean
  timeoutMs: number
}

export interface PingoChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: number
}

export interface PingoChatMetrics {
  provider: PingoChatMode
  model: string
  responseMode?: PingoResponseMode
  ttftMs: number
  totalMs: number
  promptTokens: number | null
  completionTokens: number | null
  tokensPerSecond: number | null
  memoryMb: number
  contextTokensEstimate: number | null
  truncatedMessages: number
}

export interface PingoChatState {
  config: PingoChatConfig
  history: PingoChatMessage[]
  busy: boolean
  lastMetrics: PingoChatMetrics | null
}

export interface PingoChatHealth {
  ok: boolean
  reachable: boolean
  models: string[]
  modelInstalled: boolean
  code?: string
  message?: string
}

export interface PingoChatConfigUpdateResult {
  ok: boolean
  error?: string
  config: PingoChatConfig
}

export interface PingoChatSendPayload {
  text?: string
  retry?: boolean
}

export interface PingoChatSendResult {
  ok: boolean
  requestId?: string
  userMessage?: PingoChatMessage
  assistantMessageId?: string
  code?: string
  error?: string
}

export type PingoChatEvent =
  | { requestId: string; messageId: string; type: 'delta'; content: string }
  | { requestId: string; messageId: string; type: 'done'; metrics: PingoChatMetrics | null }
  | { requestId: string; messageId: string; type: 'error'; code: string; message: string }

declare global {
  interface Window {
    pingo?: {
      getState(): Promise<PingoDesktopState>
      setExpanded(expanded: boolean): Promise<PingoDesktopState>
      setMuted(muted: boolean): Promise<PingoDesktopState>
      setShortcut(shortcut: string): Promise<PingoShortcutResult>
      moveBy(dx: number, dy: number): Promise<void>
      resetPosition(): Promise<void>
      onStateChange(listener: (state: PingoDesktopState) => void): () => void
      chat: {
        getState(): Promise<PingoChatState>
        updateConfig(patch: Partial<PingoChatConfig>): Promise<PingoChatConfigUpdateResult>
        checkHealth(): Promise<PingoChatHealth>
        send(payload: PingoChatSendPayload): Promise<PingoChatSendResult>
        cancel(requestId?: string): Promise<{ ok: boolean; cancelled: boolean }>
        clearHistory(): Promise<{ ok: boolean }>
        onEvent(listener: (event: PingoChatEvent) => void): () => void
      }
    }
  }
}
