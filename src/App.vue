<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Mascot from './components/Mascot.vue'
import { mockReply } from './core/mock-reply'
import { renderMarkdown } from './core/markdown'
import { playFeedbackSound, type FeedbackSoundKind } from './core/sound-effects'
import type {
  PingoChatConfig,
  PingoChatEvent,
  PingoChatHealth,
  PingoChatMetrics,
  PingoChatMode,
  PingoChatSource,
  PingoChatState,
  PingoContextState,
  PingoConversationSummary,
  PingoDesktopState,
  PingoMcpState,
  PingoProfileId,
  PingoReminder,
} from './env'

type UiMessage = {
  id: string
  role: 'assistant' | 'user'
  text: string
  greeting?: boolean
  sources?: PingoChatSource[]
  toolsUsed?: string[]
}
type Mood = 'idle' | 'thinking' | 'happy' | 'error'
type SettingsTab = 'llm' | 'context' | 'tools'
type PendingToolConfirm = {
  confirmationId: string
  toolName: string
  args: Record<string, unknown>
  summary: string
}

const DRAG_THRESHOLD_PX = 5

const DEFAULT_CONFIG: PingoChatConfig = {
  mode: 'demo',
  endpoint: 'http://127.0.0.1:11434',
  model: 'gemma4:e4b-mlx',
  responseMode: 'default',
  contextTokens: 4096,
  persistHistory: false,
  timeoutMs: 60000,
}

const GREETING_MESSAGE: UiMessage = {
  id: 'greeting',
  role: 'assistant',
  text: 'Oi! Eu sou o Pingo. Como posso ajudar você hoje?',
  greeting: true,
}

const hasNativeBridge = typeof window !== 'undefined' && Boolean(window.pingo?.chat)

const expanded = ref(true)
const chatMode = ref(false)
const muted = ref(false)
const soundsEnabled = ref(true)
const soundVolume = ref(0.55)
const showSettings = ref(false)
const settingsTab = ref<SettingsTab>('llm')
const draft = ref('')
const mood = ref<Mood>('idle')
const busy = ref(false)
const error = ref('')
const errorCode = ref('')
const canRetry = ref(false)
const announcement = ref('')
const dragging = ref(false)
const messages = ref<UiMessage[]>([{ ...GREETING_MESSAGE }])
const conversations = ref<PingoConversationSummary[]>([])
const activeConversationId = ref('')
const renamingConvId = ref<string | null>(null)
const renamingConvTitle = ref('')

const chatConfig = ref<PingoChatConfig>({ ...DEFAULT_CONFIG })
const settingsDraft = ref<PingoChatConfig>({ ...DEFAULT_CONFIG })
const settingsError = ref('')
const settingsSaved = ref('')
const health = ref<PingoChatHealth | null>(null)
const checkingHealth = ref(false)
const lastMetrics = ref<PingoChatMetrics | null>(null)
const activeRequestId = ref<string | null>(null)
const streamingMessageId = ref<string | null>(null)

const contextState = ref<PingoContextState>({
  activeProfile: 'personal',
  embeddingModel: 'embeddinggemma',
  profiles: {
    personal: { rootDir: null, essentialFiles: [] },
    work: { rootDir: null, essentialFiles: [] },
  },
  stats: { fileCount: 0, chunkCount: 0, vectorCount: 0, indexedEmbeddingModel: null, lastIndexedAt: null },
  indexedFiles: [],
  memories: [],
})
const embeddingModelDraft = ref('embeddinggemma')
const indexing = ref(false)
const contextFeedback = ref('')
const contextError = ref('')
const newMemoryDraft = ref('')
const editingMemoryId = ref<string | null>(null)
const editingMemoryText = ref('')
const pendingMemoryDraft = ref<string | null>(null)
const pendingToolConfirm = ref<PendingToolConfirm | null>(null)
const activeToolNotice = ref('')
const firedReminderNotice = ref<PingoReminder | null>(null)
const mcpState = ref<PingoMcpState>({
  tools: [],
  audit: [],
  hasAuthorizedFsRoot: false,
  networkEnabled: false,
  defaultCity: '',
  customServers: [],
  reminders: [],
})
const defaultCityDraft = ref('')
const toolsFeedback = ref('')
const toolsError = ref('')
const newServerName = ref('')
const newServerTransport = ref<'stdio' | 'http'>('stdio')
const newServerCommand = ref('')
const newServerArgs = ref('')
const newServerUrl = ref('')
const newServerToken = ref('')
const showImportExport = ref(false)
const importExportJson = ref('')
const discoveringServerId = ref<string | null>(null)

const history = ref<HTMLElement>()
const composer = ref<HTMLInputElement | HTMLTextAreaElement>()
const mascotButton = ref<HTMLButtonElement>()

let localSequence = 1
let replyTimer: ReturnType<typeof setTimeout> | undefined
let moodTimer: ReturnType<typeof setTimeout> | undefined
let unsubscribeState: (() => void) | undefined
let unsubscribeChat: (() => void) | undefined
let unsubscribeReminder: (() => void) | undefined

let activePointerId: number | null = null
let startScreenX = 0
let startScreenY = 0
let lastScreenX = 0
let lastScreenY = 0
let didDrag = false
let suppressNextClick = false
let pendingDx = 0
let pendingDy = 0
let dragFrameId: number | undefined

const mascotAriaLabel = computed(() => {
  const action = expanded.value ? 'Recolher Pingo' : 'Abrir Pingo'
  return muted.value ? `${action} (modo silencioso ativo)` : action
})

const statusKind = computed<'ok' | 'warn' | 'muted'>(() => {
  if (muted.value) return 'muted'
  if (chatConfig.value.mode === 'demo') return 'warn'
  if (checkingHealth.value) return 'warn'
  if (health.value && health.value.ok) return 'ok'
  return 'warn'
})

const statusText = computed(() => {
  const suffix = muted.value ? ' · silencioso' : ''
  if (chatConfig.value.mode === 'demo') {
    return `Modo demonstração · local${suffix}`
  }
  if (checkingHealth.value) {
    return `Ollama local · verificando…${suffix}`
  }
  if (health.value && !health.value.ok) {
    if (health.value.code === 'MODEL_NOT_FOUND') {
      return `Modelo ausente · ${chatConfig.value.model}${suffix}`
    }
    return `Ollama indisponível${suffix}`
  }
  const profileSuffix = chatConfig.value.responseMode !== 'default' ? ` · ${chatConfig.value.responseMode}` : ''
  const activeProfileLabel = contextState.value.activeProfile === 'work' ? 'Profissional' : 'Pessoal'
  const hasActiveContext =
    Boolean(contextState.value.profiles[contextState.value.activeProfile].rootDir) ||
    contextState.value.memories.length > 0
  const contextSuffix = hasActiveContext ? ` · ${activeProfileLabel}` : ''
  return `Ollama local · ${chatConfig.value.model}${profileSuffix}${contextSuffix}${suffix}`
})

const activeProfileConfig = computed(
  () => contextState.value.profiles[contextState.value.activeProfile],
)

const responseModeHint = computed(() => {
  if (settingsDraft.value.responseMode === 'fast') {
    return 'Sem raciocínio interno, respostas mais curtas e menor latência.'
  }
  if (settingsDraft.value.responseMode === 'ultra') {
    return 'Ativa raciocínio interno (think) quando suportado; mais profundo e mais lento.'
  }
  return 'Sem raciocínio interno; equilíbrio entre velocidade e qualidade.'
})

const footerText = computed(() => {
  if (chatConfig.value.mode === 'demo') {
    return 'Modo demonstração · nenhum dado é enviado à internet.'
  }
  if (mcpState.value.networkEnabled) {
    return `LLM local (${chatConfig.value.endpoint}) · consultas externas opt-in ativas.`
  }
  return `LLM local (${chatConfig.value.endpoint}) · sem envio externo.`
})

const installedModels = computed(() => health.value?.models ?? [])

const formattedMetrics = computed(() => {
  const m = lastMetrics.value
  if (!m) return ''
  const parts = [`TTFT ${m.ttftMs} ms`, `total ${(m.totalMs / 1000).toFixed(2)} s`]
  if (m.tokensPerSecond !== null) parts.push(`${m.tokensPerSecond} tok/s`)
  parts.push(`${m.memoryMb} MB`)
  return parts.join(' · ')
})

function announce(message: string) {
  announcement.value = ''
  void nextTick(() => {
    announcement.value = message
  })
}

function clearMoodTimer() {
  if (moodTimer) {
    clearTimeout(moodTimer)
    moodTimer = undefined
  }
}

function scheduleIdleMood() {
  clearMoodTimer()
  moodTimer = setTimeout(() => {
    moodTimer = undefined
    if (!busy.value && mood.value === 'happy') {
      mood.value = 'idle'
    }
  }, 1800)
}

function scrollToEnd() {
  void nextTick(() => {
    if (history.value) history.value.scrollTop = history.value.scrollHeight
  })
}

