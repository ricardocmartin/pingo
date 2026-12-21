const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const { createPermissionManager } = require('./permission-manager.cjs')
const { createSecretStore } = require('./secret-store.cjs')
const { createMcpRegistry } = require('./registry.cjs')
const { normalizeLoopbackEndpoint } = require('../llm/config.cjs')

const DEFAULT_TOOL_TIMEOUT_MS = 10000
const MAX_TOOL_RESULT_CHARS = 6000
const MAX_CUSTOM_TOOLS_PER_TURN = 6
const MAX_SERVER_LOGS = 20

const SERVERS_DIR = path.join(__dirname, 'servers')

const OLLAMA_TOOL_SCHEMAS = Object.freeze({
  system_metrics: {
    type: 'function',
    function: {
      name: 'system_metrics',
      description:
        'Obtém métricas reais e somente leitura do computador local (CPU, memória RAM, disco, uptime e processos opcionais) com unidades e timestamp.',
      parameters: {
        type: 'object',
        properties: {
          includeProcesses: {
            type: 'boolean',
            description: 'Se verdadeiro, inclui os 5 processos com maior uso de CPU.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  fs_search_files: {
    type: 'function',
    function: {
      name: 'fs_search_files',
      description: 'Busca arquivos Markdown por nome ou trecho dentro da pasta autorizada (somente leitura).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Termo de busca (ou vazio para listar arquivos).' },
          limit: { type: 'number', description: 'Máximo de resultados (1 a 10).' },
        },
        additionalProperties: false,
      },
    },
  },
  fs_read_file: {
    type: 'function',
    function: {
      name: 'fs_read_file',
      description: 'Lê o conteúdo de um arquivo Markdown dentro da pasta autorizada (somente leitura).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Caminho relativo do arquivo dentro da pasta autorizada.' },
          maxChars: { type: 'number', description: 'Limite de caracteres (máx. 4000).' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  tasks_list: {
    type: 'function',
    function: {
      name: 'tasks_list',
      description: 'Lista lembretes locais salvos (pendentes por padrão) com ID, data/hora e fuso horário.',
      parameters: {
        type: 'object',
        properties: {
          includeAll: { type: 'boolean', description: 'Inclui lembretes disparados e cancelados.' },
        },
        additionalProperties: false,
      },
    },
  },
  tasks_create: {
    type: 'function',
    function: {
      name: 'tasks_create',
      description:
        'Cria um lembrete local simples (exige confirmação do usuário). Informe inMinutes (minutos a partir de agora) ou dueAtIso (ISO-8601 com fuso).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Título curto do lembrete.' },
          inMinutes: { type: 'number', description: 'Minutos a partir de agora (1 a 43200).' },
          dueAtIso: { type: 'string', description: 'Data/hora futura em ISO-8601 com fuso.' },
        },
        required: ['title'],
        additionalProperties: false,
      },
    },
  },
  tasks_cancel: {
    type: 'function',
    function: {
      name: 'tasks_cancel',
      description: 'Cancela um lembrete pendente pelo ID (exige confirmação do usuário).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'ID do lembrete pendente.' },
        },
        required: ['id'],
        additionalProperties: false,
      },
    },
  },
  weather_forecast: {
    type: 'function',
    function: {
      name: 'weather_forecast',
      description:
        'Consulta previsão do tempo e probabilidade de chuva por período (manhã, tarde, noite) via Open-Meteo para uma cidade.',
      parameters: {
        type: 'object',
        properties: {
          city: {
            type: 'string',
            description: 'Cidade explícita (ex.: São Paulo, Curitiba). Opcional se houver cidade padrão configurada.',
          },
        },
        additionalProperties: false,
      },
    },
  },
  finance_quote: {
    type: 'function',
    function: {
      name: 'finance_quote',
      description:
        'Consulta cotação de índice, ação ou câmbio (ex.: IBOVESPA, USD-BRL, EUR-BRL, PETR4) retornando valor, unidade, fonte, horário e indicador de atraso.',
      parameters: {
        type: 'object',
        properties: {
          symbol: {
            type: 'string',
            description: 'Símbolo ou nome do ativo (ex.: IBOVESPA, USD-BRL, PETR4).',
          },
        },
        required: ['symbol'],
        additionalProperties: false,
      },
    },
  },
})

