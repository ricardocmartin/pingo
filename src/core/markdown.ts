function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderInline(raw: string): string {
  const escaped = escapeHtml(raw)
  const codeTokens: string[] = []

  // Protege inline code antes de aplicar negrito/itálico/links
  let out = escaped.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = codeTokens.length
    codeTokens.push(`<code class="md-inline-code">${code}</code>`)
    return `\u0000CODE${idx}\u0000`
  })

  // Links seguros apenas http:// ou https://
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    return `<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
  })

  // Negrito e itálico
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')

  // Restaura inline code
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeTokens[Number(idxStr)] ?? '')
  return out
}

/** Renderiza Markdown seguro (sem HTML bruto nem links javascript:) para respostas do assistente. */
export function renderMarkdown(source: string): string {
  if (!source) return ''
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // Bloco de código cercado (```)
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(line.trim())
    if (fenceMatch) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push(`<pre class="md-pre"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
      continue
    }

    // Linha vazia
    if (!line.trim()) {
      i += 1
      continue
    }

    // Cabeçalhos (# a ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line.trim())
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length)
      const tag = level <= 2 ? 'h3' : 'h4'
      blocks.push(`<${tag} class="md-heading md-heading--${level}">${renderInline(headingMatch[2].trim())}</${tag}>`)
      i += 1
      continue
    }

    // Citação (> ...)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      blocks.push(`<blockquote class="md-quote">${quoteLines.map(renderInline).join('<br>')}</blockquote>`)
      continue
    }

    // Lista não ordenada (-, *, •)
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*•]\s+/, ''))}</li>`)
        i += 1
      }
      blocks.push(`<ul class="md-list">${items.join('')}</ul>`)
      continue
    }

    // Lista ordenada (1. ...)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`)
        i += 1
      }
      blocks.push(`<ol class="md-list md-list--ordered">${items.join('')}</ol>`)
      continue
    }

    // Parágrafo comum (agrupa linhas consecutivas até linha vazia ou início de bloco especial)
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(renderInline(lines[i]))
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push(`<p class="md-p">${paraLines.join('<br>')}</p>`)
    }
  }

  return blocks.join('')
}