function syncSettingsDraft() {
  settingsDraft.value = { ...chatConfig.value }
  embeddingModelDraft.value = contextState.value.embeddingModel
  settingsError.value = ''
  settingsSaved.value = ''
  contextError.value = ''
  contextFeedback.value = ''
}

function applyContextState(next?: PingoContextState) {
  if (!next) return
  contextState.value = next
  embeddingModelDraft.value = next.embeddingModel
}

async function refreshMcpState() {
  if (!window.pingo?.mcp) return
  try {
    const next = await window.pingo.mcp.getState()
    mcpState.value = next
    defaultCityDraft.value = next.defaultCity || ''
  } catch {
    // mantém estado atual
  }
}

async function toggleNetworkOptIn(enabled: boolean) {
  if (!window.pingo?.mcp) return
  toolsFeedback.value = ''
  const res = await window.pingo.mcp.setNetworkEnabled(enabled)
  if (res.ok && res.state) {
    mcpState.value = res.state
    if (enabled) {
      const externalTools = res.state.tools.filter((t) => t.requiresNetwork)
      if (externalTools.length > 0 && externalTools.every((t) => !t.enabled)) {
        for (const t of externalTools) {
          const tRes = await window.pingo.mcp.setToolEnabled(t.name, true)
          if (tRes.ok && tRes.state) mcpState.value = tRes.state
        }
      }
    }
    toolsFeedback.value = enabled
      ? 'Consultas externas ativadas (salvo automaticamente).'
      : 'Consultas externas desativadas (salvo automaticamente).'
    announce(toolsFeedback.value)
  }
}

async function saveDefaultCity() {
  if (!window.pingo?.mcp) return
  toolsFeedback.value = ''
  toolsError.value = ''
  const res = await window.pingo.mcp.setDefaultCity(defaultCityDraft.value)
  if (res.ok && res.state) {
    mcpState.value = res.state
    defaultCityDraft.value = res.state.defaultCity
    toolsFeedback.value = res.state.defaultCity
      ? `Cidade padrão salva: ${res.state.defaultCity}.`
      : 'Cidade padrão removida.'
  }
}

async function addCustomMcpServer() {
  if (!window.pingo?.mcp) return
  toolsFeedback.value = ''
  toolsError.value = ''
  const payload =
    newServerTransport.value === 'stdio'
      ? {
          name: newServerName.value,
          transport: 'stdio',
          command: newServerCommand.value,
          args: newServerArgs.value
            .trim()
            .split(/\s+/)
            .filter(Boolean),
        }
      : {
          name: newServerName.value,
          transport: 'http',
          url: newServerUrl.value,
          authToken: newServerToken.value,
        }
  const res = await window.pingo.mcp.addServer(payload)
  if (res.state) mcpState.value = res.state
  if (!res.ok) {
    toolsError.value = res.error || 'Não consegui cadastrar o servidor MCP.'
    return
  }
  newServerName.value = ''
  newServerCommand.value = ''
  newServerArgs.value = ''
  newServerUrl.value = ''
  newServerToken.value = ''
  toolsFeedback.value = 'Servidor cadastrado (desativado por padrão). Ative e teste a conexão.'
}

async function toggleCustomServer(serverId: string, enabled: boolean) {
  if (!window.pingo?.mcp) return
  toolsFeedback.value = ''
  toolsError.value = ''
  const res = await window.pingo.mcp.setServerEnabled(serverId, enabled)
  if (res.state) mcpState.value = res.state
  if (!res.ok) toolsError.value = res.error || 'Erro ao alterar estado do servidor.'
}

async function discoverCustomServerTools(serverId: string) {
  if (!window.pingo?.mcp || discoveringServerId.value) return
  discoveringServerId.value = serverId
  toolsFeedback.value = ''
  toolsError.value = ''
  try {
    const res = await window.pingo.mcp.discoverServer(serverId)
    if (res.state) mcpState.value = res.state
    if (!res.ok) {
      toolsError.value = res.error || 'Falha ao conectar/descobrir ferramentas.'
    } else {
      toolsFeedback.value = 'Conexão OK e ferramentas atualizadas.'
    }
  } finally {
    discoveringServerId.value = null
  }
}

async function restartCustomServer(serverId: string) {
  if (!window.pingo?.mcp || discoveringServerId.value) return
  discoveringServerId.value = serverId
  toolsFeedback.value = ''
  toolsError.value = ''
  try {
    const res = await window.pingo.mcp.restartServer(serverId)
    if (res.state) mcpState.value = res.state
    if (!res.ok) toolsError.value = res.error || 'Falha ao reiniciar servidor.'
    else toolsFeedback.value = 'Servidor reiniciado.'
  } finally {
    discoveringServerId.value = null
  }
}

async function removeCustomServer(serverId: string) {
  if (!window.pingo?.mcp) return
  toolsFeedback.value = ''
  toolsError.value = ''
  const res = await window.pingo.mcp.removeServer(serverId)
  if (res.state) mcpState.value = res.state
  if (res.ok) toolsFeedback.value = 'Servidor e segredos removidos.'
}

async function toggleCustomServerTool(serverId: string, toolName: string, allowed: boolean) {
  if (!window.pingo?.mcp) return
  const res = await window.pingo.mcp.setServerToolAllowed(serverId, toolName, allowed)
  if (res.state) mcpState.value = res.state
}

async function runImportServers() {
  if (!window.pingo?.mcp) return
  toolsFeedback.value = ''
  toolsError.value = ''
  const res = await window.pingo.mcp.importServersJson(importExportJson.value)
  if (res.state) mcpState.value = res.state
  if (!res.ok) {
    toolsError.value = res.error || 'Falha ao importar JSON.'
    return
  }
  const warnText = res.warnings && res.warnings.length > 0 ? ` Avisos: ${res.warnings.join(' | ')}` : ''
  toolsFeedback.value = `Importados ${res.imported?.length ?? 0} servidor(es) (desativados por padrão).${warnText}`
}

async function runExportServers() {
  if (!window.pingo?.mcp) return
  const res = await window.pingo.mcp.exportServersJson()
  if (res.ok) {
    importExportJson.value = res.json
    showImportExport.value = true
    toolsFeedback.value = 'JSON exportado sem segredos (placeholders aplicados).'
  }
}

async function toggleMcpTool(toolName: string, enabled: boolean) {
  if (!window.pingo?.mcp) return
  const res = await window.pingo.mcp.setToolEnabled(toolName, enabled)
  if (res.ok && res.state) {
    mcpState.value = res.state
    const label = res.state.tools.find((t) => t.name === toolName)?.label || toolName
    toolsFeedback.value = `${label}: ${enabled ? 'ativado' : 'desativado'} (salvo).`
  }
}

async function cancelPendingReminder(id: string) {
  if (!window.pingo?.mcp) return
  const res = await window.pingo.mcp.cancelReminder(id)
  if (res.ok && res.state) {
    mcpState.value = res.state
    announce('Lembrete cancelado.')
  }
}

async function respondToolConfirmation(approved: boolean) {
  if (!window.pingo?.chat || !pendingToolConfirm.value) return
  const confId = pendingToolConfirm.value.confirmationId
  pendingToolConfirm.value = null
  await window.pingo.chat.confirmTool(confId, approved)
  announce(approved ? 'Ação aprovada.' : 'Ação recusada.')
}

async function selectProfile(profile: PingoProfileId) {
  if (!window.pingo?.context || profile === contextState.value.activeProfile) return
  contextError.value = ''
  contextFeedback.value = ''
  const res = await window.pingo.context.setProfile(profile)
  if (!res.ok) {
    contextError.value = res.error || 'Não consegui trocar o perfil.'
    return
  }
  applyContextState(res.state)
  if (window.pingo?.chat) {
    applyChatState(await window.pingo.chat.getState())
  } else {
    messages.value = [{ ...GREETING_MESSAGE }]
  }
  lastMetrics.value = null
  pendingMemoryDraft.value = null
  const label = profile === 'work' ? 'Profissional' : 'Pessoal'
  contextFeedback.value = `Perfil alterado para ${label}.`
  announce(`Perfil ${label} ativado.`)
}

async function pickContextDirectory() {
  if (!window.pingo?.context) return
  contextError.value = ''
  contextFeedback.value = ''
  const res = await window.pingo.context.pickDirectory()
  if (res.cancelled) return
  if (!res.ok) {
    contextError.value = res.error || 'Não consegui autorizar a pasta.'
    return
  }
  applyContextState(res.state)
  contextFeedback.value = 'Pasta autorizada. Clique em Reindexar para indexar os arquivos Markdown.'
}

async function clearContextDirectory() {
  if (!window.pingo?.context) return
  contextError.value = ''
  const res = await window.pingo.context.clearDirectory()
  if (res.ok) {
    applyContextState(res.state)
    contextFeedback.value = 'Autorização da pasta removida e índice limpo.'
  }
}

