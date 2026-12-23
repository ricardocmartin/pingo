const { performance } = require('node:perf_hooks')
const {
  DEFAULT_CONTEXT_TOKENS,
  DEFAULT_TIMEOUT_MS,
  RESPONSE_MODE_PROFILES,
  normalizeOllamaEndpoint,
} = require('./config.cjs')

const HEALTH_TIMEOUT_MS = 4000

function getProcessMemoryMb() {
  return Math.round(process.memoryUsage().rss / (1024 * 1024))
}

function demoReplyText(message) {
  const normalized = String(message || '').toLocaleLowerCase('pt-BR').trim()
  if (!normalized) return 'Pode me contar o que você precisa?'
  if (/lemb(r|rete)|agend|marcar/.test(normalized)) {
    return 'Quero muito aprender a fazer isso! Por enquanto não consigo agendar tarefas de verdade.'
  }
  if (/clima|tempo|chover|cotação|ibovespa/.test(normalized)) {
    return 'Ainda não tenho acesso a dados atualizados. Essa habilidade está no meu plano de evolução.'
  }
  if (/^(oi|olá|ola|bom dia|boa tarde|boa noite)[!\s,.?]*$/.test(normalized)) {
    return 'Oi! Que bom ter você por aqui. Como posso ajudar?'
  }
  if (/arquivo|memória|cpu|disco|computador/.test(normalized)) {
    return 'Ainda não tenho acesso ao seu computador nem aos seus arquivos. Tudo isso chegará com as ferramentas locais.'
  }
  return 'Entendi! Estou no modo demonstração, sem IA local ativa. Você pode ativar o Ollama local nas configurações quando quiser.'
}

function isModelInstalled(installedModels, requestedModel) {
  if (!Array.isArray(installedModels) || !requestedModel) return false
  const target = requestedModel.trim().toLowerCase()
  return installedModels.some((entry) => {
    const normalized = String(entry || '').trim().toLowerCase()
    if (normalized === target) return true
    if (!target.includes(':') && normalized === `${target}:latest`) return true
    return false
  })
}

function createCombinedSignal(externalSignal, timeoutMs) {
  const controller = new AbortController()
  let timedOut = false
  let timer

  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort(new Error('TIMEOUT'))
    }, timeoutMs)
  }

  const onExternalAbort = () => {
    controller.abort(externalSignal.reason || new Error('ABORTED'))
  }

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort()
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer) clearTimeout(timer)
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
    },
  }
}

