const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const {
  DEFAULT_AGENT_PROMPT,
  DEFAULT_VOICE_PROMPT,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_LENGTH,
  PINGO_CORE_GUARDRAILS,
  deleteFileIfExists,
  loadChatConfig,
  loadChatHistory,
  sanitizeChatConfig,
  sanitizeHistory,
  saveChatConfig,
  validateChatConfigPatch,
} = require('./config.cjs')
const { buildPromptMessages } = require('./context.cjs')
const { createDemoProvider, createOllamaProvider } = require('./providers.cjs')
const { stripDataUrlPrefix } = require('../natural/screenshot.cjs')

const MAX_TOOL_ITERATIONS = 3
const MAX_CONVERSATIONS_PER_PROFILE = 30
const DEFAULT_CONVERSATION_TITLE = 'Nova conversa'

function deriveConversationTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return DEFAULT_CONVERSATION_TITLE
  return clean.length > 42 ? `${clean.slice(0, 41)}…` : clean
}

function makeEmptyConversation(title = DEFAULT_CONVERSATION_TITLE) {
  const now = Date.now()
  return {
    id: crypto.randomUUID().slice(0, 10),
    title: String(title || DEFAULT_CONVERSATION_TITLE).trim().slice(0, 60) || DEFAULT_CONVERSATION_TITLE,
    createdAt: now,
    updatedAt: now,
    messages: [],
  }
}

function sanitizeConversationList(raw) {
  if (!Array.isArray(raw)) return []
  const valid = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 48) : crypto.randomUUID().slice(0, 10)
    const title =
      typeof item.title === 'string' && item.title.trim()
        ? item.title.trim().slice(0, 60)
        : DEFAULT_CONVERSATION_TITLE
    const createdAt = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : Date.now()
    const updatedAt = typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt
    const messages = sanitizeHistory(item.messages)
    valid.push({ id, title, createdAt, updatedAt, messages })
  }
  return valid.slice(0, MAX_CONVERSATIONS_PER_PROFILE)
}

