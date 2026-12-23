export interface PingoDesktopState {
  expanded: boolean
  chatMode: boolean
  muted: boolean
  soundsEnabled: boolean
  soundVolume: number
  shortcut: string
  shortcutActive: boolean
}

export interface PingoShortcutResult extends PingoDesktopState {
  ok: boolean
  error?: string
}

export type PingoChatMode = 'ollama' | 'demo'
export type PingoResponseMode = 'fast' | 'default' | 'ultra'
export type PingoThinkMode = 'auto' | 'on' | 'off'

export interface PingoChatConfig {
  mode: PingoChatMode
  endpoint: string
  allowLanEndpoint: boolean
  model: string
  responseMode: PingoResponseMode
  contextTokens: number
  persistHistory: boolean
  timeoutMs: number
  systemPrompt: string
  voicePrompt: string
  temperature: number | null
  topP: number | null
  repeatPenalty: number | null
  maxTokens: number | null
  thinkMode: PingoThinkMode
}

export interface PingoChatSource {
  kind: 'rag' | 'essential' | 'memory' | 'external'
  file: string
  section: string
}

export interface PingoChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: number
  sources?: PingoChatSource[]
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

export interface PingoConversationSummary {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messageCount: number
}

export interface PingoChatState {
  config: PingoChatConfig
  activeProfile: PingoProfileId
  activeConversationId: string
  conversations: PingoConversationSummary[]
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
  imageDataUrl?: string
  voiceMode?: boolean
}

export interface PingoChatSendResult {
  ok: boolean
  requestId?: string
  userMessage?: PingoChatMessage
  assistantMessageId?: string
  conversationTitle?: string
  code?: string
  error?: string
}

export type PingoChatEvent =
  | { requestId: string; messageId: string; type: 'delta'; content: string }
  | {
      requestId: string
      messageId: string
      type: 'tool_start'
      toolName: string
      isExternal: boolean
    }
  | {
      requestId: string
      messageId: string
      type: 'tool_confirm'
      confirmationId: string
      toolName: string
      args: Record<string, unknown>
      summary: string
    }
  | {
      requestId: string
      messageId: string
      type: 'tool_result'
      toolName: string
      ok: boolean
      error?: string
    }
  | {
      requestId: string
      messageId: string
      type: 'done'
      metrics: PingoChatMetrics | null
      sources?: PingoChatSource[]
      toolsUsed?: string[]
    }
  | { requestId: string; messageId: string; type: 'error'; code: string; message: string }

export interface PingoMcpToolState {
  name: string
  server: string
  group: 'system' | 'filesystem' | 'tasks' | 'external'
  label: string
  description: string
  risk: 'read' | 'write'
  requiresConfirmation: boolean
  requiresNetwork?: boolean
  enabled: boolean
}

export interface PingoAuditEntry {
  id: string
  timestamp: string
  toolName: string
  server: string
  decision: string
  status: string
  durationMs: number
  errorCode?: string
}

export interface PingoReminder {
  id: string
  title: string
  dueAt: number
  dueAtIso: string
  dueAtFormatted: string
  timezone: string
  status: string
  createdAt: number
}

export interface PingoCustomMcpTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface PingoCustomMcpServer {
  id: string
  name: string
  transport: 'stdio' | 'http'
  command: string
  args: string[]
  envKeys: string[]
  url: string
  authHeader: string
  authScheme: string
  hasAuthSecret: boolean
  enabled: boolean
  allowedTools: string[]
  confirmTools: string[]
  discoveredTools: PingoCustomMcpTool[]
  status: 'disconnected' | 'connected' | 'error'
  lastError: string | null
  logs: string[]
}

export interface PingoMcpState {
  tools: PingoMcpToolState[]
  audit: PingoAuditEntry[]
  hasAuthorizedFsRoot: boolean
  networkEnabled: boolean
  defaultCity: string
  customServers: PingoCustomMcpServer[]
  reminders: PingoReminder[]
}

export type PingoProfileId = 'personal' | 'work'

export interface PingoProfileConfig {
  rootDir: string | null
  essentialFiles: string[]
}

export interface PingoIndexStats {
  fileCount: number
  chunkCount: number
  vectorCount: number
  indexedEmbeddingModel: string | null
  lastIndexedAt: number | null
}

export interface PingoMemoryItem {
  id: string
  text: string
  source: string
  createdAt: number
  updatedAt: number
}

export interface PingoContextState {
  activeProfile: PingoProfileId
  embeddingModel: string
  profiles: Record<PingoProfileId, PingoProfileConfig>
  stats: PingoIndexStats
  indexedFiles: string[]
  memories: PingoMemoryItem[]
}

export interface PingoContextMutationResult {
  ok: boolean
  cancelled?: boolean
  error?: string
  warning?: string
  added?: number
  updated?: number
  removed?: number
  unchanged?: number
  embeddingUsed?: boolean
  state?: PingoContextState
}

export interface PingoTtsVoice {
  name: string
  locale: string
  label?: string
}

export interface PingoTtsState {
  engine: 'kokoro' | 'native'
  enabled: boolean
  voice: string
  kokoroVoice: string
  kokoroSpeed: number
  pauseMs: number
  kokoroReady: boolean
  kokoroDownloading: boolean
  kokoroError: string | null
  kokoroVoices: PingoTtsVoice[]
  rate: number
  volume: number
  pitchMod: number
  preset: 'natural' | 'calm' | 'lively' | 'custom'
  speaking: boolean
  supported: boolean
  nativeSupported: boolean
  voices: PingoTtsVoice[]
}