async function saveEmbeddingModel() {
  if (!window.pingo?.context) return
  contextError.value = ''
  contextFeedback.value = ''
  const res = await window.pingo.context.setEmbeddingModel(embeddingModelDraft.value)
  if (!res.ok) {
    contextError.value = res.error || 'Modelo de embedding inválido.'
    return
  }
  applyContextState(res.state)
  contextFeedback.value = 'Modelo de embedding atualizado. Reindexe para aplicar.'
}

async function runReindex() {
  if (!window.pingo?.context || indexing.value) return
  indexing.value = true
  contextError.value = ''
  contextFeedback.value = ''
  try {
    const res = await window.pingo.context.reindex()
    if (!res.ok) {
      contextError.value = res.error || 'Falha ao reindexar.'
      return
    }
    applyContextState(res.state)
    const summary = `Indexado: +${res.added ?? 0} novos, ${res.updated ?? 0} atualizados, ${res.removed ?? 0} removidos.`
    contextFeedback.value = res.warning ? `${summary} (${res.warning})` : summary
    announce('Reindexação concluída.')
  } catch {
    contextError.value = 'Erro ao indexar a pasta autorizada.'
  } finally {
    indexing.value = false
  }
}

async function clearContextIndex() {
  if (!window.pingo?.context) return
  contextError.value = ''
  const res = await window.pingo.context.clearIndex()
  if (res.ok) {
    applyContextState(res.state)
    contextFeedback.value = 'Índice apagado.'
  }
}

async function toggleEssentialFile(relPath: string) {
  if (!window.pingo?.context) return
  contextError.value = ''
  const current = activeProfileConfig.value.essentialFiles
  const next = current.includes(relPath)
    ? current.filter((p) => p !== relPath)
    : [...current, relPath].slice(0, 5)
  const res = await window.pingo.context.setEssentialFiles(next)
  if (!res.ok) {
    contextError.value = res.error || 'Não consegui atualizar arquivos essenciais.'
    return
  }
  applyContextState(res.state)
}

async function saveNewMemory(text?: string, source = 'manual') {
  if (!window.pingo?.context) return
  const content = (text ?? newMemoryDraft.value).trim()
  if (!content) return
  contextError.value = ''
  contextFeedback.value = ''
  const res = await window.pingo.context.addMemory(content, source)
  if (!res.ok) {
    contextError.value = res.error || 'Não consegui salvar a memória.'
    return
  }
  applyContextState(res.state)
  if (text === undefined) {
    newMemoryDraft.value = ''
  }
  pendingMemoryDraft.value = null
  contextFeedback.value = 'Memória salva com sua autorização.'
  announce('Memória salva.')
}

function startEditMemory(id: string, text: string) {
  editingMemoryId.value = id
  editingMemoryText.value = text
}

async function commitEditMemory() {
  if (!window.pingo?.context || !editingMemoryId.value) return
  const res = await window.pingo.context.updateMemory(editingMemoryId.value, editingMemoryText.value)
  if (!res.ok) {
    contextError.value = res.error || 'Não consegui atualizar a memória.'
    return
  }
  applyContextState(res.state)
  editingMemoryId.value = null
  editingMemoryText.value = ''
  contextFeedback.value = 'Memória atualizada.'
}

async function removeMemory(id: string) {
  if (!window.pingo?.context) return
  const res = await window.pingo.context.deleteMemory(id)
  if (res.ok) {
    applyContextState(res.state)
    contextFeedback.value = 'Memória removida.'
  }
}

async function clearAllMemories() {
  if (!window.pingo?.context) return
  const res = await window.pingo.context.clearMemories()
  if (res.ok) {
    applyContextState(res.state)
    contextFeedback.value = 'Todas as memórias deste perfil foram apagadas.'
  }
}

function requestSaveMemoryFromChat(text: string) {
  pendingMemoryDraft.value = text.slice(0, 500)
}

function triggerSound(kind: FeedbackSoundKind) {
  playFeedbackSound(kind, {
    muted: muted.value,
    enabled: soundsEnabled.value,
    volume: soundVolume.value,
  })
}

function applyChatState(chatState?: PingoChatState) {
  if (!chatState) return
  chatConfig.value = chatState.config
  settingsDraft.value = { ...chatState.config }
  lastMetrics.value = chatState.lastMetrics
  conversations.value = chatState.conversations || []
  activeConversationId.value = chatState.activeConversationId || ''
  if (chatState.history.length > 0) {
    messages.value = chatState.history.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      sources: m.sources,
    }))
  } else {
    messages.value = [{ ...GREETING_MESSAGE }]
  }
}

async function toggleSettings() {
  showSettings.value = !showSettings.value
  if (window.pingo?.setSettingsOpen) {
    try {
      await window.pingo.setSettingsOpen(showSettings.value)
    } catch {
      // ignora erro de resize
    }
  }
  if (showSettings.value) {
    syncSettingsDraft()
    void refreshMcpState()
  } else {
    void nextTick(() => {
      composer.value?.focus()
      scrollToEnd()
    })
  }
}

async function toggleChatMode() {
  const next = !chatMode.value
  if (showSettings.value) {
    showSettings.value = false
  }
  try {
    if (window.pingo?.setChatMode) {
      const updated = await window.pingo.setChatMode(next)
      await applyDesktopState(updated)
    } else {
      chatMode.value = next
      if (next) expanded.value = true
    }
    await nextTick()
    composer.value?.focus()
    scrollToEnd()
    announce(next ? 'Modo Chat ativado.' : 'Modo Companheiro ativado.')
  } catch {
    error.value = 'Não consegui alternar o Modo Chat.'
  }
}

async function updateSoundPrefs(patch: { soundsEnabled?: boolean; soundVolume?: number }) {
  if (typeof patch.soundsEnabled === 'boolean') soundsEnabled.value = patch.soundsEnabled
  if (typeof patch.soundVolume === 'number') soundVolume.value = patch.soundVolume
  if (window.pingo?.setSoundPrefs) {
    try {
      const updated = await window.pingo.setSoundPrefs(patch)
      soundsEnabled.value = updated.soundsEnabled
      soundVolume.value = updated.soundVolume
    } catch {
      // mantém estado local
    }
  }
}

async function createNewConversation() {
  error.value = ''
  canRetry.value = false
  pendingToolConfirm.value = null
  pendingMemoryDraft.value = null
  if (window.pingo?.chat) {
    const res = await window.pingo.chat.createConversation()
    if (res.ok && res.state) {
      applyChatState(res.state)
      if (showSettings.value) await toggleSettings()
      await nextTick()
      composer.value?.focus()
    }
    return
  }
  messages.value = [{ ...GREETING_MESSAGE }]
}

async function switchConversation(conversationId: string) {
  if (!window.pingo?.chat || !conversationId || conversationId === activeConversationId.value) return
  error.value = ''
  canRetry.value = false
  pendingToolConfirm.value = null
  const res = await window.pingo.chat.selectConversation(conversationId)
  if (res.ok && res.state) {
    applyChatState(res.state)
    if (showSettings.value) await toggleSettings()
    await nextTick()
    scrollToEnd()
  }
}

function startRenameConversation(conv: PingoConversationSummary) {
  renamingConvId.value = conv.id
  renamingConvTitle.value = conv.title
}

async function commitRenameConversation() {
  if (!window.pingo?.chat || !renamingConvId.value) return
  const res = await window.pingo.chat.renameConversation(renamingConvId.value, renamingConvTitle.value)
  if (res.ok && res.state) {
    applyChatState(res.state)
  }
  renamingConvId.value = null
  renamingConvTitle.value = ''
}

async function removeConversation(conversationId: string) {
  if (!window.pingo?.chat) return
  const res = await window.pingo.chat.deleteConversation(conversationId)
  if (res.ok && res.state) {
    applyChatState(res.state)
  }
}

async function refreshHealth() {
  if (!window.pingo?.chat) {
    health.value = { ok: true, reachable: true, models: ['demo'], modelInstalled: true }
    return
  }
  checkingHealth.value = true
  try {
    health.value = await window.pingo.chat.checkHealth()
  } catch {
    health.value = {
      ok: false,
      reachable: false,
      models: [],
      modelInstalled: false,
      code: 'OLLAMA_UNAVAILABLE',
      message: 'Não consegui verificar o estado do Ollama local.',
    }
  } finally {
    checkingHealth.value = false
  }
}

async function saveSettings() {
  settingsError.value = ''
  settingsSaved.value = ''
  if (!window.pingo?.chat) {
    settingsError.value = 'Configuração do Ollama disponível apenas no app desktop.'
    return
  }
  try {
    const res = await window.pingo.chat.updateConfig({
      mode: settingsDraft.value.mode,
      endpoint: settingsDraft.value.endpoint,
      model: settingsDraft.value.model,
      responseMode: settingsDraft.value.responseMode,
      contextTokens: Number(settingsDraft.value.contextTokens),
      persistHistory: settingsDraft.value.persistHistory,
    })
    if (!res.ok) {
      settingsError.value = res.error || 'Não consegui salvar as configurações.'
      return
    }
    chatConfig.value = res.config
    settingsDraft.value = { ...res.config }
    settingsSaved.value = 'Configurações salvas.'
    error.value = ''
    errorCode.value = ''
    canRetry.value = false
    if (mood.value === 'error') mood.value = 'idle'
    announce('Configurações atualizadas.')
    await refreshHealth()
  } catch {
    settingsError.value = 'Falha ao salvar as configurações.'
  }
}

