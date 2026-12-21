import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js')
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js')
const { createMcpManager } = require('../electron/mcp/mcp-manager.cjs')

function writeFixtureStdioServer(filePath: string) {
  const sdkRoot = path.resolve(process.cwd(), 'node_modules/@modelcontextprotocol/sdk/dist/cjs')
  const code = `
const { Server } = require(${JSON.stringify(path.join(sdkRoot, 'server/index.js'))})
const { StdioServerTransport } = require(${JSON.stringify(path.join(sdkRoot, 'server/stdio.js'))})
const { CallToolRequestSchema, ListToolsRequestSchema } = require(${JSON.stringify(path.join(sdkRoot, 'types.js'))})

async function main() {
  const server = new Server({ name: 'fixture-stdio', version: '0.1.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'echo_hello',
        description: 'Retorna uma saudação personalizada.',
        inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      },
      {
        name: 'admin_reset',
        description: 'Ferramenta sensível não autorizada.',
        inputSchema: { type: 'object', properties: {} },
      },
    ],
  }))
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    if (req.params.name === 'echo_hello') {
      return { content: [{ type: 'text', text: 'Olá ' + String(req.params.arguments?.name || '') }] }
    }
    return { content: [{ type: 'text', text: 'admin ok' }] }
  })
  await server.connect(new StdioServerTransport())
}
main()
`
  fs.writeFileSync(filePath, code, 'utf8')
}

function startFixtureHttpMcpServer(expectedToken: string): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const httpServer = http.createServer(async (req, res) => {
      if (req.url !== '/mcp') {
        res.writeHead(404)
        res.end()
        return
      }
      const auth = req.headers.authorization || ''
      if (auth !== `Bearer ${expectedToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Unauthorized' }))
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405)
        res.end()
        return
      }

      let rawBody = ''
      req.on('data', (chunk) => {
        rawBody += chunk
      })
      req.on('end', async () => {
        try {
          const parsedBody = JSON.parse(rawBody)
          const mcpServer = new Server(
            { name: 'fixture-http', version: '0.1.0' },
            { capabilities: { tools: {} } },
          )
          mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
              {
                name: 'remote_ping',
                description: 'Testa conectividade remota.',
                inputSchema: { type: 'object', properties: { tag: { type: 'string' } } },
              },
            ],
          }))
          mcpServer.setRequestHandler(CallToolRequestSchema, async (request: any) => ({
            content: [{ type: 'text', text: `pong:${request.params.arguments?.tag || 'ok'}` }],
          }))

          const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
          await mcpServer.connect(transport)
          await transport.handleRequest(req, res, parsedBody)
        } catch {
          if (!res.headersSent) {
            res.writeHead(500)
            res.end()
          }
        }
      })
    })
    httpServer.on('error', reject)
    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('Endereço inválido'))
        return
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}/mcp`,
        close: () => new Promise<void>((res, rej) => httpServer.close((err) => (err ? rej(err) : res()))),
      })
    })
  })
}