function validateToolArgs(toolName, rawArgs) {
  const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs
  if (typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, error: 'Argumentos da ferramenta devem ser um objeto JSON.' }
  }

  if (toolName === 'system_metrics') {
    const clean = {}
    if ('includeProcesses' in args) {
      if (typeof args.includeProcesses !== 'boolean') {
        return { ok: false, error: 'includeProcesses deve ser booleano.' }
      }
      clean.includeProcesses = args.includeProcesses
    }
    return { ok: true, args: clean }
  }

  if (toolName === 'fs_search_files') {
    const clean = {}
    if ('query' in args) {
      if (typeof args.query !== 'string' || args.query.length > 200) {
        return { ok: false, error: 'query inválida.' }
      }
      clean.query = args.query
    }
    if ('limit' in args) {
      if (typeof args.limit !== 'number' || !Number.isFinite(args.limit) || args.limit < 1 || args.limit > 10) {
        return { ok: false, error: 'limit deve ficar entre 1 e 10.' }
      }
      clean.limit = Math.round(args.limit)
    }
    return { ok: true, args: clean }
  }

  if (toolName === 'fs_read_file') {
    if (typeof args.path !== 'string' || !args.path.trim() || args.path.length > 300) {
      return { ok: false, error: 'path obrigatório e deve ser string válida.' }
    }
    const clean = { path: args.path.trim() }
    if ('maxChars' in args) {
      if (typeof args.maxChars !== 'number' || !Number.isFinite(args.maxChars) || args.maxChars < 200 || args.maxChars > 4000) {
        return { ok: false, error: 'maxChars deve ficar entre 200 e 4000.' }
      }
      clean.maxChars = Math.round(args.maxChars)
    }
    return { ok: true, args: clean }
  }

  if (toolName === 'tasks_list') {
    const clean = {}
    if ('includeAll' in args) {
      if (typeof args.includeAll !== 'boolean') {
        return { ok: false, error: 'includeAll deve ser booleano.' }
      }
      clean.includeAll = args.includeAll
    }
    return { ok: true, args: clean }
  }

  if (toolName === 'tasks_create') {
    if (typeof args.title !== 'string' || !args.title.trim() || args.title.trim().length > 200) {
      return { ok: false, error: 'title obrigatório (até 200 caracteres).' }
    }
    const clean = { title: args.title.trim() }
    const hasMinutes = typeof args.inMinutes === 'number' && Number.isFinite(args.inMinutes)
    const hasIso = typeof args.dueAtIso === 'string' && args.dueAtIso.trim().length > 0
    if (!hasMinutes && !hasIso) {
      return { ok: false, error: 'Informe inMinutes ou dueAtIso para agendar o lembrete.' }
    }
    if (hasMinutes) {
      if (args.inMinutes < 1 || args.inMinutes > 43200) {
        return { ok: false, error: 'inMinutes deve ficar entre 1 e 43200.' }
      }
      clean.inMinutes = Math.round(args.inMinutes)
    }
    if (hasIso) {
      clean.dueAtIso = args.dueAtIso.trim()
    }
    return { ok: true, args: clean }
  }

  if (toolName === 'tasks_cancel') {
    if (typeof args.id !== 'string' || !args.id.trim() || args.id.trim().length > 64) {
      return { ok: false, error: 'id obrigatório.' }
    }
    return { ok: true, args: { id: args.id.trim() } }
  }

  if (toolName === 'weather_forecast') {
    const clean = {}
    if ('city' in args && args.city !== undefined) {
      if (typeof args.city !== 'string' || args.city.trim().length > 80) {
        return { ok: false, error: 'city inválida (máx. 80 caracteres).' }
      }
      if (args.city.trim()) clean.city = args.city.trim()
    }
    return { ok: true, args: clean }
  }

  if (toolName === 'finance_quote') {
    if (typeof args.symbol !== 'string' || !args.symbol.trim() || args.symbol.trim().length > 32) {
      return { ok: false, error: 'symbol obrigatório (ex.: IBOVESPA, USD-BRL, PETR4).' }
    }
    return { ok: true, args: { symbol: args.symbol.trim() } }
  }

  return { ok: false, error: 'Ferramenta desconhecida.' }
}

function summarizeConfirmation(toolName, args) {
  if (toolName === 'tasks_create') {
    const when = args.inMinutes ? `em ${args.inMinutes} min` : args.dueAtIso
    return `Criar lembrete "${args.title}" (${when})`
  }
  if (toolName === 'tasks_cancel') {
    return `Cancelar lembrete #${args.id}`
  }
  return `Executar ${toolName}`
}

