const crypto = require('node:crypto')
const {
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_LENGTH,
  PINGO_SYSTEM_PROMPT,
  deleteFileIfExists,
  loadChatConfig,
  loadChatHistory,
  saveChatConfig,
  saveChatHistory,
  validateChatConfigPatch,
} = require('./config.cjs')
const { buildPromptMessages } = require('./context.cjs')
const { createDemoProvider, createOllamaProvider } = require('./providers.cjs')

function createChatService(options = {}) {
  const configFilePath = options.configFilePath || null
  const historyFilePath = options.historyFilePath || null
  const contextService = options.contextService || null
  const providerFactory = options.providerFactory || defaultProviderFactory

  let config = configFilePath ? loadChatConfig(configFilePath) : loadChatConfig('')
  let history = config.persistHistory && historyFilePath ? loadChatHistory(historyFilePath) : []
  let lastMetrics = null
  let activeRequest = null

  function defaultProviderFactory(currentConfig) {
    if (currentConfig.mode === 'demo') {
      return createDemoProvider()
    }
    return createOllamaProvider({
      endpoint: currentConfig.endpoint,
      model: currentConfig.model,
      responseMode: currentConfig.responseMode,
      contextTokens: currentConfig.contextTokens,
      timeoutMs: currentConfig.timeoutMs,
    })
  }

  function persistHistoryIfEnabled() {
    if (!historyFilePath) return
    if (config.persistHistory) {
      saveChatHistory(historyFilePath, history)
    }
  }

  function getState() {
    return {
      config: { ...config },
      history: history.map((msg) => ({ ...msg })),
      busy: activeRequest !== null,
      lastMetrics: lastMetrics ? { ...lastMetrics } : null,
    }
  }

  function updateConfig(patch) {
    const validated = validateChatConfigPatch(patch)
    if (!validated.ok) {
      return { ok: false, error: validated.error, config: { ...config } }
    }
    const prevPersist = config.persistHistory
    const nextConfig = { ...config, ...validated.patch }
    config = configFilePath ? saveChatConfig(configFilePath, nextConfig) : nextConfig

    if (historyFilePath) {
      if (prevPersist && !config.persistHistory) {
        deleteFileIfExists(historyFilePath)
      } else if (!prevPersist && config.persistHistory) {
        saveChatHistory(historyFilePath, history)
      }
    }

    return { ok: true, config: { ...config } }
  }

  async function checkHealth() {
    const provider = providerFactory(config)
    return provider.checkHealth()
  }

  function cancel(requestId) {
    if (!activeRequest) return { ok: true, cancelled: false }
    if (requestId && activeRequest.requestId !== requestId) {
      return { ok: true, cancelled: false }
    }
    activeRequest.controller.abort(new Error('ABORTED'))
    return { ok: true, cancelled: true }
  }

  function clearHistory() {
    cancel()
    history = []
    lastMetrics = null
    if (historyFilePath) {
      deleteFileIfExists(historyFilePath)
    }
    return { ok: true }
  }

  function sendMessage(payload, onEvent) {
    if (activeRequest) {
      return {
        ok: false,
        code: 'BUSY',
        error: 'Já existe uma resposta em andamento. Aguarde ou cancele antes de enviar outra mensagem.',
      }
    }

    const isRetry = Boolean(payload && typeof payload === 'object' && payload.retry === true)
    let userMessage

    if (isRetry) {
      const last = history[history.length - 1]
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
      history = [...history, userMessage].slice(-MAX_HISTORY_MESSAGES)
      persistHistoryIfEnabled()
    }

    const requestId = crypto.randomUUID()
    const assistantMessageId = crypto.randomUUID()
    const controller = new AbortController()
    const snapshotConfig = { ...config }
    const snapshotHistory = history.map((m) => ({ ...m }))

    const provider = providerFactory(snapshotConfig)

    const runPromise = (async () => {
      let accumulated = ''
      let retrievedSources = []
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

        const prompt = buildPromptMessages(snapshotHistory, {
          systemPrompt: PINGO_SYSTEM_PROMPT,
          maxContextTokens: snapshotConfig.contextTokens,
          contextBlock,
        })

        for await (const event of provider.stream(prompt.messages, controller.signal, {
          estimatedTokens: prompt.estimatedTokens,
          truncatedMessages: prompt.truncatedMessages,
        })) {
          if (event.type === 'delta') {
            accumulated += event.content
            if (typeof onEvent === 'function') {
              onEvent({
                requestId,
                messageId: assistantMessageId,
                type: 'delta',
                content: event.content,
              })
            }
          } else if (event.type === 'done') {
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
              history = [...history, entry].slice(-MAX_HISTORY_MESSAGES)
              persistHistoryIfEnabled()
            }
            lastMetrics = event.metrics || null
            if (typeof onEvent === 'function') {
              onEvent({
                requestId,
                messageId: assistantMessageId,
                type: 'done',
                metrics: lastMetrics,
                sources: retrievedSources,
              })
            }
            return
          } else if (event.type === 'error') {
            if (event.code === 'ABORTED' && accumulated.trim()) {
              history = [
                ...history,
                {
                  id: assistantMessageId,
                  role: 'assistant',
                  text: accumulated.trim(),
                  createdAt: Date.now(),
                },
              ].slice(-MAX_HISTORY_MESSAGES)
              persistHistoryIfEnabled()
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
      done: runPromise,
    }
  }

  return {
    getState,
    updateConfig,
    checkHealth,
    sendMessage,
    cancel,
    clearHistory,
  }
}

module.exports = {
  createChatService,
}