export interface PingoSttStatus {
  available: boolean
  binaryFound: boolean
  binaryPath: string
  modelPath: string
  modelFound: boolean
  downloading?: boolean
}

export interface PingoNaturalState {
  tts: PingoTtsState
  stt: PingoSttStatus
}

export interface PingoScreenshotResult {
  ok: boolean
  dataUrl?: string
  width?: number
  height?: number
  capturedAt?: string
  code?: string
  error?: string
}

declare global {
  interface Window {
    pingo?: {
      getState(): Promise<PingoDesktopState>
      setExpanded(expanded: boolean): Promise<PingoDesktopState>
      setChatMode(enabled: boolean): Promise<PingoDesktopState>
      setSettingsOpen(open: boolean): Promise<PingoDesktopState>
      setSoundPrefs(patch: { soundsEnabled?: boolean; soundVolume?: number }): Promise<PingoDesktopState>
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
        confirmTool(confirmationId: string, approved: boolean): Promise<{ ok: boolean; error?: string }>
        clearHistory(): Promise<{ ok: boolean; state?: PingoChatState }>
        createConversation(title?: string): Promise<{ ok: boolean; error?: string; state?: PingoChatState }>
        selectConversation(conversationId: string): Promise<{ ok: boolean; error?: string; state?: PingoChatState }>
        renameConversation(
          conversationId: string,
          title: string,
        ): Promise<{ ok: boolean; error?: string; state?: PingoChatState }>
        deleteConversation(conversationId: string): Promise<{ ok: boolean; error?: string; state?: PingoChatState }>
        onEvent(listener: (event: PingoChatEvent) => void): () => void
      }
      context: {
        getState(): Promise<PingoContextState>
        setProfile(profile: PingoProfileId): Promise<PingoContextMutationResult>
        pickDirectory(): Promise<PingoContextMutationResult>
        clearDirectory(): Promise<PingoContextMutationResult>
        setEmbeddingModel(model: string): Promise<PingoContextMutationResult>
        setEssentialFiles(files: string[]): Promise<PingoContextMutationResult>
        reindex(): Promise<PingoContextMutationResult>
        clearIndex(): Promise<PingoContextMutationResult>
        addMemory(text: string, source?: string): Promise<PingoContextMutationResult>
        updateMemory(id: string, text: string): Promise<PingoContextMutationResult>
        deleteMemory(id: string): Promise<PingoContextMutationResult>
        clearMemories(): Promise<PingoContextMutationResult>
      }
      mcp: {
        getState(): Promise<PingoMcpState>
        setToolEnabled(toolName: string, enabled: boolean): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        setNetworkEnabled(enabled: boolean): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        setDefaultCity(city: string): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        cancelReminder(id: string): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        addServer(input: Record<string, unknown>): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        removeServer(serverId: string): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        setServerEnabled(serverId: string, enabled: boolean): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        discoverServer(serverId: string): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        restartServer(serverId: string): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        setServerToolAllowed(
          serverId: string,
          toolName: string,
          allowed: boolean,
        ): Promise<{ ok: boolean; error?: string; state?: PingoMcpState }>
        importServersJson(
          rawJson: string,
        ): Promise<{ ok: boolean; imported?: string[]; warnings?: string[]; error?: string; state?: PingoMcpState }>
        exportServersJson(): Promise<{ ok: boolean; json: string }>
        onReminderFired(listener: (reminder: PingoReminder) => void): () => void
      }
      natural: {
        getState(): Promise<PingoNaturalState>
        updateTtsConfig(patch: {
          engine?: 'kokoro' | 'native'
          enabled?: boolean
          voice?: string
          kokoroVoice?: string
          kokoroSpeed?: number
          pauseMs?: number
          rate?: number
          volume?: number
          pitchMod?: number
          preset?: 'natural' | 'calm' | 'lively'
        }): Promise<{ ok: boolean; state?: PingoNaturalState }>
        refreshVoices(): Promise<{ ok: boolean; state?: PingoNaturalState }>
        downloadKokoroModels(): Promise<{ ok: boolean; error?: string; state?: PingoNaturalState }>
        speak(text: string): Promise<{ ok: boolean; skipped?: boolean }>
        stopSpeaking(): Promise<{ ok: boolean }>
        onSpeakingChange(listener: (speaking: boolean) => void): () => void
        onAudioChunk(listener: (chunk: { wavBase64: string; volume: number; pauseMs?: number }) => void): () => void
        beginMicSession(): Promise<{ ok: boolean; code?: string; error?: string }>
        endMicSession(): Promise<{ ok: boolean }>
        updateSttConfig(patch: { whisperBinaryPath?: string; whisperModelPath?: string }): Promise<{ ok: boolean; state?: PingoNaturalState }>
        pickSttModel(): Promise<{ ok: boolean; cancelled?: boolean; state?: PingoNaturalState }>
        downloadSttModel(preset: 'base' | 'small'): Promise<{ ok: boolean; error?: string; state?: PingoNaturalState }>
        openMacOsPrivacy(section: 'screen' | 'microphone' | 'voices'): Promise<{ ok: boolean; error?: string }>
        transcribeWav(audioBase64: string): Promise<{ ok: boolean; text?: string; code?: string; error?: string }>
        cancelStt(): Promise<{ ok: boolean }>
        captureScreenshot(): Promise<PingoScreenshotResult>
      }
    }
  }
}
