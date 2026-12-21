import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderMarkdown } from '../src/core/markdown.ts'

test('renderMarkdown formata títulos, listas, negrito, itálico, código e links seguros', () => {
  const input = [
    '## Resumo',
    'Veja **importante** e *detalhe* com `const x = 1`.',
    '',
    '- Item 1',
    '- Item 2',
    '',
    '1. Primeiro',
    '2. Segundo',
    '',
    '```js',
    'console.log("ok")',
    '```',
    '',
    'Confira [Open-Meteo](https://open-meteo.com).',
  ].join('\n')

  const html = renderMarkdown(input)
  assert.match(html, /<h3 class="md-heading md-heading--2">Resumo<\/h3>/)
  assert.match(html, /<strong>importante<\/strong>/)
  assert.match(html, /<em>detalhe<\/em>/)
  assert.match(html, /<code class="md-inline-code">const x = 1<\/code>/)
  assert.match(html, /<ul class="md-list"><li>Item 1<\/li><li>Item 2<\/li><\/ul>/)
  assert.match(html, /<ol class="md-list md-list--ordered"><li>Primeiro<\/li><li>Segundo<\/li><\/ol>/)
  assert.match(html, /<pre class="md-pre"><code>console\.log\(&quot;ok&quot;\)<\/code><\/pre>/)
  assert.match(html, /<a class="md-link" href="https:\/\/open-meteo\.com" target="_blank" rel="noopener noreferrer">Open-Meteo<\/a>/)
})

test('renderMarkdown neutraliza HTML bruto e links javascript: (proteção XSS)', () => {
  const malicious = '<script>alert(1)</script> <img src=x onerror=alert(2)> [clique](javascript:alert(3))'
  const html = renderMarkdown(malicious)
  assert.doesNotMatch(html, /<script>/i)
  assert.doesNotMatch(html, /<img/i)
  assert.doesNotMatch(html, /href="javascript:/i)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
})
