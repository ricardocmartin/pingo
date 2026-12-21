const { normalizeLoopbackEndpoint } = require('../llm/config.cjs')

const DEFAULT_EMBED_TIMEOUT_MS = 15000

function cosineSimilarity(a, b) {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    const va = a[i]
    const vb = b[i]
    dot += va * vb
    normA += va * va
    normB += vb * vb
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function createOllamaEmbedder(options = {}) {
  const endpoint = normalizeLoopbackEndpoint(options.endpoint)
  const model = typeof options.model === 'string' ? options.model.trim() : ''
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
      ? Math.round(options.timeoutMs)
      : DEFAULT_EMBED_TIMEOUT_MS
  const fetchImpl = options.fetchImpl || globalThis.fetch

  return {
    model,

    async embed(texts, externalSignal) {
      if (!endpoint) {
        return { ok: false, code: 'INVALID_ENDPOINT', message: 'Endpoint de embeddings inválido.' }
      }
      if (!model) {
        return { ok: false, code: 'MODEL_NOT_FOUND', message: 'Modelo de embeddings não configurado.' }
      }
      if (!Array.isArray(texts) || texts.length === 0) {
        return { ok: true, vectors: [] }
      }

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('TIMEOUT')), timeoutMs)
      const onExternalAbort = () => controller.abort(externalSignal.reason || new Error('ABORTED'))
      if (externalSignal) {
        if (externalSignal.aborted) onExternalAbort()
        else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
      }

      try {
        const res = await fetchImpl(`${endpoint}/api/embed`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, input: texts }),
          signal: controller.signal,
        })
        if (!res.ok) {
          let detail = ''
          try {
            const data = await res.json()
            if (data && typeof data.error === 'string') detail = data.error
          } catch {
            // ignora
          }
          if (res.status === 404 || /not found/i.test(detail)) {
            return {
              ok: false,
              code: 'MODEL_NOT_FOUND',
              message: `Modelo de embedding "${model}" não encontrado no Ollama. Instale com: ollama pull ${model}`,
            }
          }
          return {
            ok: false,
            code: 'PROVIDER_ERROR',
            message: detail || `Erro HTTP ${res.status} ao gerar embeddings.`,
          }
        }
        const data = await res.json()
        if (!Array.isArray(data?.embeddings) || data.embeddings.length !== texts.length) {
          return {
            ok: false,
            code: 'PROVIDER_ERROR',
            message: 'Resposta de embeddings inválida do Ollama.',
          }
        }
        const vectors = data.embeddings.map((v) => new Float32Array(v))
        return { ok: true, vectors }
      } catch {
        return {
          ok: false,
          code: 'OLLAMA_UNAVAILABLE',
          message: `Ollama indisponível em ${endpoint} para gerar embeddings.`,
        }
      } finally {
        clearTimeout(timer)
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
      }
    },
  }
}

module.exports = {
  cosineSimilarity,
  createOllamaEmbedder,
}