function buildMinimalEnv(extra = {}) {
  const env = { ELECTRON_RUN_AS_NODE: '1' }
  for (const key of [
    'PATH',
    'HOME',
    'TMPDIR',
    'TZ',
    'LANG',
    'LC_ALL',
    'USER',
    'NODE_EXTRA_CA_CERTS',
    'SSL_CERT_FILE',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return { ...env, ...extra }
}

function parseCustomToolName(qualifiedName) {
  if (typeof qualifiedName !== 'string' || !qualifiedName.startsWith('mcp__')) return null
  const rest = qualifiedName.slice(5)
  const sep = rest.indexOf('__')
  if (sep <= 0 || sep >= rest.length - 2) return null
  return {
    serverId: rest.slice(0, sep),
    toolName: rest.slice(sep + 2),
  }
}

function validateAgainstJsonSchema(schema, rawArgs) {
  const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs
  if (typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, error: 'Argumentos da ferramenta devem ser um objeto JSON.' }
  }
  if (!schema || typeof schema !== 'object') return { ok: true, args }
  if (Array.isArray(schema.required)) {
    for (const reqKey of schema.required) {
      if (!(reqKey in args) || args[reqKey] === undefined || args[reqKey] === null || args[reqKey] === '') {
        return { ok: false, error: `Campo obrigatório ausente: "${reqKey}".` }
      }
    }
  }
  const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : null
  if (props) {
    for (const [k, v] of Object.entries(args)) {
      const propSchema = props[k]
      if (!propSchema || v === undefined || v === null) continue
      if (propSchema.type === 'string' && typeof v !== 'string') {
        return { ok: false, error: `Campo "${k}" deve ser string.` }
      }
      if (propSchema.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) {
        return { ok: false, error: `Campo "${k}" deve ser número.` }
      }
      if (propSchema.type === 'integer' && (typeof v !== 'number' || !Number.isInteger(v))) {
        return { ok: false, error: `Campo "${k}" deve ser inteiro.` }
      }
      if (propSchema.type === 'boolean' && typeof v !== 'boolean') {
        return { ok: false, error: `Campo "${k}" deve ser booleano.` }
      }
    }
  }
  return { ok: true, args }
}

function scoreToolRelevance(queryText, serverName, tool) {
  if (typeof queryText !== 'string' || !queryText.trim()) return 0
  const normalize = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  const qTokens = normalize(queryText)
    .split(/\s+/)
    .filter((t) => t.length >= 2)
  if (qTokens.length === 0) return 0
  const haystack = `${normalize(serverName)} ${normalize(tool.name)} ${normalize(tool.description)}`
  let score = 0
  for (const qt of qTokens) {
    if (normalize(tool.name).includes(qt)) score += 3
    else if (haystack.includes(qt)) score += 1
  }
  return score
}

function isLoopbackHttpUrl(url) {
  try {
    const u = new URL(url)
    return Boolean(normalizeLoopbackEndpoint(`${u.protocol}//${u.host}`))
  } catch {
    return false
  }
}

function createMcpManager(options = {}) {
  const baseDir = options.baseDir
  if (!baseDir) throw new Error('baseDir é obrigatório para McpManager')

  const getAuthorizedFsRoot =
    typeof options.getAuthorizedFsRoot === 'function' ? options.getAuthorizedFsRoot : () => null
  const remindersDbPath = options.remindersDbPath || path.join(baseDir, 'reminders.sqlite')
  const externalEnvOverrides =
    options.externalEnvOverrides && typeof options.externalEnvOverrides === 'object'
      ? options.externalEnvOverrides
      : {}
  const toolTimeoutMs =
    typeof options.toolTimeoutMs === 'number' ? options.toolTimeoutMs : DEFAULT_TOOL_TIMEOUT_MS

  const permissionManager = createPermissionManager({
    configFilePath: path.join(baseDir, 'mcp-permissions.json'),
    auditFilePath: path.join(baseDir, 'mcp-audit.json'),
  })

  const secretStore = createSecretStore({
    filePath: path.join(baseDir, 'mcp-secrets.json'),
    safeStorage: options.safeStorage || null,
  })

  const registry = createMcpRegistry({
    filePath: path.join(baseDir, 'mcp-servers.json'),
    secretStore,
  })

  const clients = new Map() // built-in serverName -> { client, transport, fsRoot?, defaultCity? }
  const customClients = new Map() // custom serverId -> { client, transport }
  const customRuntime = new Map() // custom serverId -> { status, lastError, logs }

  function getRuntime(serverId) {
    if (!customRuntime.has(serverId)) {
      customRuntime.set(serverId, { status: 'disconnected', lastError: null, logs: [] })
    }
    return customRuntime.get(serverId)
  }

  function appendServerLog(serverId, message) {
    const rt = getRuntime(serverId)
    const clean = String(message || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 240)
    if (!clean) return
    rt.logs = [...rt.logs, `[${new Date().toISOString().slice(11, 19)}] ${clean}`].slice(-MAX_SERVER_LOGS)
  }

  async function disconnectCustomServer(serverId) {
    const entry = customClients.get(serverId)
    customClients.delete(serverId)
    const rt = getRuntime(serverId)
    rt.status = 'disconnected'
    if (!entry) return
    try {
      await entry.client.close()
    } catch {
      // ignora erro ao fechar
    }
  }

  async function connectCustomServer(serverId) {
    const server = registry.getServer(serverId)
    if (!server) {
      return { ok: false, code: 'UNKNOWN_SERVER', error: 'Servidor MCP não encontrado.' }
    }
    if (!server.enabled) {
      return { ok: false, code: 'SERVER_DISABLED', error: 'Ative o servidor MCP antes de conectar.' }
    }
    if (server.transport === 'http' && !isLoopbackHttpUrl(server.url) && !permissionManager.isNetworkEnabled()) {
      const rt = getRuntime(serverId)
      rt.status = 'error'
      rt.lastError = 'Consultas externas desativadas. Ative o opt-in de rede para conectar a servidores remotos.'
      return { ok: false, code: 'NETWORK_DISABLED', error: rt.lastError }
    }

    const existing = customClients.get(serverId)
    if (existing) {
      return { ok: true, client: existing.client }
    }

    const rt = getRuntime(serverId)
    const secrets = registry.getServerSecrets(serverId)

    let transport
    try {
      if (server.transport === 'stdio') {
        transport = new StdioClientTransport({
          command: server.command,
          args: server.args,
          env: buildMinimalEnv(secrets.env),
          stderr: 'pipe',
        })
        if (transport.stderr && typeof transport.stderr.on === 'function') {
          transport.stderr.on('data', (chunk) => {
            appendServerLog(serverId, chunk.toString('utf8'))
          })
        }
      } else {
        const headers = {}
        if (secrets.authToken) {
          headers[server.authHeader || 'Authorization'] = server.authScheme
            ? `${server.authScheme} ${secrets.authToken}`
            : secrets.authToken
        }
        transport = new StreamableHTTPClientTransport(new URL(server.url), {
          requestInit: { headers },
        })
      }

      const client = new Client(
        { name: 'pingo-desktop', version: '0.6.0' },
        { capabilities: {} },
      )

      let timer
      const connectTimeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('CONNECT_TIMEOUT')), toolTimeoutMs)
        if (typeof timer.unref === 'function') timer.unref()
      })
      try {
        await Promise.race([client.connect(transport), connectTimeout])
      } finally {
        clearTimeout(timer)
      }

      customClients.set(serverId, { client, transport })
      rt.status = 'connected'
      rt.lastError = null
      appendServerLog(serverId, `Conectado via ${server.transport.toUpperCase()}.`)
      return { ok: true, client }
    } catch (err) {
      const rawMsg = String(err?.message || '')
      const isAuth = /\b(401|403|unauthorized|forbidden)\b/i.test(rawMsg)
      const isTimeout = rawMsg === 'CONNECT_TIMEOUT'
      const friendly = isAuth
        ? 'Falha de autenticação (401/403). Verifique o token/chave do servidor.'
        : isTimeout
          ? 'Tempo esgotado ao conectar ao servidor MCP.'
          : `Não foi possível conectar ao servidor MCP (${rawMsg.slice(0, 140) || 'erro desconhecido'}).`
      rt.status = 'error'
      rt.lastError = friendly
      appendServerLog(serverId, friendly)
      return { ok: false, code: isAuth ? 'AUTH_ERROR' : isTimeout ? 'TIMEOUT' : 'MCP_CONNECT_ERROR', error: friendly }
    }
  }

  async function discoverCustomServer(serverId) {
    const conn = await connectCustomServer(serverId)
    if (!conn.ok) return conn
    try {
      const listed = await conn.client.listTools()
      const tools = Array.isArray(listed?.tools) ? listed.tools : []
      const updated = registry.setServerDiscoveredTools(serverId, tools)
      appendServerLog(serverId, `Descobertas ${tools.length} ferramenta(s).`)
      return { ok: true, tools: updated.server.discoveredTools, server: updated.server }
    } catch (err) {
      const rt = getRuntime(serverId)
      const msg = `Servidor incompatível ao listar ferramentas (${String(err?.message || 'erro').slice(0, 120)}).`
      rt.status = 'error'
      rt.lastError = msg
      appendServerLog(serverId, msg)
      await disconnectCustomServer(serverId)
      rt.status = 'error'
      rt.lastError = msg
      return { ok: false, code: 'INCOMPATIBLE_SERVER', error: msg }
    }
  }

  async function restartCustomServer(serverId) {
    await disconnectCustomServer(serverId)
    return discoverCustomServer(serverId)
  }

  async function disconnectServer(serverName) {
    const entry = clients.get(serverName)
    if (!entry) return
    clients.delete(serverName)
    try {
      await entry.client.close()
    } catch {
      // ignora erro de fechamento
    }
  }

  async function getOrConnectClient(serverName) {
    const currentFsRoot = serverName === 'filesystem' ? getAuthorizedFsRoot() : null
    const currentCity = serverName === 'external' ? permissionManager.getDefaultCity() : null
    if (serverName === 'filesystem' && !currentFsRoot) {
      throw new Error('Nenhuma pasta autorizada configurada para o perfil ativo.')
    }

    const existing = clients.get(serverName)
    if (existing) {
      if (serverName === 'filesystem' && existing.fsRoot !== currentFsRoot) {
        await disconnectServer('filesystem')
      } else if (serverName === 'external' && existing.defaultCity !== currentCity) {
        await disconnectServer('external')
      } else {
        return existing.client
      }
    }

    const serverScriptMap = {
      system: path.join(SERVERS_DIR, 'system-server.cjs'),
      filesystem: path.join(SERVERS_DIR, 'filesystem-server.cjs'),
      tasks: path.join(SERVERS_DIR, 'tasks-server.cjs'),
      external: path.join(SERVERS_DIR, 'external-server.cjs'),
    }
    const scriptPath = serverScriptMap[serverName]
    if (!scriptPath) {
      throw new Error(`Servidor MCP desconhecido: ${serverName}`)
    }

    const extraEnv = {}
    if (serverName === 'filesystem') extraEnv.PINGO_FS_ROOT = currentFsRoot
    if (serverName === 'tasks') extraEnv.PINGO_REMINDERS_DB = remindersDbPath
    if (serverName === 'external') {
      if (currentCity) extraEnv.PINGO_DEFAULT_CITY = currentCity
      Object.assign(extraEnv, externalEnvOverrides)
    }

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [scriptPath],
      env: buildMinimalEnv(extraEnv),
      stderr: 'pipe',
    })

    const client = new Client(
      { name: 'pingo-desktop', version: '0.5.0' },
      { capabilities: {} },
    )
    await client.connect(transport)
    clients.set(serverName, { client, transport, fsRoot: currentFsRoot, defaultCity: currentCity })
    return client
  }

  function getEnabledToolDefinitions(queryText = '') {
    const toolsState = permissionManager.getToolsState()
    const hasFsRoot = Boolean(getAuthorizedFsRoot())
    const netOk = permissionManager.isNetworkEnabled()
    const defs = []
    for (const item of toolsState) {
      if (!item.enabled) continue
      if (item.requiresNetwork && !netOk) continue
      if (item.server === 'filesystem' && !hasFsRoot) continue
      const schema = OLLAMA_TOOL_SCHEMAS[item.name]
      if (schema) defs.push(schema)
    }

    // Seleciona ferramentas de servidores MCP de terceiros habilitados e autorizados (por relevância)
    const customCandidates = []
    for (const server of registry.listServers()) {
      if (!server.enabled) continue
      if (server.transport === 'http' && !isLoopbackHttpUrl(server.url) && !netOk) continue
      const allowedSet = new Set(server.allowedTools)
      for (const tool of server.discoveredTools) {
        if (!allowedSet.has(tool.name)) continue
        customCandidates.push({
          score: scoreToolRelevance(queryText, server.name, tool),
          def: {
            type: 'function',
            function: {
              name: `mcp__${server.id}__${tool.name}`,
              description: `[MCP ${server.name}] ${tool.description || tool.name}`.slice(0, 260),
              parameters: tool.inputSchema || { type: 'object', properties: {} },
            },
          },
        })
      }
    }

    if (customCandidates.length > MAX_CUSTOM_TOOLS_PER_TURN) {
      customCandidates.sort((a, b) => b.score - a.score)
      for (const item of customCandidates.slice(0, MAX_CUSTOM_TOOLS_PER_TURN)) {
        defs.push(item.def)
      }
    } else {
      for (const item of customCandidates) {
        defs.push(item.def)
      }
    }

    return defs
  }

  async function executeCustomToolCall(parsedRef, rawArgs, execOptions, startedAt) {
    const { serverId, toolName } = parsedRef
    const qualifiedName = `mcp__${serverId}__${toolName}`
    const server = registry.getServer(serverId)

    if (!server) {
      permissionManager.recordAudit({
        toolName: qualifiedName,
        server: serverId,
        decision: 'denied',
        status: 'blocked',
        durationMs: performance.now() - startedAt,
        errorCode: 'UNKNOWN_SERVER',
      })
      return { ok: false, code: 'UNKNOWN_SERVER', error: `Servidor MCP "${serverId}" não encontrado.` }
    }

    if (!server.enabled) {
      permissionManager.recordAudit({
        toolName: qualifiedName,
        server: serverId,
        decision: 'denied',
        status: 'blocked',
        durationMs: performance.now() - startedAt,
        errorCode: 'SERVER_DISABLED',
      })
      return { ok: false, code: 'SERVER_DISABLED', error: `Servidor MCP "${server.name}" está desativado.` }
    }

    if (!server.allowedTools.includes(toolName)) {
      permissionManager.recordAudit({
        toolName: qualifiedName,
        server: serverId,
        decision: 'denied',
        status: 'blocked',
        durationMs: performance.now() - startedAt,
        errorCode: 'TOOL_DISABLED',
      })
      return { ok: false, code: 'TOOL_DISABLED', error: `A ferramenta "${toolName}" não está autorizada em "${server.name}".` }
    }

    const toolDef = server.discoveredTools.find((t) => t.name === toolName)
    const validated = validateAgainstJsonSchema(toolDef?.inputSchema, rawArgs)
    if (!validated.ok) {
      permissionManager.recordAudit({
        toolName: qualifiedName,
        server: serverId,
        decision: 'allowed',
        status: 'error',
        durationMs: performance.now() - startedAt,
        errorCode: 'INVALID_ARGS',
      })
      return { ok: false, code: 'INVALID_ARGS', error: validated.error }
    }

    const conn = await connectCustomServer(serverId)
    if (!conn.ok) {
      permissionManager.recordAudit({
        toolName: qualifiedName,
        server: serverId,
        decision: 'allowed',
        status: 'error',
        durationMs: performance.now() - startedAt,
        errorCode: conn.code,
      })
      return conn
    }

    try {
      let timeoutTimer
      const timeoutPromise = new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => reject(new Error('TOOL_TIMEOUT')), toolTimeoutMs)
        if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref()
        if (execOptions.signal) {
          execOptions.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timeoutTimer)
              reject(new Error('ABORTED'))
            },
            { once: true },
          )
        }
      })

      let callResult
      try {
        callResult = await Promise.race([
          conn.client.callTool({ name: toolName, arguments: validated.args }),
          timeoutPromise,
        ])
      } finally {
        clearTimeout(timeoutTimer)
      }

      const textParts = Array.isArray(callResult?.content)
        ? callResult.content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text)
        : []
      let rawText = textParts.join('\n')
      if (rawText.length > MAX_TOOL_RESULT_CHARS) {
        rawText = `${rawText.slice(0, MAX_TOOL_RESULT_CHARS)}…`
      }

      const ok = !callResult?.isError
      permissionManager.recordAudit({
        toolName: qualifiedName,
        server: serverId,
        decision: 'allowed',
        status: ok ? 'ok' : 'error',
        durationMs: performance.now() - startedAt,
        errorCode: ok ? undefined : 'TOOL_ERROR',
      })

      if (!ok) {
        return { ok: false, code: 'TOOL_ERROR', error: rawText || 'Falha na ferramenta MCP.' }
      }
      return { ok: true, toolName: qualifiedName, server: serverId, data: rawText, text: rawText }
    } catch (err) {
      const code = err?.message === 'TOOL_TIMEOUT' ? 'TIMEOUT' : err?.message === 'ABORTED' ? 'ABORTED' : 'MCP_ERROR'
      await disconnectCustomServer(serverId)
      permissionManager.recordAudit({
        toolName: qualifiedName,
        server: serverId,
        decision: 'allowed',
        status: 'error',
        durationMs: performance.now() - startedAt,
        errorCode: code,
      })
      return { ok: false, code, error: err?.message || 'Erro ao executar ferramenta MCP.' }
    }
  }

  async function executeToolCall(toolName, rawArgs, execOptions = {}) {
    const startedAt = performance.now()
    const customRef = parseCustomToolName(toolName)
    if (customRef) {
      return executeCustomToolCall(customRef, rawArgs, execOptions, startedAt)
    }
    const evaluation = permissionManager.evaluate(toolName)
    const serverName = evaluation.meta?.server || 'unknown'

    if (evaluation.decision === 'deny') {
      permissionManager.recordAudit({
        toolName,
        server: serverName,
        decision: 'denied',
        status: 'blocked',
        durationMs: performance.now() - startedAt,
        errorCode: evaluation.reason,
      })
      return {
        ok: false,
        code: evaluation.reason,
        error:
          evaluation.reason === 'NETWORK_DISABLED'
            ? 'Consultas externas estão desativadas. Ative o opt-in de rede na aba Ferramentas.'
            : evaluation.reason === 'TOOL_DISABLED'
              ? `A ferramenta "${toolName}" está desativada pelo usuário.`
              : `Ferramenta "${toolName}" não reconhecida.`,
      }
    }

    const validated = validateToolArgs(toolName, rawArgs)
    if (!validated.ok) {
      permissionManager.recordAudit({
        toolName,
        server: serverName,
        decision: 'allowed',
        status: 'error',
        durationMs: performance.now() - startedAt,
        errorCode: 'INVALID_ARGS',
      })
      return {
        ok: false,
        code: 'INVALID_ARGS',
        error: validated.error,
      }
    }

    let decisionLabel = 'allowed'
    if (evaluation.decision === 'confirm') {
      if (typeof execOptions.requestConfirmation !== 'function') {
        permissionManager.recordAudit({
          toolName,
          server: serverName,
          decision: 'rejected',
          status: 'blocked',
          durationMs: performance.now() - startedAt,
          errorCode: 'CONFIRMATION_REQUIRED',
        })
        return {
          ok: false,
          code: 'CONFIRMATION_REQUIRED',
          error: 'Esta ação exige confirmação explícita do usuário.',
        }
      }

      const summary = summarizeConfirmation(toolName, validated.args)
      const approval = await execOptions.requestConfirmation({
        toolName,
        args: validated.args,
        summary,
      })

      if (!approval || !approval.approved) {
        permissionManager.recordAudit({
          toolName,
          server: serverName,
          decision: 'rejected',
          status: 'blocked',
          durationMs: performance.now() - startedAt,
          errorCode: 'USER_REJECTED',
        })
        return {
          ok: false,
          code: 'USER_REJECTED',
          error: 'Ação recusada pelo usuário.',
        }
      }
      decisionLabel = 'confirmed'
    }

    try {
      const client = await getOrConnectClient(serverName)
      let timeoutTimer
      const timeoutPromise = new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => reject(new Error('TOOL_TIMEOUT')), toolTimeoutMs)
        if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref()
        if (execOptions.signal) {
          execOptions.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timeoutTimer)
              reject(new Error('ABORTED'))
            },
            { once: true },
          )
        }
      })

      let callResult
      try {
        callResult = await Promise.race([
          client.callTool({ name: toolName, arguments: validated.args }),
          timeoutPromise,
        ])
      } finally {
        clearTimeout(timeoutTimer)
      }

      const textParts = Array.isArray(callResult?.content)
        ? callResult.content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text)
        : []
      let rawText = textParts.join('\n')
      if (rawText.length > MAX_TOOL_RESULT_CHARS) {
        rawText = `${rawText.slice(0, MAX_TOOL_RESULT_CHARS)}…`
      }

      let parsed = null
      try {
        parsed = JSON.parse(rawText)
      } catch {
        parsed = { ok: !callResult?.isError, data: rawText }
      }

      const ok = !callResult?.isError && parsed?.ok !== false
      permissionManager.recordAudit({
        toolName,
        server: serverName,
        decision: decisionLabel,
        status: ok ? 'ok' : 'error',
        durationMs: performance.now() - startedAt,
        errorCode: ok ? undefined : 'TOOL_ERROR',
      })

      if (!ok) {
        return {
          ok: false,
          code: 'TOOL_ERROR',
          error: parsed?.error || 'Falha na execução da ferramenta.',
        }
      }

      return {
        ok: true,
        toolName,
        server: serverName,
        data: parsed.data,
        text: rawText,
      }
    } catch (err) {
      const code = err?.message === 'TOOL_TIMEOUT' ? 'TIMEOUT' : err?.message === 'ABORTED' ? 'ABORTED' : 'MCP_ERROR'
      await disconnectServer(serverName)
      permissionManager.recordAudit({
        toolName,
        server: serverName,
        decision: decisionLabel,
        status: 'error',
        durationMs: performance.now() - startedAt,
        errorCode: code,
      })
      return {
        ok: false,
        code,
        error:
          code === 'TIMEOUT'
            ? `A ferramenta "${toolName}" excedeu o tempo limite.`
            : err?.message || `Erro ao executar "${toolName}".`,
      }
    }
  }

  function getCustomServersPublicState() {
    return registry.listServers().map((s) => {
      const rt = getRuntime(s.id)
      return {
        ...s,
        status: rt.status,
        lastError: rt.lastError,
        logs: [...rt.logs],
      }
    })
  }

  function getState() {
    return {
      tools: permissionManager.getToolsState(),
      audit: permissionManager.getAuditLog(25),
      hasAuthorizedFsRoot: Boolean(getAuthorizedFsRoot()),
      networkEnabled: permissionManager.isNetworkEnabled(),
      defaultCity: permissionManager.getDefaultCity(),
      customServers: getCustomServersPublicState(),
    }
  }

  function setToolEnabled(toolName, enabled) {
    return permissionManager.setToolEnabled(toolName, enabled)
  }

  function setNetworkEnabled(enabled) {
    const res = permissionManager.setNetworkEnabled(enabled)
    if (res.ok && !enabled) {
      void disconnectServer('external')
      for (const s of registry.listServers()) {
        if (s.transport === 'http' && !isLoopbackHttpUrl(s.url)) {
          void disconnectCustomServer(s.id)
        }
      }
    }
    return res
  }

  function setDefaultCity(city) {
    return permissionManager.setDefaultCity(city)
  }

  function isExternalTool(toolName) {
    const customRef = parseCustomToolName(toolName)
    if (customRef) {
      const s = registry.getServer(customRef.serverId)
      return Boolean(s && s.transport === 'http' && !isLoopbackHttpUrl(s.url))
    }
    return Boolean(permissionManager.getToolMeta(toolName)?.requiresNetwork)
  }

  function addCustomServer(input) {
    return registry.addServer(input)
  }

  async function removeCustomServer(serverId) {
    await disconnectCustomServer(serverId)
    customRuntime.delete(serverId)
    return registry.removeServer(serverId)
  }

  async function setCustomServerEnabled(serverId, enabled) {
    if (!enabled) {
      await disconnectCustomServer(serverId)
    }
    return registry.setServerEnabled(serverId, enabled)
  }

  function setCustomServerToolAllowed(serverId, toolName, allowed) {
    return registry.setServerToolAllowed(serverId, toolName, allowed)
  }

  function importCustomServersJson(rawJson) {
    return registry.importFromJson(rawJson)
  }

  function exportCustomServersJson() {
    return registry.exportToJson()
  }

  async function closeAll() {
    for (const serverName of [...clients.keys()]) {
      await disconnectServer(serverName)
    }
    for (const serverId of [...customClients.keys()]) {
      await disconnectCustomServer(serverId)
    }
  }

  return {
    getState,
    setToolEnabled,
    setNetworkEnabled,
    setDefaultCity,
    isExternalTool,
    getEnabledToolDefinitions,
    executeToolCall,
    addCustomServer,
    removeCustomServer,
    setCustomServerEnabled,
    discoverCustomServer,
    restartCustomServer,
    setCustomServerToolAllowed,
    importCustomServersJson,
    exportCustomServersJson,
    closeAll,
  }
}

module.exports = {
  validateToolArgs,
  summarizeConfirmation,
  createMcpManager,
}