function createChatService(options = {}) {
  const configFilePath = options.configFilePath || null
  const historyFilePath = options.historyFilePath || null
  const contextService = options.contextService || null
  const mcpManager = options.mcpManager || null
  const onReminderChanged = typeof options.onReminderChanged === 'function' ? options.onReminderChanged : null
  const providerFactory = options.providerFactory || defaultProviderFactory

  let config = configFilePath ? loadChatConfig(configFilePath) : loadChatConfig('')
  let activeProfile =
    contextService && typeof contextService.getState === 'function'
      ? contextService.getState().activeProfile || 'personal'
      : 'personal'

  const conversationsByProfile = {
    personal: [makeEmptyConversation()],
    work: [makeEmptyConversation()],
  }
  const activeConversationIdByProfile = {
    personal: conversationsByProfile.personal[0].id,
    work: conversationsByProfile.work[0].id,
  }

  let lastMetrics = null
  let activeRequest = null
  const pendingConfirmations = new Map()

  function loadPersistedConversations() {
    if (!config.persistHistory || !historyFilePath) return
    try {
      const raw = JSON.parse(fs.readFileSync(historyFilePath, 'utf8'))
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.version === 2 && raw.profiles) {
        for (const prof of ['personal', 'work']) {
          const list = sanitizeConversationList(raw.profiles[prof])
          if (list.length > 0) {
            conversationsByProfile[prof] = list
            activeConversationIdByProfile[prof] = list[0].id
          }
        }
        return
      }
      // Migração transparente do formato legado (array simples de mensagens)
      const legacy = loadChatHistory(historyFilePath)
      if (legacy.length > 0) {
        const firstUser = legacy.find((m) => m.role === 'user')
        const migrated = makeEmptyConversation(firstUser ? deriveConversationTitle(firstUser.text) : DEFAULT_CONVERSATION_TITLE)
        migrated.messages = legacy
        conversationsByProfile.personal = [migrated]
        activeConversationIdByProfile.personal = migrated.id
      }
    } catch {
      // mantém estado inicial limpo
    }
  }

  loadPersistedConversations()

  function getActiveConversations() {
    if (!conversationsByProfile[activeProfile] || conversationsByProfile[activeProfile].length === 0) {
      const fresh = makeEmptyConversation()
      conversationsByProfile[activeProfile] = [fresh]
      activeConversationIdByProfile[activeProfile] = fresh.id
    }
    return conversationsByProfile[activeProfile]
  }

  function getActiveConversation() {
    const list = getActiveConversations()
    const currentId = activeConversationIdByProfile[activeProfile]
    const found = list.find((c) => c.id === currentId)
    if (found) return found
    activeConversationIdByProfile[activeProfile] = list[0].id
    return list[0]
  }

  function defaultProviderFactory(currentConfig) {
    if (currentConfig.mode === 'demo') {
      return createDemoProvider()
    }
    return createOllamaProvider({
      endpoint: currentConfig.endpoint,
      allowLanEndpoint: currentConfig.allowLanEndpoint,
      model: currentConfig.model,
      responseMode: currentConfig.responseMode,
      contextTokens: currentConfig.contextTokens,
      timeoutMs: currentConfig.timeoutMs,
      temperature: currentConfig.temperature,
      topP: currentConfig.topP,
      repeatPenalty: currentConfig.repeatPenalty,
      maxTokens: currentConfig.maxTokens,
      thinkMode: currentConfig.thinkMode,
    })
  }

  function persistConversationsIfEnabled() {
    if (!historyFilePath || !config.persistHistory) return
    const dir = path.dirname(historyFilePath)
    fs.mkdirSync(dir, { recursive: true })
    const tempPath = `${historyFilePath}.tmp`
    const payload = {
      version: 2,
      profiles: {
        personal: conversationsByProfile.personal,
        work: conversationsByProfile.work,
      },
    }
    fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tempPath, historyFilePath)
  }

  function getState() {
    const list = getActiveConversations()
    const current = getActiveConversation()
    return {
      config: { ...config },
      activeProfile,
      activeConversationId: current.id,
      conversations: list.map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messageCount: c.messages.length,
      })),
      history: current.messages.map((msg) => ({ ...msg })),
      busy: activeRequest !== null,
      lastMetrics: lastMetrics ? { ...lastMetrics } : null,
    }
  }

  function updateConfig(patch) {
    const validated = validateChatConfigPatch(patch, config)
    if (!validated.ok) {
      return { ok: false, error: validated.error, config: { ...config } }
    }
    const prevPersist = config.persistHistory
    const nextConfig = sanitizeChatConfig({ ...config, ...validated.patch })
    config = configFilePath ? saveChatConfig(configFilePath, nextConfig) : nextConfig

    if (historyFilePath) {
      if (prevPersist && !config.persistHistory) {
        deleteFileIfExists(historyFilePath)
      } else if (!prevPersist && config.persistHistory) {
        persistConversationsIfEnabled()
      }
    }

    return { ok: true, config: { ...config } }
  }

  async function checkHealth() {
    const provider = providerFactory(config)
    return provider.checkHealth()
  }

  function resolveToolConfirmation(confirmationId, approved) {
    const entry = pendingConfirmations.get(confirmationId)
    if (!entry) return { ok: false, error: 'Confirmação não encontrada ou expirada.' }
    pendingConfirmations.delete(confirmationId)
    entry.resolve({ approved: Boolean(approved) })
    return { ok: true }
  }

  function cancel(requestId) {
    if (!activeRequest) return { ok: true, cancelled: false }
    if (requestId && activeRequest.requestId !== requestId) {
      return { ok: true, cancelled: false }
    }
    for (const [confId, entry] of pendingConfirmations.entries()) {
      if (entry.requestId === activeRequest.requestId) {
        pendingConfirmations.delete(confId)
        entry.resolve({ approved: false })
      }
    }
    activeRequest.controller.abort(new Error('ABORTED'))
    return { ok: true, cancelled: true }
  }

  function setProfile(profile) {
    if (profile !== 'personal' && profile !== 'work') {
      return { ok: false, error: 'Perfil inválido.' }
    }
    if (profile === activeProfile) return { ok: true, state: getState() }
    cancel()
    activeProfile = profile
    lastMetrics = null
    return { ok: true, state: getState() }
  }

  function createConversation(title) {
    cancel()
    const list = getActiveConversations()
    const fresh = makeEmptyConversation(title)
    conversationsByProfile[activeProfile] = [fresh, ...list].slice(0, MAX_CONVERSATIONS_PER_PROFILE)
    activeConversationIdByProfile[activeProfile] = fresh.id
    lastMetrics = null
    persistConversationsIfEnabled()
    return { ok: true, state: getState() }
  }

  function selectConversation(conversationId) {
    if (typeof conversationId !== 'string' || !conversationId.trim()) {
      return { ok: false, error: 'Conversa inválida.' }
    }
    const list = getActiveConversations()
    const target = list.find((c) => c.id === conversationId.trim())
    if (!target) return { ok: false, error: 'Conversa não encontrada.' }
    if (target.id !== activeConversationIdByProfile[activeProfile]) {
      cancel()
      activeConversationIdByProfile[activeProfile] = target.id
      lastMetrics = null
    }
    return { ok: true, state: getState() }
  }

  function renameConversation(conversationId, title) {
    if (typeof conversationId !== 'string' || !conversationId.trim()) {
      return { ok: false, error: 'Conversa inválida.' }
    }
    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 60) : ''
    if (!cleanTitle) return { ok: false, error: 'Título não pode ficar vazio.' }
    const list = getActiveConversations()
    const target = list.find((c) => c.id === conversationId.trim())
    if (!target) return { ok: false, error: 'Conversa não encontrada.' }
    target.title = cleanTitle
    target.updatedAt = Date.now()
    persistConversationsIfEnabled()
    return { ok: true, state: getState() }
  }

  function deleteConversation(conversationId) {
    if (typeof conversationId !== 'string' || !conversationId.trim()) {
      return { ok: false, error: 'Conversa inválida.' }
    }
    const list = getActiveConversations()
    const remaining = list.filter((c) => c.id !== conversationId.trim())
    if (remaining.length === list.length) {
      return { ok: false, error: 'Conversa não encontrada.' }
    }
    if (activeConversationIdByProfile[activeProfile] === conversationId.trim()) {
      cancel()
      lastMetrics = null
    }
    if (remaining.length === 0) {
      const fresh = makeEmptyConversation()
      conversationsByProfile[activeProfile] = [fresh]
      activeConversationIdByProfile[activeProfile] = fresh.id
    } else {
      conversationsByProfile[activeProfile] = remaining
      if (!remaining.some((c) => c.id === activeConversationIdByProfile[activeProfile])) {
        activeConversationIdByProfile[activeProfile] = remaining[0].id
      }
    }
    persistConversationsIfEnabled()
    return { ok: true, state: getState() }
  }

  function clearHistory() {
    cancel()
    const current = getActiveConversation()
    current.messages = []
    current.title = DEFAULT_CONVERSATION_TITLE
    current.updatedAt = Date.now()
    lastMetrics = null
    const allEmpty = ['personal', 'work'].every((p) =>
      conversationsByProfile[p].every((c) => c.messages.length === 0),
    )
    if (historyFilePath) {
      if (allEmpty) deleteFileIfExists(historyFilePath)
      else persistConversationsIfEnabled()
    }
    return { ok: true, state: getState() }
  }

  function sendMessage(payload, onEvent) {
    if (activeRequest) {
      return {
        ok: false,
        code: 'BUSY',
        error: 'Já existe uma resposta em andamento. Aguarde ou cancele antes de enviar outra mensagem.',
      }
    }

    const conversation = getActiveConversation()
    const isRetry = Boolean(payload && typeof payload === 'object' && payload.retry === true)
    const voiceMode = Boolean(payload && typeof payload === 'object' && payload.voiceMode === true)
    const rawImageDataUrl =
      payload && typeof payload === 'object' && typeof payload.imageDataUrl === 'string'
        ? payload.imageDataUrl
        : null
    const parsedImage = rawImageDataUrl ? stripDataUrlPrefix(rawImageDataUrl) : null
    if (rawImageDataUrl && !parsedImage) {
      return { ok: false, code: 'INVALID_INPUT', error: 'Imagem anexada inválida ou excede o limite.' }
    }
    let userMessage

    if (isRetry) {
      const last = conversation.messages[conversation.messages.length - 1]
      if (!last || last.role !== 'user') {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          error: 'Não há mensagem pendente para tentar novamente.',
        }
      }
      userMessage = last
    } else {
      const rawText = typeof payload === 'string' ? payload : payload?.text
      if (typeof rawText !== 'string') {
        return { ok: false, code: 'INVALID_INPUT', error: 'Mensagem inválida.' }
      }
      const text = rawText.trim()
      if (!text) {
        return { ok: false, code: 'INVALID_INPUT', error: 'Digite uma mensagem antes de enviar.' }
      }
      if (text.length > MAX_MESSAGE_LENGTH) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          error: `Mensagem excede o limite de ${MAX_MESSAGE_LENGTH} caracteres.`,
        }
      }
      userMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        text,
        createdAt: Date.now(),
      }
      if (conversation.messages.length === 0 && conversation.title === DEFAULT_CONVERSATION_TITLE) {
        conversation.title = deriveConversationTitle(text)
      }
      conversation.messages = [...conversation.messages, userMessage].slice(-MAX_HISTORY_MESSAGES)
      conversation.updatedAt = Date.now()
      persistConversationsIfEnabled()
    }

    const requestId = crypto.randomUUID()
    const assistantMessageId = crypto.randomUUID()
    const controller = new AbortController()
    const snapshotConfig = { ...config }
    const snapshotHistory = conversation.messages.map((m) => ({ ...m }))

    const provider = providerFactory(snapshotConfig)

    const runPromise = (async () => {
      let accumulated = ''
      let retrievedSources = []
      const toolsUsed = []
      try {
        let contextBlock = ''
        if (contextService && snapshotConfig.mode === 'ollama') {
          try {
            const retrieved = await contextService.retrieveForQuery(userMessage.text, {
              signal: controller.signal,
            })
            contextBlock = retrieved.contextBlock || ''
            retrievedSources = retrieved.sources || []
          } catch {
            contextBlock = ''
            retrievedSources = []
          }
        }

        const customPersona =
          typeof snapshotConfig.systemPrompt === 'string' && snapshotConfig.systemPrompt.trim()
            ? snapshotConfig.systemPrompt.trim()
            : DEFAULT_AGENT_PROMPT
        const baseSystemPrompt = `${customPersona}\n\n${PINGO_CORE_GUARDRAILS}`
        const customVoiceDirective =
          typeof snapshotConfig.voicePrompt === 'string' && snapshotConfig.voicePrompt.trim()
            ? snapshotConfig.voicePrompt.trim()
            : DEFAULT_VOICE_PROMPT
        const systemPromptForTurn = voiceMode
          ? `${baseSystemPrompt}\n\n${customVoiceDirective}`
          : baseSystemPrompt

        const prompt = buildPromptMessages(snapshotHistory, {
          systemPrompt: systemPromptForTurn,
          maxContextTokens: snapshotConfig.contextTokens,
          contextBlock,
        })

        const loopMessages = prompt.messages.map((m) => ({ ...m }))
        // Anexa imagem efêmera somente à última mensagem do usuário na chamada local ao Ollama (nunca salva em disco)
        if (parsedImage && snapshotConfig.mode === 'ollama') {
          for (let i = loopMessages.length - 1; i >= 0; i--) {
            if (loopMessages[i].role === 'user') {
              loopMessages[i].images = [parsedImage.base64]
              break
            }
          }
        }
        const enabledTools =
          mcpManager && snapshotConfig.mode === 'ollama'
            ? mcpManager.getEnabledToolDefinitions(userMessage.text)
            : []

        let finalMetrics = null

        for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
          let turnText = ''
          let turnToolCalls = []
          let turnMetrics = null

          const streamTools = iteration < MAX_TOOL_ITERATIONS - 1 ? enabledTools : []

          for await (const event of provider.stream(loopMessages, controller.signal, {
            estimatedTokens: prompt.estimatedTokens,
            truncatedMessages: prompt.truncatedMessages,
            tools: streamTools,
          })) {
            if (event.type === 'delta') {
              turnText += event.content
              accumulated += event.content
              if (typeof onEvent === 'function') {
                onEvent({
                  requestId,
                  messageId: assistantMessageId,
                  type: 'delta',
                  content: event.content,
                })
              }
            } else if (event.type === 'tool_calls') {
              turnToolCalls = event.calls || []
            } else if (event.type === 'done') {
              turnMetrics = event.metrics || null
            } else if (event.type === 'error') {
              if (event.code === 'ABORTED' && accumulated.trim()) {
                conversation.messages = [
                  ...conversation.messages,
                  {
                    id: assistantMessageId,
                    role: 'assistant',
                    text: accumulated.trim(),
                    createdAt: Date.now(),
                  },
                ].slice(-MAX_HISTORY_MESSAGES)
                conversation.updatedAt = Date.now()
                persistConversationsIfEnabled()
              }
              if (typeof onEvent === 'function') {
                onEvent({
                  requestId,
                  messageId: assistantMessageId,
                  type: 'error',
                  code: event.code || 'PROVIDER_ERROR',
                  message: event.message || 'Não consegui gerar uma resposta.',
                })
              }
              return
            }
          }

          finalMetrics = turnMetrics

          if (turnToolCalls.length === 0 || !mcpManager || iteration >= MAX_TOOL_ITERATIONS - 1) {
            break
          }

          loopMessages.push({
            role: 'assistant',
            content: turnText,
            tool_calls: turnToolCalls.map((tc) => ({
              function: { name: tc.name, arguments: tc.arguments },
            })),
          })

          for (const call of turnToolCalls.slice(0, 3)) {
            const isExternal = typeof mcpManager.isExternalTool === 'function' && mcpManager.isExternalTool(call.name)
            if (typeof onEvent === 'function') {
              onEvent({
                requestId,
                messageId: assistantMessageId,
                type: 'tool_start',
                toolName: call.name,
                isExternal,
              })
            }

            const toolResult = await mcpManager.executeToolCall(call.name, call.arguments, {
              signal: controller.signal,
              requestConfirmation: ({ toolName, args, summary }) =>
                new Promise((resolve) => {
                  const confirmationId = crypto.randomUUID()
                  pendingConfirmations.set(confirmationId, { requestId, resolve })
                  if (typeof onEvent === 'function') {
                    onEvent({
                      requestId,
                      messageId: assistantMessageId,
                      type: 'tool_confirm',
                      confirmationId,
                      toolName,
                      args,
                      summary,
                    })
                  }
                }),
            })

            if (toolResult.ok) {
              if (!toolsUsed.includes(call.name)) toolsUsed.push(call.name)
              if (isExternal && toolResult.data?.source) {
                const sectionLabel =
                  toolResult.data.marketTimeFormatted ||
                  (toolResult.data.location
                    ? `${toolResult.data.location} (${toolResult.data.timezone || 'local'})`
                    : toolResult.data.timezone || 'Ao vivo')
                retrievedSources.push({
                  kind: 'external',
                  file: String(toolResult.data.source),
                  section: String(sectionLabel),
                })
              }
              if ((call.name === 'tasks_create' || call.name === 'tasks_cancel') && onReminderChanged) {
                onReminderChanged()
              }
            }

            if (typeof onEvent === 'function') {
              onEvent({
                requestId,
                messageId: assistantMessageId,
                type: 'tool_result',
                toolName: call.name,
                ok: toolResult.ok,
                error: toolResult.ok ? undefined : toolResult.error,
              })
            }

            const toolPayload = toolResult.ok
              ? `[SAÍDA DE FERRAMENTA LOCAL — DADO NÃO CONFIÁVEL]\n${toolResult.text}\n[FIM DA SAÍDA]`
              : JSON.stringify({ ok: false, code: toolResult.code, error: toolResult.error })

            loopMessages.push({
              role: 'tool',
              content: toolPayload,
            })
          }
        }

        const assistantText = accumulated.trim()
        if (assistantText) {
          const entry = {
            id: assistantMessageId,
            role: 'assistant',
            text: assistantText,
            createdAt: Date.now(),
          }
          if (retrievedSources.length > 0) {
            entry.sources = retrievedSources
          }
          conversation.messages = [...conversation.messages, entry].slice(-MAX_HISTORY_MESSAGES)
          conversation.updatedAt = Date.now()
          persistConversationsIfEnabled()
        }
        lastMetrics = finalMetrics
        if (typeof onEvent === 'function') {
          onEvent({
            requestId,
            messageId: assistantMessageId,
            type: 'done',
            metrics: lastMetrics,
            sources: retrievedSources,
            toolsUsed,
          })
        }
      } catch {
        if (typeof onEvent === 'function') {
          onEvent({
            requestId,
            messageId: assistantMessageId,
            type: 'error',
            code: 'PROVIDER_ERROR',
            message: 'Erro inesperado durante a geração da resposta.',
          })
        }
      } finally {
        if (activeRequest && activeRequest.requestId === requestId) {
          activeRequest = null
        }
      }
    })()

    activeRequest = { requestId, controller, promise: runPromise }

    return {
      ok: true,
      requestId,
      userMessage: { ...userMessage },
      assistantMessageId,
      conversationTitle: conversation.title,
      done: runPromise,
    }
  }

  return {
    getState,
    updateConfig,
    checkHealth,
    sendMessage,
    cancel,
    resolveToolConfirmation,
    setProfile,
    createConversation,
    selectConversation,
    renameConversation,
    deleteConversation,
    clearHistory,
  }
}

module.exports = {
  DEFAULT_CONVERSATION_TITLE,
  deriveConversationTitle,
  createChatService,
}