function createOllamaProvider(options = {}) {
  const allowLanEndpoint = Boolean(options.allowLanEndpoint)
  const endpoint = normalizeOllamaEndpoint(options.endpoint, allowLanEndpoint)
  const model = typeof options.model === 'string' ? options.model.trim() : ''
  const responseMode =
    options.responseMode && RESPONSE_MODE_PROFILES[options.responseMode]
      ? options.responseMode
      : 'default'
  const profile = RESPONSE_MODE_PROFILES[responseMode]
  const rawContextTokens =
    typeof options.contextTokens === 'number' && Number.isFinite(options.contextTokens)
      ? Math.round(options.contextTokens)
      : DEFAULT_CONTEXT_TOKENS
  const contextTokens = Math.min(rawContextTokens, profile.contextCap)
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
      ? Math.round(options.timeoutMs)
      : DEFAULT_TIMEOUT_MS
  const temperature =
    typeof options.temperature === 'number' && Number.isFinite(options.temperature)
      ? Number(Math.max(0, Math.min(2, options.temperature)).toFixed(2))
      : profile.temperature
  const topP =
    typeof options.topP === 'number' && Number.isFinite(options.topP)
      ? Number(Math.max(0.1, Math.min(1, options.topP)).toFixed(2))
      : null
  const repeatPenalty =
    typeof options.repeatPenalty === 'number' && Number.isFinite(options.repeatPenalty)
      ? Number(Math.max(1, Math.min(1.5, options.repeatPenalty)).toFixed(2))
      : null
  const maxTokens =
    typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens >= 32
      ? Math.round(options.maxTokens)
      : profile.maxTokens
  const thinkEnabled =
    options.thinkMode === 'on' ? true : options.thinkMode === 'off' ? false : profile.think
  const fetchImpl = options.fetchImpl || globalThis.fetch

  return {
    name: 'ollama',

    async checkHealth(externalSignal) {
      if (!endpoint) {
        return {
          ok: false,
          reachable: false,
          models: [],
          modelInstalled: false,
          code: 'INVALID_ENDPOINT',
          message: 'Endpoint inválido. Use um endereço local (127.0.0.1 ou localhost).',
        }
      }
      const combined = createCombinedSignal(externalSignal, HEALTH_TIMEOUT_MS)
      try {
        const response = await fetchImpl(`${endpoint}/api/tags`, {
          method: 'GET',
          signal: combined.signal,
        })
        if (!response.ok) {
          return {
            ok: false,
            reachable: false,
            models: [],
            modelInstalled: false,
            code: 'OLLAMA_UNAVAILABLE',
            message: `Ollama respondeu com status ${response.status}.`,
          }
        }
        const data = await response.json()
        const models = Array.isArray(data?.models)
          ? data.models.map((item) => item?.name).filter((name) => typeof name === 'string' && name.trim())
          : []
        const installed = isModelInstalled(models, model)
        if (!installed) {
          return {
            ok: false,
            reachable: true,
            models,
            modelInstalled: false,
            code: 'MODEL_NOT_FOUND',
            message: `Modelo "${model}" não encontrado no Ollama local. Instale manualmente com: ollama pull ${model}`,
          }
        }
        return {
          ok: true,
          reachable: true,
          models,
          modelInstalled: true,
        }
      } catch (err) {
        if (combined.didTimeout()) {
          return {
            ok: false,
            reachable: false,
            models: [],
            modelInstalled: false,
            code: 'TIMEOUT',
            message: `Tempo esgotado ao verificar o Ollama em ${endpoint}.`,
          }
        }
        if (externalSignal?.aborted) {
          return {
            ok: false,
            reachable: false,
            models: [],
            modelInstalled: false,
            code: 'ABORTED',
            message: 'Verificação cancelada.',
          }
        }
        return {
          ok: false,
          reachable: false,
          models: [],
          modelInstalled: false,
          code: 'OLLAMA_UNAVAILABLE',
          message: `Ollama indisponível em ${endpoint}. Inicie o Ollama local ou use o modo demonstração.`,
        }
      } finally {
        combined.cleanup()
      }
    },

    async *stream(messages, externalSignal, meta = {}) {
      if (!endpoint) {
        yield {
          type: 'error',
          code: 'INVALID_ENDPOINT',
          message: 'Endpoint inválido. Apenas endereços locais (127.0.0.1 ou localhost) são aceitos.',
        }
        return
      }
      if (!model) {
        yield {
          type: 'error',
          code: 'MODEL_NOT_FOUND',
          message: 'Nenhum modelo configurado.',
        }
        return
      }

      const startedAt = performance.now()
      let firstTokenAt = null
      let promptTokens = null
      let completionTokens = null
      let tokensPerSecond = null

      const combined = createCombinedSignal(externalSignal, timeoutMs)
      const requestedTools = Array.isArray(meta.tools) && meta.tools.length > 0 ? meta.tools : null

      try {
        const buildRequestBody = (includeThink, includeTools) => {
          const ollamaOptions = {
            num_ctx: contextTokens,
            temperature,
          }
          if (topP !== null) {
            ollamaOptions.top_p = topP
          }
          if (repeatPenalty !== null) {
            ollamaOptions.repeat_penalty = repeatPenalty
          }
          if (maxTokens !== null) {
            ollamaOptions.num_predict = maxTokens
          }
          const payload = {
            model,
            messages,
            stream: true,
            options: ollamaOptions,
          }
          if (includeThink) {
            payload.think = thinkEnabled
          }
          if (includeTools && requestedTools) {
            payload.tools = requestedTools
          }
          return payload
        }

        let includeThink = true
        let includeTools = Boolean(requestedTools)
        let response
        let errorDetail = ''

        for (let attempt = 0; attempt < 3; attempt++) {
          errorDetail = ''
          response = await fetchImpl(`${endpoint}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildRequestBody(includeThink, includeTools)),
            signal: combined.signal,
          })
          if (response.ok) break
          try {
            const payload = await response.json()
            if (payload && typeof payload.error === 'string') {
              errorDetail = payload.error
            }
          } catch {
            // Ignora corpo não JSON
          }
          if (response.status === 400 && includeThink && /think/i.test(errorDetail)) {
            includeThink = false
            continue
          }
          if (response.status === 400 && includeTools && /tools?/i.test(errorDetail)) {
            includeTools = false
            continue
          }
          break
        }

        if (!response.ok) {
          if (response.status === 404 || /not found/i.test(errorDetail)) {
            yield {
              type: 'error',
              code: 'MODEL_NOT_FOUND',
              message: `O modelo "${model}" não está instalado no Ollama. Instale com: ollama pull ${model}`,
            }
            return
          }
          yield {
            type: 'error',
            code: 'PROVIDER_ERROR',
            message: errorDetail
              ? `Erro do Ollama: ${errorDetail}`
              : `Ollama retornou erro HTTP ${response.status}.`,
          }
          return
        }

        if (!response.body || typeof response.body.getReader !== 'function') {
          yield {
            type: 'error',
            code: 'PROVIDER_ERROR',
            message: 'Resposta do Ollama não suportou streaming.',
          }
          return
        }

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        const collectedToolCalls = []

        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })

          let newlineIndex = buffer.indexOf('\n')
          while (newlineIndex !== -1) {
            const line = buffer.slice(0, newlineIndex).trim()
            buffer = buffer.slice(newlineIndex + 1)
            newlineIndex = buffer.indexOf('\n')

            if (!line) continue
            let chunk
            try {
              chunk = JSON.parse(line)
            } catch {
              continue
            }

            if (chunk.error) {
              const code = /not found/i.test(String(chunk.error)) ? 'MODEL_NOT_FOUND' : 'PROVIDER_ERROR'
              yield {
                type: 'error',
                code,
                message:
                  code === 'MODEL_NOT_FOUND'
                    ? `O modelo "${model}" não está instalado no Ollama. Instale com: ollama pull ${model}`
                    : `Erro do Ollama: ${chunk.error}`,
              }
              return
            }

            const delta = typeof chunk?.message?.content === 'string' ? chunk.message.content : ''
            if (delta) {
              if (firstTokenAt === null) {
                firstTokenAt = performance.now()
              }
              yield { type: 'delta', content: delta }
            }

            if (Array.isArray(chunk?.message?.tool_calls) && chunk.message.tool_calls.length > 0) {
              for (const tc of chunk.message.tool_calls) {
                if (tc?.function?.name) {
                  collectedToolCalls.push({
                    name: String(tc.function.name),
                    arguments: tc.function.arguments ?? {},
                  })
                }
              }
            }

            if (chunk.done) {
              if (typeof chunk.prompt_eval_count === 'number') {
                promptTokens = chunk.prompt_eval_count
              }
              if (typeof chunk.eval_count === 'number') {
                completionTokens = chunk.eval_count
              }
              if (
                typeof chunk.eval_count === 'number' &&
                typeof chunk.eval_duration === 'number' &&
                chunk.eval_duration > 0
              ) {
                tokensPerSecond = Number((chunk.eval_count / (chunk.eval_duration / 1e9)).toFixed(1))
              }
            }
          }
        }

        if (collectedToolCalls.length > 0) {
          yield { type: 'tool_calls', calls: collectedToolCalls }
        }

        const totalMs = Math.max(1, Math.round(performance.now() - startedAt))
        const ttftMs = firstTokenAt !== null ? Math.max(1, Math.round(firstTokenAt - startedAt)) : totalMs
        yield {
          type: 'done',
          metrics: {
            provider: 'ollama',
            model,
            responseMode,
            ttftMs,
            totalMs,
            promptTokens,
            completionTokens,
            tokensPerSecond,
            memoryMb: getProcessMemoryMb(),
            contextTokensEstimate: meta.estimatedTokens ?? null,
            truncatedMessages: meta.truncatedMessages ?? 0,
          },
        }
      } catch (err) {
        if (combined.didTimeout()) {
          yield {
            type: 'error',
            code: 'TIMEOUT',
            message: 'A resposta excedeu o tempo limite. Tente novamente ou reduza o contexto.',
          }
          return
        }
        if (externalSignal?.aborted || err?.name === 'AbortError') {
          yield {
            type: 'error',
            code: 'ABORTED',
            message: 'Geração cancelada.',
          }
          return
        }
        yield {
          type: 'error',
          code: 'OLLAMA_UNAVAILABLE',
          message: `Não consegui conectar ao Ollama em ${endpoint}. Verifique se o serviço local está ativo.`,
        }
      } finally {
        combined.cleanup()
      }
    },
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('ABORTED'))
      return
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('ABORTED'))
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}

function createDemoProvider(options = {}) {
  const chunkDelayMs = typeof options.chunkDelayMs === 'number' ? options.chunkDelayMs : 28

  return {
    name: 'demo',

    async checkHealth() {
      return {
        ok: true,
        reachable: true,
        models: ['demo'],
        modelInstalled: true,
      }
    },

    async *stream(messages, signal, meta = {}) {
      const startedAt = performance.now()
      const lastUser = [...messages].reverse().find((m) => m.role === 'user')
      const reply = demoReplyText(lastUser ? lastUser.content : '')
      const words = reply.split(/(\s+)/).filter(Boolean)
      let firstTokenAt = null

      try {
        for (const word of words) {
          if (chunkDelayMs > 0) {
            await sleep(chunkDelayMs, signal)
          } else if (signal?.aborted) {
            throw new Error('ABORTED')
          }
          if (firstTokenAt === null) {
            firstTokenAt = performance.now()
          }
          yield { type: 'delta', content: word }
        }
        if (collectedToolCalls.length > 0) {
          yield { type: 'tool_calls', calls: collectedToolCalls }
        }

        const totalMs = Math.max(1, Math.round(performance.now() - startedAt))
        const ttftMs = firstTokenAt !== null ? Math.max(1, Math.round(firstTokenAt - startedAt)) : totalMs
        yield {
          type: 'done',
          metrics: {
            provider: 'demo',
            model: 'demo',
            ttftMs,
            totalMs,
            promptTokens: meta.estimatedTokens ?? null,
            completionTokens: words.length,
            tokensPerSecond: null,
            memoryMb: getProcessMemoryMb(),
            contextTokensEstimate: meta.estimatedTokens ?? null,
            truncatedMessages: meta.truncatedMessages ?? 0,
          },
        }
      } catch {
        yield {
          type: 'error',
          code: 'ABORTED',
          message: 'Geração cancelada.',
        }
      }
    },
  }
}

module.exports = {
  demoReplyText,
  isModelInstalled,
  createOllamaProvider,
  createDemoProvider,
}