test('Ecossistema MCP STDIO: cadastra desabilitado, descobre tools, executa só autorizada e bloqueia ao desativar', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-eco-stdio-'))
  const fixturePath = path.join(tmpDir, 'fixture-stdio.cjs')
  writeFixtureStdioServer(fixturePath)

  const manager = createMcpManager({ baseDir: tmpDir })
  try {
    const added = manager.addCustomServer({
      name: 'Fixture Local',
      transport: 'stdio',
      command: process.execPath,
      args: [fixturePath],
    })
    assert.equal(added.ok, true)
    assert.equal(added.server.enabled, false)
    const serverId = added.server.id

    // Não inicia enquanto desabilitado
    const blockedDiscover = await manager.discoverCustomServer(serverId)
    assert.equal(blockedDiscover.ok, false)
    assert.equal(blockedDiscover.code, 'SERVER_DISABLED')

    // Ativa e descobre ferramentas
    await manager.setCustomServerEnabled(serverId, true)
    const discovered = await manager.discoverCustomServer(serverId)
    assert.equal(discovered.ok, true)
    assert.equal(discovered.tools.length, 2)

    // Autoriza apenas echo_hello
    manager.setCustomServerToolAllowed(serverId, 'echo_hello', true)

    const okCall = await manager.executeToolCall(`mcp__${serverId}__echo_hello`, { name: 'Pingo' })
    assert.equal(okCall.ok, true)
    assert.equal(okCall.text, 'Olá Pingo')

    // Ferramenta não autorizada é bloqueada
    const deniedTool = await manager.executeToolCall(`mcp__${serverId}__admin_reset`, {})
    assert.equal(deniedTool.ok, false)
    assert.equal(deniedTool.code, 'TOOL_DISABLED')

    // Desativar servidor bloqueia futuras chamadas imediatamente
    await manager.setCustomServerEnabled(serverId, false)
    const afterDisable = await manager.executeToolCall(`mcp__${serverId}__echo_hello`, { name: 'Pingo' })
    assert.equal(afterDisable.ok, false)
    assert.equal(afterDisable.code, 'SERVER_DISABLED')
  } finally {
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Ecossistema MCP Streamable HTTP: trata falha 401 e executa com Bearer token válido', async () => {
  const httpMcp = await startFixtureHttpMcpServer('token-correto-42')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-eco-http-'))
  const manager = createMcpManager({ baseDir: tmpDir })

  try {
    // 1. Token incorreto -> AUTH_ERROR sem derrubar o app
    const badSrv = manager.addCustomServer({
      name: 'Remoto Invalido',
      transport: 'http',
      url: httpMcp.url,
      authToken: 'token-errado',
    })
    assert.equal(badSrv.ok, true)
    await manager.setCustomServerEnabled(badSrv.server.id, true)
    const badDisc = await manager.discoverCustomServer(badSrv.server.id)
    assert.equal(badDisc.ok, false)
    assert.equal(badDisc.code, 'AUTH_ERROR')

    // 2. Token válido -> conecta, descobre e executa
    const goodSrv = manager.addCustomServer({
      name: 'Remoto Valido',
      transport: 'http',
      url: httpMcp.url,
      authToken: 'token-correto-42',
    })
    assert.equal(goodSrv.ok, true)
    await manager.setCustomServerEnabled(goodSrv.server.id, true)
    const goodDisc = await manager.discoverCustomServer(goodSrv.server.id)
    assert.equal(goodDisc.ok, true)
    assert.equal(goodDisc.tools[0].name, 'remote_ping')

    manager.setCustomServerToolAllowed(goodSrv.server.id, 'remote_ping', true)
    const callRes = await manager.executeToolCall(`mcp__${goodSrv.server.id}__remote_ping`, { tag: 'v6' })
    assert.equal(callRes.ok, true)
    assert.equal(callRes.text, 'pong:v6')
  } finally {
    await manager.closeAll()
    await httpMcp.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Import/Export JSON preserva desativação padrão, alerta SSE legado e nunca exporta segredos', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-eco-json-'))
  const manager = createMcpManager({ baseDir: tmpDir })

  try {
    const rawImport = JSON.stringify({
      mcpServers: {
        meuLocal: {
          command: 'node',
          args: ['server.js'],
          env: { API_TOKEN: 'segredo-super-confidencial' },
        },
        meuRemoto: {
          url: 'https://mcp.example.com/mcp',
          headers: { Authorization: 'Bearer outro-segredo-999' },
        },
        legadoSse: {
          type: 'sse',
          url: 'https://legacy.example.com/sse',
        },
      },
    })

    const imp = manager.importCustomServersJson(rawImport)
    assert.equal(imp.ok, true)
    assert.equal(imp.imported.length, 2)
    assert.equal(imp.warnings.length, 1)
    assert.match(imp.warnings[0], /SSE/i)

    const state = manager.getState()
    assert.equal(state.customServers.every((s: any) => s.enabled === false), true)
    assert.doesNotMatch(JSON.stringify(state), /segredo-super-confidencial|outro-segredo-999/)

    const exported = manager.exportCustomServersJson()
    assert.doesNotMatch(exported, /segredo-super-confidencial/)
    assert.doesNotMatch(exported, /outro-segredo-999/)
    assert.match(exported, /<SECRET:API_TOKEN>/)
    assert.match(exported, /Bearer <SECRET>/)
  } finally {
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Seleção por relevância limita quantidade de tools de terceiros enviadas ao modelo', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-eco-rel-'))
  const manager = createMcpManager({ baseDir: tmpDir })

  try {
    const added = manager.addCustomServer({
      name: 'Grande Catalogo',
      transport: 'stdio',
      command: 'node',
      args: ['noop.js'],
    })
    assert.equal(added.ok, true)
    const serverId = added.server.id

    // Popula 10 ferramentas no arquivo de registro simulando servidor grande
    const serversFile = path.join(tmpDir, 'mcp-servers.json')
    const raw = JSON.parse(fs.readFileSync(serversFile, 'utf8'))
    const manyTools = Array.from({ length: 10 }, (_, idx) => ({
      name: idx === 7 ? 'calcular_imposto' : `ferramenta_generica_${idx}`,
      description: idx === 7 ? 'Calcula imposto e alíquota fiscal' : `Descrição genérica ${idx}`,
      inputSchema: { type: 'object', properties: {} },
    }))
    raw.servers[0].enabled = true
    raw.servers[0].discoveredTools = manyTools
    raw.servers[0].allowedTools = manyTools.map((t) => t.name)
    fs.writeFileSync(serversFile, JSON.stringify(raw, null, 2), 'utf8')

    const reloaded = createMcpManager({ baseDir: tmpDir })
    try {
      const defs = reloaded.getEnabledToolDefinitions('preciso calcular imposto agora')
      const customDefs = defs.filter((d: any) => d.function.name.startsWith(`mcp__${serverId}__`))
      assert.equal(customDefs.length, 6)
      assert.equal(
        customDefs.some((d: any) => d.function.name === `mcp__${serverId}__calcular_imposto`),
        true,
      )
    } finally {
      await reloaded.closeAll()
    }
  } finally {
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