async function switchModeQuick(nextMode: PingoChatMode) {
  if (!window.pingo?.chat) return
  const res = await window.pingo.chat.updateConfig({ mode: nextMode })
  if (res.ok) {
    chatConfig.value = res.config
    settingsDraft.value = { ...res.config }
    error.value = ''
    errorCode.value = ''
    canRetry.value = false
    mood.value = 'idle'
    await refreshHealth()
  }
}

async function clearConversation() {
  error.value = ''
  errorCode.value = ''
  canRetry.value = false
  busy.value = false
  activeRequestId.value = null
  streamingMessageId.value = null
  if (replyTimer) {
    clearTimeout(replyTimer)
    replyTimer = undefined
  }
  if (window.pingo?.chat) {
    const res = await window.pingo.chat.clearHistory()
    if (res.state) applyChatState(res.state)
    else messages.value = [{ ...GREETING_MESSAGE }]
  } else {
    messages.value = [{ ...GREETING_MESSAGE }]
  }
  lastMetrics.value = null
  mood.value = 'idle'
  settingsSaved.value = 'Conversa limpa.'
  announce('Histórico da conversa limpo.')
}

async function applyDesktopState(nextState: PingoDesktopState) {
  const wasExpanded = expanded.value
  const wasMuted = muted.value
  expanded.value = nextState.expanded
  chatMode.value = Boolean(nextState.chatMode)
  muted.value = nextState.muted
  if (typeof nextState.soundsEnabled === 'boolean') soundsEnabled.value = nextState.soundsEnabled
  if (typeof nextState.soundVolume === 'number') soundVolume.value = nextState.soundVolume
  if (wasExpanded !== nextState.expanded) {
    await nextTick()
    if (nextState.expanded) {
      if (!showSettings.value) composer.value?.focus()
      scrollToEnd()
      announce('Conversa com Pingo aberta.')
    } else {
      mascotButton.value?.focus()
      announce('Conversa com Pingo recolhida.')
    }
  } else if (wasMuted !== nextState.muted) {
    announce(nextState.muted ? 'Modo silencioso ativado.' : 'Modo silencioso desativado.')
  }
}

async function setExpanded(next: boolean) {
  error.value = ''
  try {
    if (window.pingo) {
      const updated = await window.pingo.setExpanded(next)
      await applyDesktopState(updated)
    } else {
      await applyDesktopState({
        expanded: next,
        chatMode: chatMode.value,
        muted: muted.value,
        soundsEnabled: soundsEnabled.value,
        soundVolume: soundVolume.value,
        shortcut: '',
        shortcutActive: false,
      })
    }
    if (mood.value === 'error') mood.value = 'idle'
  } catch {
    error.value = 'Não consegui ajustar a janela.'
    mood.value = 'error'
  }
}

function toggle() {
  void setExpanded(!expanded.value)
}

async function toggleMuted() {
  const next = !muted.value
  error.value = ''
  try {
    if (window.pingo) {
      const updated = await window.pingo.setMuted(next)
      await applyDesktopState(updated)
    } else {
      muted.value = next
      announce(next ? 'Modo silencioso ativado.' : 'Modo silencioso desativado.')
    }
    if (mood.value === 'error') mood.value = 'idle'
  } catch {
    error.value = 'Não consegui alterar o modo silencioso.'
    mood.value = 'error'
  }
}

function flushDragMove() {
  dragFrameId = undefined
  if (pendingDx === 0 && pendingDy === 0) return
  const dx = pendingDx
  const dy = pendingDy
  pendingDx = 0
  pendingDy = 0
  void window.pingo?.moveBy(dx, dy).catch(() => {
    error.value = 'Não consegui mover a janela.'
    mood.value = 'error'
  })
}

function onMascotPointerDown(event: PointerEvent) {
  if (!window.pingo || event.button !== 0) return
  activePointerId = event.pointerId
  startScreenX = event.screenX
  startScreenY = event.screenY
  lastScreenX = event.screenX
  lastScreenY = event.screenY
  didDrag = false
  mascotButton.value?.setPointerCapture(event.pointerId)
}

function onMascotPointerMove(event: PointerEvent) {
  if (activePointerId !== event.pointerId) return
  const totalDx = event.screenX - startScreenX
  const totalDy = event.screenY - startScreenY
  if (!didDrag && Math.hypot(totalDx, totalDy) >= DRAG_THRESHOLD_PX) {
    didDrag = true
    dragging.value = true
  }
  if (!didDrag) return
  const stepDx = event.screenX - lastScreenX
  const stepDy = event.screenY - lastScreenY
  lastScreenX = event.screenX
  lastScreenY = event.screenY
  pendingDx += stepDx
  pendingDy += stepDy
  if (dragFrameId === undefined) {
    dragFrameId = requestAnimationFrame(flushDragMove)
  }
}

function finishPointerDrag(event: PointerEvent) {
  if (activePointerId !== event.pointerId) return
  if (mascotButton.value?.hasPointerCapture(event.pointerId)) {
    mascotButton.value.releasePointerCapture(event.pointerId)
  }
  if (dragFrameId !== undefined) {
    cancelAnimationFrame(dragFrameId)
    flushDragMove()
  }
  if (didDrag) {
    suppressNextClick = true
  }
  activePointerId = null
  didDrag = false
  dragging.value = false
}

function onMascotClick() {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  toggle()
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && expanded.value) {
    event.preventDefault()
    if (showSettings.value) {
      toggleSettings()
    } else {
      void setExpanded(false)
    }
  }
}

function handleChatEvent(event: PingoChatEvent) {
  if (activeRequestId.value && event.requestId !== activeRequestId.value) return

  if (event.type === 'tool_start') {
    activeToolNotice.value = event.isExternal
      ? `Consultando fonte externa (${event.toolName})…`
      : `Executando ferramenta local (${event.toolName})…`
    scrollToEnd()
    return
  }

  if (event.type === 'tool_confirm') {
    pendingToolConfirm.value = {
      confirmationId: event.confirmationId,
      toolName: event.toolName,
      args: event.args,
      summary: event.summary,
    }
    triggerSound('notify')
    scrollToEnd()
    return
  }

  if (event.type === 'tool_result') {
    activeToolNotice.value = event.ok
      ? `Ferramenta executada: ${event.toolName}`
      : `Ferramenta ${event.toolName}: ${event.error || 'não executada'}`
    void refreshMcpState()
    return
  }

  if (event.type === 'delta') {
    activeToolNotice.value = ''
    const existing = messages.value.find((m) => m.id === event.messageId)
    if (existing) {
      existing.text += event.content
    } else {
      messages.value.push({ id: event.messageId, role: 'assistant', text: event.content })
    }
    scrollToEnd()
    return
  }

  if (event.type === 'done') {
    busy.value = false
    activeRequestId.value = null
    streamingMessageId.value = null
    pendingToolConfirm.value = null
    activeToolNotice.value = ''
    lastMetrics.value = event.metrics
    const target = messages.value.find((m) => m.id === event.messageId)
    if (target) {
      if (event.sources && event.sources.length > 0) target.sources = event.sources
      if (event.toolsUsed && event.toolsUsed.length > 0) target.toolsUsed = event.toolsUsed
    }
    void refreshMcpState()
    mood.value = 'happy'
    canRetry.value = false
    error.value = ''
    errorCode.value = ''
    triggerSound('receive')
    scrollToEnd()
    scheduleIdleMood()
    return
  }

  if (event.type === 'error') {
    busy.value = false
    activeRequestId.value = null
    streamingMessageId.value = null
    pendingToolConfirm.value = null
    activeToolNotice.value = ''
    const existing = messages.value.find((m) => m.id === event.messageId)
    if (existing && !existing.text.trim()) {
      messages.value = messages.value.filter((m) => m.id !== event.messageId)
    }
    if (event.code === 'ABORTED') {
      mood.value = 'idle'
      error.value = ''
      errorCode.value = ''
      canRetry.value = false
      announce('Geração cancelada.')
      return
    }
    error.value = event.message
    errorCode.value = event.code
    canRetry.value = true
    mood.value = 'error'
    triggerSound('error')
    if (event.code === 'OLLAMA_UNAVAILABLE' || event.code === 'MODEL_NOT_FOUND') {
      void refreshHealth()
    }
  }
}

