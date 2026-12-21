const fs = require('node:fs')
const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js')
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js')
const { listMarkdownFiles, resolveSafeRelativePath } = require('../../context/fs-guard.cjs')

const MAX_READ_CHARS = 4000
const MAX_SEARCH_RESULTS = 10

function searchAuthorizedFiles(rootDir, query, limit = 5) {
  if (!rootDir) {
    return { ok: false, error: 'Nenhuma pasta autorizada configurada para o perfil ativo.' }
  }
  const listed = listMarkdownFiles(rootDir)
  if (!listed.ok) {
    return { ok: false, error: listed.error }
  }
  const cleanQuery = typeof query === 'string' ? query.trim().toLowerCase() : ''
  const maxItems = Math.min(MAX_SEARCH_RESULTS, Math.max(1, Number(limit) || 5))
  const matches = []

  for (const file of listed.files) {
    const nameHit = !cleanQuery || file.relativePath.toLowerCase().includes(cleanQuery)
    let snippet = ''
    let contentHit = false

    if (cleanQuery) {
      try {
        const text = fs.readFileSync(file.realPath, 'utf8')
        const idx = text.toLowerCase().indexOf(cleanQuery)
        if (idx !== -1) {
          contentHit = true
          const start = Math.max(0, idx - 60)
          const end = Math.min(text.length, idx + cleanQuery.length + 100)
          snippet = text.slice(start, end).replace(/\s+/g, ' ').trim()
        }
      } catch {
        continue
      }
    }

    if (nameHit || contentHit) {
      matches.push({
        path: file.relativePath,
        sizeBytes: file.size,
        snippet: snippet || undefined,
      })
      if (matches.length >= maxItems) break
    }
  }

  return {
    ok: true,
    data: {
      totalFilesScanned: listed.files.length,
      matches,
    },
  }
}

function readAuthorizedFile(rootDir, relativePath, maxChars = MAX_READ_CHARS) {
  if (!rootDir) {
    return { ok: false, error: 'Nenhuma pasta autorizada configurada para o perfil ativo.' }
  }
  const safe = resolveSafeRelativePath(rootDir, relativePath)
  if (!safe.ok) {
    return { ok: false, error: safe.error }
  }
  try {
    const full = fs.readFileSync(safe.realPath, 'utf8')
    const cap = Math.min(MAX_READ_CHARS, Math.max(200, Number(maxChars) || MAX_READ_CHARS))
    const truncated = full.length > cap
    return {
      ok: true,
      data: {
        path: safe.relativePath,
        sizeBytes: safe.size,
        truncated,
        content: truncated ? `${full.slice(0, cap)}…` : full,
      },
    }
  } catch {
    return { ok: false, error: 'Não foi possível ler o arquivo.' }
  }
}

async function main() {
  const rootDir = process.env.PINGO_FS_ROOT || ''
  const server = new Server(
    { name: 'pingo-filesystem-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'fs_search_files',
        description: 'Pesquisa nomes e trechos em arquivos Markdown dentro da pasta autorizada (somente leitura).',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Termo de busca (vazio lista os primeiros arquivos).' },
            limit: { type: 'number', description: 'Máximo de resultados (1 a 10).' },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'fs_read_file',
        description: 'Lê o conteúdo de um arquivo Markdown dentro da pasta autorizada (somente leitura).',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Caminho relativo do arquivo dentro da pasta autorizada.' },
            maxChars: { type: 'number', description: 'Limite de caracteres (máx. 4000).' },
          },
          required: ['path'],
          additionalProperties: false,
        },
      },
    ],
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const args = request.params.arguments || {}
    let result
    if (name === 'fs_search_files') {
      result = searchAuthorizedFiles(rootDir, args.query, args.limit)
    } else if (name === 'fs_read_file') {
      result = readAuthorizedFile(rootDir, args.path, args.maxChars)
    } else {
      result = { ok: false, error: 'Ferramenta desconhecida.' }
    }
    return {
      isError: !result.ok,
      content: [{ type: 'text', text: JSON.stringify(result) }],
    }
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}

module.exports = { searchAuthorizedFiles, readAuthorizedFile }
