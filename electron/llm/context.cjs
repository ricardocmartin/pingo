const { DEFAULT_CONTEXT_TOKENS, PINGO_SYSTEM_PROMPT } = require('./config.cjs')

function estimateTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0
  return Math.ceil(text.length / 3.5) + 4
}

function truncateTextToTokens(text, maxTokens) {
  if (maxTokens <= 4) return ''
  const maxChars = Math.max(16, Math.floor((maxTokens - 4) * 3.5))
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars - 1)}…`
}

function buildPromptMessages(history, options = {}) {
  const baseSystemPrompt = typeof options.systemPrompt === 'string' ? options.systemPrompt : PINGO_SYSTEM_PROMPT
  const contextBlock = typeof options.contextBlock === 'string' && options.contextBlock.trim()
    ? options.contextBlock.trim()
    : ''
  const maxContextTokens =
    typeof options.maxContextTokens === 'number' && Number.isFinite(options.maxContextTokens)
      ? Math.max(512, Math.round(options.maxContextTokens))
      : DEFAULT_CONTEXT_TOKENS

  const reservedForReply = Math.min(1024, Math.floor(maxContextTokens * 0.25))
  const maxContextBlockTokens = Math.max(256, Math.floor(maxContextTokens * 0.35))
  const clippedContext = contextBlock ? truncateTextToTokens(contextBlock, maxContextBlockTokens) : ''
  const fullSystemPrompt = clippedContext ? `${baseSystemPrompt}\n\n${clippedContext}` : baseSystemPrompt
  const systemTokens = estimateTokens(fullSystemPrompt)
  const availableForHistory = Math.max(256, maxContextTokens - reservedForReply - systemTokens)

  const eligible = Array.isArray(history)
    ? history.filter(
        (msg) =>
          msg &&
          (msg.role === 'user' || msg.role === 'assistant') &&
          typeof msg.text === 'string' &&
          msg.text.trim().length > 0,
      )
    : []

  const selected = []
  let usedTokens = 0

  for (let i = eligible.length - 1; i >= 0; i--) {
    const msg = eligible[i]
    const tokens = estimateTokens(msg.text)
    if (selected.length === 0 && tokens > availableForHistory) {
      const clipped = truncateTextToTokens(msg.text, availableForHistory)
      selected.push({ role: msg.role, content: clipped })
      usedTokens += estimateTokens(clipped)
      break
    }
    if (usedTokens + tokens > availableForHistory) {
      break
    }
    selected.push({ role: msg.role, content: msg.text })
    usedTokens += tokens
  }

  selected.reverse()

  const messages = [{ role: 'system', content: fullSystemPrompt }, ...selected]
  return {
    messages,
    estimatedTokens: systemTokens + usedTokens,
    truncatedMessages: Math.max(0, eligible.length - selected.length),
  }
}

module.exports = {
  estimateTokens,
  truncateTextToTokens,
  buildPromptMessages,
}
