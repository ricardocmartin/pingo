/** Limpa formatação Markdown para leitura natural em voz alta (TTS). */
export function cleanTextForSpeech(raw: string): string {
  if (!raw) return ''
  const text = raw
    // Substitui blocos de código por aviso curto
    .replace(/```[\s\S]*?```/g, ' bloco de código. ')
    // Links [texto](url) -> texto
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    // URLs soltas
    .replace(/https?:\/\/\S+/g, 'link')
    // Código inline
    .replace(/`([^`\n]+)`/g, '$1')
    // Cabeçalhos e citações
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    // Marcadores de lista
    .replace(/^\s*[-*•]\s+/gm, '')
    // Negrito e itálico
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    // Remove emojis, ícones Unicode (BMP + suplementar), bandeiras, ZWJ e variation selectors
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[\u{1F1E6}-\u{1F1FF}\u2600-\u27BF\u2300-\u23FF\u2B00-\u2BFF\u2190-\u21FF\uFE0E\uFE0F\u200D\u20E3]/gu, ' ')
    // Remove emoticons ASCII isolados (ex.: :), :-D, ;), <3, :/)
    .replace(/(^|\s)(?:[:;=][-']?[)D(\]/\\OpP]|<3)(?=\s|$|[,.!?])/g, '$1')
    // Normaliza espaços e pontuação sobrando após remoção
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

  return text
}

/**
 * Extrai frases completas de um buffer de streaming para TTS com baixa latência e prosódia fluida.
 * Agrupa frases muito curtas (ex.: "Oi! Tudo bem?") com a próxima antes de disparar o motor neural.
 */
export function extractSpeakableSentences(
  buffer: string,
  minChunkChars = 0,
): { sentences: string[]; remainder: string } {
  if (!buffer) return { sentences: [], remainder: '' }
  const rawSentences: string[] = []
  let remainder = buffer

  // Quebra em pontuação final (. ! ?) seguida de espaço/quebra de linha, evitando quebrar em reticências (...)
  const boundaryRegex = /([\s\S]*?(?:(?<!\.)\.(?!\.)|[!?]+)(?=\s|$)|[\s\S]*?\n{2,})([\s\S]*)/
  while (true) {
    // Evita quebrar no meio de bloco de código aberto (``` ímpar)
    const fenceCount = (remainder.match(/```/g) || []).length
    if (fenceCount % 2 === 1) break

    const match = boundaryRegex.exec(remainder)
    if (!match) break
    const rawSentence = match[1]
    const rest = match[2]
    const cleaned = cleanTextForSpeech(rawSentence)
    if (cleaned.length >= 2) {
      rawSentences.push(cleaned)
    }
    remainder = rest
  }

  if (minChunkChars <= 0 || rawSentences.length === 0) {
    return { sentences: rawSentences, remainder }
  }

  // Agrupa frases muito curtas para manter a entonação neural natural e contínua
  const sentences: string[] = []
  let pending = ''
  for (const s of rawSentences) {
    pending = pending ? `${pending} ${s}` : s
    if (pending.length >= minChunkChars) {
      sentences.push(pending)
      pending = ''
    }
  }
  if (pending) {
    remainder = remainder ? `${pending} ${remainder}` : pending
  }

  return { sentences, remainder }
}