async function cancelGeneration() {
  if (!busy.value) return
  if (window.pingo?.chat && activeRequestId.value) {
    try {
      await window.pingo.chat.cancel(activeRequestId.value)
    } catch {
      busy.value = false
      activeRequestId.value = null
      streamingMessageId.value = null
      mood.value = 'idle'
    }
    return
  }
  if (replyTimer) {
    clearTimeout(replyTimer)
    replyTimer = undefined
  }
  busy.value = false
  mood.value = 'idle'
  announce('Geração cancelada.')
}

async function send(retry = false) {
  if (busy.value) return
  const text = draft.value.trim()
  if (!retry && !text) return

  error.value = ''
  errorCode.value = ''
  canRetry.value = false
  clearMoodTimer()

  if (window.pingo?.chat) {
    busy.value = true
    mood.value = 'thinking'
    if (!retry) {
      draft.value = ''
      triggerSound('send')
    }
    try {
      const result = await window.pingo.chat.send(retry ? { retry: true } : { text })
      if (!result.ok || !result.requestId || !result.assistantMessageId) {
        busy.value = false
        mood.value = 'error'
        error.value = result.error || 'Não consegui enviar sua mensagem.'
        triggerSound('error')
        return
      }
      if (!retry && result.userMessage) {
        messages.value.push({
          id: result.userMessage.id,
          role: 'user',
          text: result.userMessage.text,
        })
        if (result.conversationTitle) {
          const cur = conversations.value.find((c) => c.id === activeConversationId.value)
          if (cur) {
            cur.title = result.conversationTitle
            cur.messageCount += 1
          }
        }
      }
      activeRequestId.value = result.requestId
      streamingMessageId.value = result.assistantMessageId
      scrollToEnd()
    } catch {
      busy.value = false
      mood.value = 'error'
      error.value = 'Falha ao comunicar com o processo principal.'
      canRetry.value = true
      triggerSound('error')
    }
    return
  }

  // Fallback offline no preview web (sem Electron)
  if (!retry) {
    messages.value.push({ id: `local-${localSequence++}`, role: 'user', text })
    draft.value = ''
    triggerSound('send')
  }
  const lastUser = [...messages.value].reverse().find((m) => m.role === 'user')
  busy.value = true
  mood.value = 'thinking'
  scrollToEnd()
  replyTimer = setTimeout(() => {
    replyTimer = undefined
    messages.value.push({
      id: `local-${localSequence++}`,
      role: 'assistant',
      text: mockReply(lastUser?.text ?? ''),
    })
    busy.value = false
    mood.value = 'happy'
    triggerSound('receive')
    scrollToEnd()
    scheduleIdleMood()
  }, 420)
}

function onComposerKeyDown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void send(false)
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeyDown)
  if (window.pingo) {
    unsubscribeState = window.pingo.onStateChange((state) => {
      void applyDesktopState(state)
    })
    if (window.pingo.chat) {
      unsubscribeChat = window.pingo.chat.onEvent(handleChatEvent)
    }
    try {
      const initial = await window.pingo.getState()
      expanded.value = initial.expanded
      chatMode.value = Boolean(initial.chatMode)
      muted.value = initial.muted
      if (typeof initial.soundsEnabled === 'boolean') soundsEnabled.value = initial.soundsEnabled
      if (typeof initial.soundVolume === 'number') soundVolume.value = initial.soundVolume
    } catch {
      // Preserva estado padrão local caso o estado inicial falhe
    }
    if (window.pingo.chat) {
      try {
        applyChatState(await window.pingo.chat.getState())
        await refreshHealth()
      } catch {
        // Mantém fallback local
      }
    }
    if (window.pingo.context) {
      try {
        applyContextState(await window.pingo.context.getState())
      } catch {
        // Mantém estado padrão
      }
    }
    if (window.pingo.mcp) {
      unsubscribeReminder = window.pingo.mcp.onReminderFired((reminder) => {
        firedReminderNotice.value = reminder
        mcpState.value = {
          ...mcpState.value,
          reminders: mcpState.value.reminders.filter((r) => r.id !== reminder.id),
        }
        void refreshMcpState()
        triggerSound('notify')
        if (!muted.value) {
          announce(`Lembrete: ${reminder.title}`)
        }
      })
      await refreshMcpState()
    }
  }
  if (expanded.value) {
    await nextTick()
    composer.value?.focus()
    scrollToEnd()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (unsubscribeState) unsubscribeState()
  if (unsubscribeChat) unsubscribeChat()
  if (unsubscribeReminder) unsubscribeReminder()
  if (replyTimer) clearTimeout(replyTimer)
  clearMoodTimer()
  if (dragFrameId !== undefined) cancelAnimationFrame(dragFrameId)
})
</script>

<template>
  <main class="desktop" :class="{ 'desktop--compact': !expanded && !chatMode, 'desktop--chat-mode': chatMode }">
    <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ announcement }}</div>
    <section v-if="expanded || chatMode" class="panel" :class="{ 'panel--chat-mode': chatMode }" aria-label="Conversa com Pingo">
      <header class="panel__header drag">
        <div class="brand"><span class="brand__dot" aria-hidden="true"></span><strong>pingo.</strong></div>
        <div class="panel__actions no-drag">
          <button
            class="icon-button icon-button--small"
            :class="{ 'icon-button--active': chatMode }"
            type="button"
            :aria-pressed="chatMode"
            :aria-label="chatMode ? 'Voltar ao modo companheiro' : 'Abrir Modo Chat'"
            :title="chatMode ? 'Voltar ao modo companheiro flutuante' : 'Abrir Modo Chat amplo'"
            @click="toggleChatMode"
          >
            <svg v-if="!chatMode" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="4 14 10 14 10 20" />
              <polyline points="20 10 14 10 14 4" />
              <line x1="14" y1="10" x2="21" y2="3" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </button>
          <button
            class="icon-button icon-button--small"
            :class="{ 'icon-button--active': showSettings }"
            type="button"
            :aria-pressed="showSettings"
            :aria-label="showSettings ? 'Voltar para conversa' : 'Configurações de IA'"
            :title="showSettings ? 'Voltar para conversa' : 'Configurações de IA'"
            @click="toggleSettings"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
          <button
            class="icon-button icon-button--small"
            :class="{ 'icon-button--active': muted }"
            type="button"
            :aria-pressed="muted"
            :aria-label="muted ? 'Desativar modo silencioso' : 'Ativar modo silencioso'"
            :title="muted ? 'Modo silencioso ativo' : 'Ativar modo silencioso'"
            @click="toggleMuted"
          >
            <svg v-if="!muted" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
              <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
              <path d="M18 8a6 6 0 0 0-9.33-5" />
              <line x1="1" y1="1" x2="23" y2="23" />
            </svg>
          </button>
          <button
            class="icon-button"
            type="button"
            aria-label="Recolher conversa"
            title="Recolher conversa (Esc)"
            @click="toggle"
          >
            −
          </button>
        </div>
      </header>
      <div class="status" :class="`status--${statusKind}`">
        <span aria-hidden="true"></span>
        {{ statusText }}
      </div>

      <section v-if="showSettings" class="settings" aria-label="Configurações do Pingo">
        <div class="segmented segmented--three" role="tablist" aria-label="Seções de configuração">
          <button
            type="button"
            role="tab"
            class="segmented__btn"
            :class="{ 'segmented__btn--active': settingsTab === 'llm' }"
            :aria-selected="settingsTab === 'llm'"
            @click="settingsTab = 'llm'"
          >
            IA Local
          </button>
          <button
            type="button"
            role="tab"
            class="segmented__btn"
            :class="{ 'segmented__btn--active': settingsTab === 'context' }"
            :aria-selected="settingsTab === 'context'"
            @click="settingsTab = 'context'"
          >
            Contexto
          </button>
          <button
            type="button"
            role="tab"
            class="segmented__btn"
            :class="{ 'segmented__btn--active': settingsTab === 'tools' }"
            :aria-selected="settingsTab === 'tools'"
            @click="settingsTab = 'tools'; refreshMcpState()"
          >
            Ferramentas
          </button>
        </div>

        <template v-if="settingsTab === 'llm'">
          <div class="settings__field">
            <span class="settings__label">Modo</span>
            <div class="segmented" role="group" aria-label="Modo de resposta">
              <button
                type="button"
                class="segmented__btn"
                :class="{ 'segmented__btn--active': settingsDraft.mode === 'ollama' }"
                :disabled="!hasNativeBridge"
                @click="settingsDraft.mode = 'ollama'"
              >
                Ollama local
              </button>
              <button
                type="button"
                class="segmented__btn"
                :class="{ 'segmented__btn--active': settingsDraft.mode === 'demo' }"
                @click="settingsDraft.mode = 'demo'"
              >
                Demonstração
              </button>
            </div>
          </div>

          <template v-if="settingsDraft.mode === 'ollama'">
            <div class="settings__field">
              <span class="settings__label">Perfil de resposta</span>
              <div class="segmented segmented--three" role="group" aria-label="Perfil de resposta">
                <button
                  type="button"
                  class="segmented__btn"
                  :class="{ 'segmented__btn--active': settingsDraft.responseMode === 'fast' }"
                  :disabled="!hasNativeBridge"
                  @click="settingsDraft.responseMode = 'fast'"
                >
                  Fast
                </button>
                <button
                  type="button"
                  class="segmented__btn"
                  :class="{ 'segmented__btn--active': settingsDraft.responseMode === 'default' }"
                  :disabled="!hasNativeBridge"
                  @click="settingsDraft.responseMode = 'default'"
                >
                  Default
                </button>
                <button
                  type="button"
                  class="segmented__btn"
                  :class="{ 'segmented__btn--active': settingsDraft.responseMode === 'ultra' }"
                  :disabled="!hasNativeBridge"
                  @click="settingsDraft.responseMode = 'ultra'"
                >
                  Ultra
                </button>
              </div>
              <span class="settings__hint">{{ responseModeHint }}</span>
            </div>

            <label class="settings__field">
              <span class="settings__label">Modelo</span>
              <input
                v-model="settingsDraft.model"
                class="settings__input"
                placeholder="gemma4:e4b-mlx"
                autocomplete="off"
                :disabled="!hasNativeBridge"
              />
            </label>

            <label v-if="installedModels.length > 0" class="settings__field">
              <span class="settings__label">Modelos instalados no Ollama</span>
              <select
                class="settings__input"
                :value="installedModels.includes(settingsDraft.model) ? settingsDraft.model : ''"
                @change="settingsDraft.model = ($event.target as HTMLSelectElement).value || settingsDraft.model"
              >
                <option value="">Selecionar modelo detectado…</option>
                <option v-for="m in installedModels" :key="m" :value="m">{{ m }}</option>
              </select>
            </label>

            <label class="settings__field">
              <span class="settings__label">Endpoint local (loopback)</span>
              <input
                v-model="settingsDraft.endpoint"
                class="settings__input"
                placeholder="http://127.0.0.1:11434"
                autocomplete="off"
                :disabled="!hasNativeBridge"
              />
            </label>

            <label class="settings__field">
              <span class="settings__label">Janela de contexto</span>
              <select v-model.number="settingsDraft.contextTokens" class="settings__input" :disabled="!hasNativeBridge">
                <option :value="4096">4096 tokens (padrão)</option>
                <option :value="6144">6144 tokens</option>
                <option :value="8192">8192 tokens</option>
              </select>
            </label>
          </template>

          <label class="settings__checkbox">
            <input v-model="settingsDraft.persistHistory" type="checkbox" :disabled="!hasNativeBridge" />
            <span>Salvar histórico e conversas localmente neste Mac</span>
          </label>

          <div class="settings__field">
            <span class="settings__label">Sons de feedback (respeitam modo silencioso)</span>
            <label class="settings__checkbox">
              <input
                type="checkbox"
                :checked="soundsEnabled"
                @change="updateSoundPrefs({ soundsEnabled: ($event.target as HTMLInputElement).checked })"
              />
              <span>Ativar sons sutis de envio, resposta e avisos</span>
            </label>
            <div v-if="soundsEnabled" class="inline-row">
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                :value="soundVolume"
                aria-label="Volume dos sons"
                class="volume-slider"
                @input="updateSoundPrefs({ soundVolume: Number(($event.target as HTMLInputElement).value) })"
              />
              <button type="button" class="secondary-btn" @click="triggerSound('receive')">Testar som</button>
            </div>
          </div>

          <div class="settings__actions">
            <button type="button" class="send" :disabled="!hasNativeBridge" @click="saveSettings">Salvar</button>
            <button
              v-if="settingsDraft.mode === 'ollama'"
              type="button"
              class="secondary-btn"
              :disabled="!hasNativeBridge || checkingHealth"
              @click="refreshHealth"
            >
              {{ checkingHealth ? 'Testando…' : 'Testar conexão' }}
            </button>
            <button type="button" class="secondary-btn" @click="clearConversation">Limpar conversa</button>
          </div>

          <p v-if="settingsError" class="settings__feedback settings__feedback--error" role="alert">{{ settingsError }}</p>
          <p v-else-if="settingsSaved" class="settings__feedback settings__feedback--ok" role="status">{{ settingsSaved }}</p>
          <p v-if="health && !health.ok && chatConfig.mode === 'ollama'" class="settings__feedback settings__feedback--error">
            {{ health.message }}
          </p>
          <p v-if="formattedMetrics" class="settings__metrics">Última resposta: {{ formattedMetrics }}</p>
        </template>

        <template v-else-if="settingsTab === 'context'">
          <div class="settings__field">
            <span class="settings__label">Perfil ativo (isolado)</span>
            <div class="segmented" role="group" aria-label="Perfil de contexto">
              <button
                type="button"
                class="segmented__btn"
                :class="{ 'segmented__btn--active': contextState.activeProfile === 'personal' }"
                :disabled="!hasNativeBridge"
                @click="selectProfile('personal')"
              >
                Pessoal
              </button>
              <button
                type="button"
                class="segmented__btn"
                :class="{ 'segmented__btn--active': contextState.activeProfile === 'work' }"
                :disabled="!hasNativeBridge"
                @click="selectProfile('work')"
              >
                Profissional
              </button>
            </div>
          </div>

          <div class="settings__field">
            <span class="settings__label">Pasta Markdown autorizada</span>
            <p class="settings__path">{{ activeProfileConfig.rootDir || 'Nenhuma pasta autorizada' }}</p>
            <div class="settings__actions">
              <button type="button" class="send" :disabled="!hasNativeBridge" @click="pickContextDirectory">
                Escolher pasta…
              </button>
              <button
                v-if="activeProfileConfig.rootDir"
                type="button"
                class="secondary-btn"
                :disabled="!hasNativeBridge || indexing"
                @click="runReindex"
              >
                {{ indexing ? 'Indexando…' : 'Reindexar' }}
              </button>
              <button
                v-if="contextState.stats.fileCount > 0"
                type="button"
                class="secondary-btn"
                :disabled="!hasNativeBridge"
                @click="clearContextIndex"
              >
                Apagar índice
              </button>
              <button
                v-if="activeProfileConfig.rootDir"
                type="button"
                class="secondary-btn"
                :disabled="!hasNativeBridge"
                @click="clearContextDirectory"
              >
                Remover pasta
              </button>
            </div>
            <span class="settings__hint">
              Índice: {{ contextState.stats.fileCount }} arquivos · {{ contextState.stats.chunkCount }} trechos ·
              {{ contextState.stats.vectorCount }} vetores
            </span>
          </div>

          <div class="settings__field">
            <span class="settings__label">Modelo de embeddings</span>
            <div class="inline-row">
              <input
                v-model="embeddingModelDraft"
                class="settings__input"
                placeholder="embeddinggemma"
                autocomplete="off"
                :disabled="!hasNativeBridge"
              />
              <button type="button" class="secondary-btn" :disabled="!hasNativeBridge" @click="saveEmbeddingModel">
                Usar
              </button>
            </div>
            <select
              v-if="installedModels.length > 0"
              class="settings__input"
              :value="installedModels.includes(embeddingModelDraft) ? embeddingModelDraft : ''"
              @change="embeddingModelDraft = ($event.target as HTMLSelectElement).value || embeddingModelDraft"
            >
              <option value="">Selecionar modelo instalado…</option>
              <option v-for="m in installedModels" :key="m" :value="m">{{ m }}</option>
            </select>
          </div>

          <div v-if="contextState.indexedFiles.length > 0" class="settings__field">
            <span class="settings__label">Arquivos essenciais (sempre incluídos, máx. 5)</span>
            <div class="essential-list">
              <label v-for="file in contextState.indexedFiles" :key="file" class="settings__checkbox">
                <input
                  type="checkbox"
                  :checked="activeProfileConfig.essentialFiles.includes(file)"
                  @change="toggleEssentialFile(file)"
                />
                <span>{{ file }}</span>
              </label>
            </div>
          </div>

          <div class="settings__field">
            <span class="settings__label">Memórias autorizadas ({{ contextState.memories.length }})</span>
            <div class="inline-row">
              <input
                v-model="newMemoryDraft"
                class="settings__input"
                maxlength="500"
                placeholder="Ex.: Prefiro respostas diretas com exemplos"
                :disabled="!hasNativeBridge"
                @keydown.enter.prevent="saveNewMemory()"
              />
              <button
                type="button"
                class="send"
                :disabled="!hasNativeBridge || !newMemoryDraft.trim()"
                @click="saveNewMemory()"
              >
                Salvar
              </button>
            </div>
            <div v-if="contextState.memories.length > 0" class="memory-list">
              <div v-for="mem in contextState.memories" :key="mem.id" class="memory-item">
                <template v-if="editingMemoryId === mem.id">
                  <input v-model="editingMemoryText" class="settings__input" maxlength="500" />
                  <div class="memory-item__actions">
                    <button type="button" class="inline-btn" @click="commitEditMemory">Salvar</button>
                    <button type="button" class="inline-btn" @click="editingMemoryId = null">Cancelar</button>
                  </div>
                </template>
                <template v-else>
                  <p class="memory-item__text">{{ mem.text }}</p>
                  <div class="memory-item__actions">
                    <button type="button" class="inline-btn" @click="startEditMemory(mem.id, mem.text)">Editar</button>
                    <button type="button" class="inline-btn" @click="removeMemory(mem.id)">Excluir</button>
                  </div>
                </template>
              </div>
              <button type="button" class="secondary-btn" @click="clearAllMemories">Limpar memórias</button>
            </div>
          </div>

          <p v-if="contextError" class="settings__feedback settings__feedback--error" role="alert">{{ contextError }}</p>
          <p v-else-if="contextFeedback" class="settings__feedback settings__feedback--ok" role="status">{{ contextFeedback }}</p>
        </template>

        <template v-else-if="settingsTab === 'tools'">
          <div class="settings__field">
            <span class="settings__label">Consultas externas (opt-in)</span>
            <label class="tool-toggle">
              <input
                type="checkbox"
                :checked="mcpState.networkEnabled"
                :disabled="!hasNativeBridge"
                @change="toggleNetworkOptIn(($event.target as HTMLInputElement).checked)"
              />
              <span class="tool-toggle__info">
                <strong>Permitir consultas externas</strong>
                <small>Desligado por padrão. Envia apenas cidade ou símbolo; nunca dados pessoais ou RAG.</small>
              </span>
            </label>
            <div v-if="mcpState.networkEnabled" class="inline-row">
              <input
                v-model="defaultCityDraft"
                class="settings__input"
                maxlength="80"
                placeholder="Cidade padrão p/ clima (ex.: São Paulo)"
                :disabled="!hasNativeBridge"
                @keydown.enter.prevent="saveDefaultCity"
              />
              <button type="button" class="secondary-btn" :disabled="!hasNativeBridge" @click="saveDefaultCity">
                Salvar
              </button>
            </div>
            <p v-if="toolsFeedback" class="settings__feedback settings__feedback--ok" role="status">{{ toolsFeedback }}</p>
          </div>

          <div class="settings__field">
            <span class="settings__label">Ferramentas (MCP STDIO)</span>
            <div class="memory-list">
              <label
                v-for="tool in mcpState.tools"
                :key="tool.name"
                class="tool-toggle"
                :class="{ 'tool-toggle--disabled': tool.requiresNetwork && !mcpState.networkEnabled }"
              >
                <input
                  type="checkbox"
                  :checked="tool.enabled"
                  :disabled="!hasNativeBridge || (tool.requiresNetwork && !mcpState.networkEnabled)"
                  @change="toggleMcpTool(tool.name, ($event.target as HTMLInputElement).checked)"
                />
                <span class="tool-toggle__info">
                  <strong>{{ tool.label }}</strong>
                  <small>{{ tool.description }}{{ tool.requiresConfirmation ? ' · exige confirmação' : '' }}</small>
                </span>
              </label>
            </div>
          </div>

          <div class="settings__field">
            <span class="settings__label">Ecossistema MCP (servidores de terceiros)</span>
            <span class="settings__hint">
              Atenção: servidores STDIO executam comandos locais com suas permissões. Novos cadastros ficam desativados por padrão e segredos não são exportados.
            </span>
            <div class="segmented" role="group" aria-label="Transporte MCP">
              <button
                type="button"
                class="segmented__btn"
                :class="{ 'segmented__btn--active': newServerTransport === 'stdio' }"
                @click="newServerTransport = 'stdio'"
              >
                STDIO local
              </button>
              <button
                type="button"
                class="segmented__btn"
                :class="{ 'segmented__btn--active': newServerTransport === 'http' }"
                @click="newServerTransport = 'http'"
              >
                Streamable HTTP
              </button>
            </div>
            <input
              v-model="newServerName"
              class="settings__input"
              maxlength="64"
              placeholder="Nome do servidor (ex.: notas-mcp)"
              :disabled="!hasNativeBridge"
            />
            <template v-if="newServerTransport === 'stdio'">
              <input
                v-model="newServerCommand"
                class="settings__input"
                placeholder="Comando (ex.: npx ou node)"
                :disabled="!hasNativeBridge"
              />
              <input
                v-model="newServerArgs"
                class="settings__input"
                placeholder="Argumentos separados por espaço"
                :disabled="!hasNativeBridge"
              />
            </template>
            <template v-else>
              <input
                v-model="newServerUrl"
                class="settings__input"
                placeholder="URL (ex.: https://mcp.exemplo.com/mcp)"
                :disabled="!hasNativeBridge"
              />
              <input
                v-model="newServerToken"
                class="settings__input"
                type="password"
                autocomplete="off"
                placeholder="Token Bearer opcional (salvo no Keychain)"
                :disabled="!hasNativeBridge"
              />
            </template>
            <div class="settings__actions">
              <button
                type="button"
                class="send"
                :disabled="!hasNativeBridge || !newServerName.trim()"
                @click="addCustomMcpServer"
              >
                Adicionar
              </button>
              <button type="button" class="secondary-btn" :disabled="!hasNativeBridge" @click="showImportExport = !showImportExport">
                Importar JSON
              </button>
              <button type="button" class="secondary-btn" :disabled="!hasNativeBridge" @click="runExportServers">
                Exportar
              </button>
            </div>

            <div v-if="showImportExport" class="memory-item">
              <textarea
                v-model="importExportJson"
                class="settings__textarea"
                rows="4"
                placeholder='{"mcpServers": {"exemplo": {"command": "node", "args": ["server.js"]}}}'
              />
              <div class="memory-item__actions">
                <button type="button" class="inline-btn inline-btn--primary" @click="runImportServers">
                  Importar (desativados)
                </button>
                <button type="button" class="inline-btn" @click="showImportExport = false">Fechar</button>
              </div>
            </div>

            <div v-if="mcpState.customServers.length > 0" class="memory-list">
              <div v-for="srv in mcpState.customServers" :key="srv.id" class="memory-item">
                <div class="message__top">
                  <strong>{{ srv.name }}</strong>
                  <span class="settings__hint">{{ srv.transport.toUpperCase() }} · {{ srv.status }}</span>
                </div>
                <code class="tool-args">
                  {{ srv.transport === 'stdio' ? `${srv.command} ${srv.args.join(' ')}`.trim() : srv.url }}
                </code>
                <div class="memory-item__actions">
                  <button type="button" class="inline-btn" @click="toggleCustomServer(srv.id, !srv.enabled)">
                    {{ srv.enabled ? 'Desativar' : 'Ativar' }}
                  </button>
                  <button
                    type="button"
                    class="inline-btn"
                    :disabled="!srv.enabled || discoveringServerId === srv.id"
                    @click="discoverCustomServerTools(srv.id)"
                  >
                    {{ discoveringServerId === srv.id ? 'Testando…' : 'Descobrir tools' }}
                  </button>
                  <button
                    type="button"
                    class="inline-btn"
                    :disabled="!srv.enabled || discoveringServerId === srv.id"
                    @click="restartCustomServer(srv.id)"
                  >
                    Reiniciar
                  </button>
                  <button type="button" class="inline-btn" @click="removeCustomServer(srv.id)">Remover</button>
                </div>
                <p v-if="srv.lastError" class="settings__feedback settings__feedback--error">{{ srv.lastError }}</p>
                <div v-if="srv.discoveredTools.length > 0" class="essential-list">
                  <label v-for="t in srv.discoveredTools" :key="t.name" class="settings__checkbox">
                    <input
                      type="checkbox"
                      :checked="srv.allowedTools.includes(t.name)"
                      @change="toggleCustomServerTool(srv.id, t.name, ($event.target as HTMLInputElement).checked)"
                    />
                    <span>{{ t.name }}</span>
                  </label>
                </div>
                <div v-if="srv.logs.length > 0" class="audit-list">
                  <span v-for="(line, idx) in srv.logs.slice(-3)" :key="idx" class="settings__hint">{{ line }}</span>
                </div>
              </div>
            </div>
            <p v-if="toolsError" class="settings__feedback settings__feedback--error" role="alert">{{ toolsError }}</p>
          </div>

          <div class="settings__field">
            <span class="settings__label">Lembretes pendentes ({{ mcpState.reminders.length }})</span>
            <span class="settings__hint">Lembretes disparam notificação nativa somente enquanto o Pingo estiver aberto.</span>
            <div v-if="mcpState.reminders.length > 0" class="memory-list">
              <div v-for="rem in mcpState.reminders" :key="rem.id" class="memory-item">
                <p class="memory-item__text">{{ rem.title }}</p>
                <span class="settings__hint">{{ rem.dueAtFormatted }} · {{ rem.timezone }} (#{{ rem.id }})</span>
                <div class="memory-item__actions">
                  <button type="button" class="inline-btn" @click="cancelPendingReminder(rem.id)">Cancelar</button>
                </div>
              </div>
            </div>
            <span v-else class="settings__hint">Nenhum lembrete pendente.</span>
          </div>

          <div v-if="mcpState.audit.length > 0" class="settings__field">
            <span class="settings__label">Auditoria recente (sem dados sensíveis)</span>
            <div class="audit-list">
              <div v-for="entry in mcpState.audit.slice(0, 8)" :key="entry.id" class="audit-item">
                <span>{{ entry.toolName }}</span>
                <span>{{ entry.decision }} · {{ entry.status }} · {{ entry.durationMs }}ms</span>
              </div>
            </div>
          </div>

          <div class="settings__actions">
            <button type="button" class="secondary-btn" @click="toggleSettings">Voltar ao chat</button>
          </div>
        </template>
      </section>

      <div v-else class="workspace" :class="{ 'workspace--chat-mode': chatMode }">
        <aside v-if="chatMode" class="sidebar" aria-label="Conversas">
          <button type="button" class="send sidebar__new" @click="createNewConversation">+ Nova conversa</button>
          <div class="sidebar__list">
            <div
              v-for="conv in conversations"
              :key="conv.id"
              class="conv-item"
              :class="{ 'conv-item--active': conv.id === activeConversationId }"
            >
              <template v-if="renamingConvId === conv.id">
                <input
                  v-model="renamingConvTitle"
                  class="settings__input"
                  maxlength="60"
                  @keydown.enter.prevent="commitRenameConversation"
                  @keydown.esc.prevent="renamingConvId = null"
                />
                <div class="memory-item__actions">
                  <button type="button" class="inline-btn" @click="commitRenameConversation">OK</button>
                  <button type="button" class="inline-btn" @click="renamingConvId = null">Cancelar</button>
                </div>
              </template>
              <template v-else>
                <button type="button" class="conv-item__select" @click="switchConversation(conv.id)">
                  <span class="conv-item__title">{{ conv.title }}</span>
                  <span class="conv-item__meta">{{ conv.messageCount }} msg</span>
                </button>
                <div class="conv-item__actions">
                  <button type="button" class="conv-item__icon" title="Renomear" @click="startRenameConversation(conv)">✎</button>
                  <button type="button" class="conv-item__icon" title="Excluir conversa" @click="removeConversation(conv.id)">×</button>
                </div>
              </template>
            </div>
          </div>
        </aside>

        <div class="chat-area">
          <div v-if="!chatMode && hasNativeBridge && conversations.length > 0" class="conv-strip">
            <select
              class="conv-strip__select"
              aria-label="Selecionar conversa"
              :value="activeConversationId"
              @change="switchConversation(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="conv in conversations" :key="conv.id" :value="conv.id">{{ conv.title }}</option>
            </select>
            <button type="button" class="inline-btn" title="Nova conversa" @click="createNewConversation">+ Nova</button>
          </div>

          <div ref="history" class="history" role="log" aria-live="polite" aria-label="Mensagens">
            <div v-for="message in messages" :key="message.id" class="message" :class="'message--' + message.role">
              <div class="message__top">
                <span class="message__author">{{ message.role === 'assistant' ? 'Pingo' : 'Você' }}</span>
                <button
                  v-if="hasNativeBridge && message.role === 'user'"
                  type="button"
                  class="message__remember"
                  title="Anotar como memória autorizada"
                  @click="requestSaveMemoryFromChat(message.text)"
                >
                  Lembrar
                </button>
              </div>
              <div
                v-if="message.role === 'assistant'"
                class="message__markdown"
                v-html="renderMarkdown(message.text)"
              />
              <p v-else>{{ message.text }}</p>
              <div v-if="(message.sources && message.sources.length > 0) || (message.toolsUsed && message.toolsUsed.length > 0)" class="sources" aria-label="Fontes e ferramentas utilizadas">
                <span
                  v-for="(src, idx) in message.sources || []"
                  :key="`s-${idx}`"
                  class="source-pill"
                  :class="{ 'source-pill--external': src.kind === 'external' }"
                >
                  {{
                    src.kind === 'memory'
                      ? `Memória (${src.section})`
                      : src.kind === 'external'
                        ? `Fonte: ${src.file} · ${src.section}`
                        : `${src.file} § ${src.section}`
                  }}
                </span>
                <span v-for="tool in message.toolsUsed || []" :key="`t-${tool}`" class="source-pill source-pill--tool">
                  MCP: {{ tool }}
                </span>
              </div>
            </div>
            <p v-if="activeToolNotice" class="thinking" role="status">{{ activeToolNotice }}</p>
            <p v-else-if="busy && !messages.some((m) => m.id === streamingMessageId)" class="thinking" role="status">
              Pensando…
            </p>
          </div>
          <div v-if="firedReminderNotice" class="memory-confirm" role="status">
            <span class="settings__label">Lembrete disparado</span>
            <p class="memory-item__text">{{ firedReminderNotice.title }} ({{ firedReminderNotice.dueAtFormatted }})</p>
            <div class="error-box__actions">
              <button type="button" class="inline-btn" @click="firedReminderNotice = null">Fechar</button>
            </div>
          </div>
          <div v-if="pendingToolConfirm" class="memory-confirm" role="alertdialog" aria-label="Confirmar ação de ferramenta">
            <span class="settings__label">Confirmar ação ({{ pendingToolConfirm.toolName }})</span>
            <p class="memory-item__text">{{ pendingToolConfirm.summary }}</p>
            <code class="tool-args">{{ JSON.stringify(pendingToolConfirm.args) }}</code>
            <div class="error-box__actions">
              <button type="button" class="inline-btn inline-btn--primary" @click="respondToolConfirmation(true)">
                Aprovar
              </button>
              <button type="button" class="inline-btn" @click="respondToolConfirmation(false)">Recusar</button>
            </div>
          </div>
          <div v-if="pendingMemoryDraft !== null" class="memory-confirm" role="region" aria-label="Confirmar memória">
            <span class="settings__label">Autorizar nova memória ({{ contextState.activeProfile === 'work' ? 'Profissional' : 'Pessoal' }})</span>
            <input v-model="pendingMemoryDraft" class="settings__input" maxlength="500" />
            <div class="error-box__actions">
              <button
                type="button"
                class="inline-btn inline-btn--primary"
                @click="saveNewMemory(pendingMemoryDraft || '', 'chat')"
              >
                Confirmar memória
              </button>
              <button type="button" class="inline-btn" @click="pendingMemoryDraft = null">Cancelar</button>
            </div>
          </div>
          <form class="composer" @submit.prevent="send(false)">
            <textarea
              v-if="chatMode"
              ref="composer"
              v-model="draft"
              rows="2"
              maxlength="4000"
              placeholder="Fale com o Pingo… (Enter envia · Shift+Enter quebra linha)"
              aria-label="Sua mensagem"
              :disabled="busy"
              @keydown="onComposerKeyDown"
            />
            <input
              v-else
              ref="composer"
              v-model="draft"
              maxlength="4000"
              placeholder="Fale com o Pingo…"
              aria-label="Sua mensagem"
              autocomplete="off"
              :disabled="busy"
            />
            <button v-if="busy" type="button" class="stop" @click="cancelGeneration">Parar</button>
            <button v-else type="submit" class="send" :disabled="!draft.trim()">Enviar</button>
          </form>
          <div v-if="error" class="error-box" role="alert">
            <p class="error">{{ error }}</p>
            <div class="error-box__actions">
              <button v-if="canRetry" type="button" class="inline-btn" @click="send(true)">Tentar novamente</button>
              <button
                v-if="hasNativeBridge && (errorCode === 'OLLAMA_UNAVAILABLE' || errorCode === 'MODEL_NOT_FOUND')"
                type="button"
                class="inline-btn"
                @click="toggleSettings"
              >
                Configurar
              </button>
              <button
                v-if="hasNativeBridge && (errorCode === 'OLLAMA_UNAVAILABLE' || errorCode === 'MODEL_NOT_FOUND')"
                type="button"
                class="inline-btn"
                @click="switchModeQuick('demo')"
              >
                Usar modo demo
              </button>
            </div>
          </div>
        </div>
      </div>

      <footer class="panel__footer">{{ footerText }}</footer>
    </section>
    <button
      v-if="!chatMode"
      ref="mascotButton"
      class="mascot-button no-drag"
      :class="{ 'mascot-button--dragging': dragging }"
      type="button"
      :aria-label="mascotAriaLabel"
      :aria-expanded="expanded"
      :title="expanded ? 'Recolher Pingo (arraste para mover)' : 'Abrir Pingo (arraste para mover)'"
      @pointerdown="onMascotPointerDown"
      @pointermove="onMascotPointerMove"
      @pointerup="finishPointerDrag"
      @pointercancel="finishPointerDrag"
      @click="onMascotClick"
    >
      <Mascot :mood="mood" :muted="muted" />
    </button>
  </main>
</template>
