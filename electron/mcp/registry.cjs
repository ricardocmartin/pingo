const fs = require('node:fs')
const path = require('node:path')

const MAX_SERVERS = 20
const SERVER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/
const ENV_KEY_PATTERN = /^[A-Z_][A-Z0-9_]{0,63}$/
const RESERVED_SERVER_IDS = new Set(['system', 'filesystem', 'tasks', 'external'])

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp`
  fs.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tempPath, filePath)
}

function slugifyServerId(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
}

function isValidHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 512) return false
  try {
    const parsed = new URL(raw.trim())
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password
  } catch {
    return false
  }
}

function isPlaceholderSecret(val) {
  if (typeof val !== 'string') return true
  const trimmed = val.trim()
  return !trimmed || /^<SECRET(:[A-Z0-9_]+)?>$/i.test(trimmed)
}

function sanitizeDiscoveredTools(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((t) => t && typeof t.name === 'string' && t.name.trim())
    .slice(0, 60)
    .map((t) => ({
      name: t.name.trim().slice(0, 80),
      description: typeof t.description === 'string' ? t.description.trim().slice(0, 300) : '',
      inputSchema:
        t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema)
          ? t.inputSchema
          : { type: 'object', properties: {} },
    }))
}

function validateServerInput(input, existingIds = new Set()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Configuração de servidor inválida.' }
  }
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 64) : ''
  if (!name) return { ok: false, error: 'Informe um nome para o servidor MCP.' }

  const id = slugifyServerId(input.id || name)
  if (!SERVER_ID_PATTERN.test(id) || RESERVED_SERVER_IDS.has(id)) {
    return { ok: false, error: `Identificador de servidor inválido ou reservado ("${id || name}").` }
  }
  if (existingIds.has(id)) {
    return { ok: false, error: `Já existe um servidor cadastrado com o identificador "${id}".` }
  }

  const transport = input.transport === 'http' || input.transport === 'stdio' ? input.transport : null
  if (!transport) {
    return { ok: false, error: 'Transporte inválido. Use "stdio" ou "http" (Streamable HTTP).' }
  }

  if (transport === 'stdio') {
    const command = typeof input.command === 'string' ? input.command.trim() : ''
    if (!command || command.length > 256 || /[\r\n\0]/.test(command)) {
      return { ok: false, error: 'Comando inválido para servidor STDIO.' }
    }
    const args = Array.isArray(input.args)
      ? input.args
          .filter((a) => typeof a === 'string' && !/[\r\n\0]/.test(a))
          .slice(0, 32)
          .map((a) => a.slice(0, 512))
      : []
    const envKeys = Array.isArray(input.envKeys)
      ? [...new Set(input.envKeys.filter((k) => typeof k === 'string' && ENV_KEY_PATTERN.test(k.trim())).map((k) => k.trim()))].slice(
          0,
          16,
        )
      : []
    return {
      ok: true,
      server: {
        id,
        name,
        transport: 'stdio',
        command,
        args,
        envKeys,
        url: '',
        authHeader: 'Authorization',
        authScheme: 'Bearer',
        enabled: false,
        allowedTools: [],
        confirmTools: [],
        discoveredTools: [],
        createdAt: Date.now(),
      },
    }
  }

  const url = typeof input.url === 'string' ? input.url.trim() : ''
  if (!isValidHttpUrl(url)) {
    return { ok: false, error: 'URL inválida para servidor Streamable HTTP (use http:// ou https://).' }
  }
  const authHeader =
    typeof input.authHeader === 'string' && /^[A-Za-z0-9-]+$/.test(input.authHeader.trim())
      ? input.authHeader.trim().slice(0, 48)
      : 'Authorization'
  const authScheme =
    typeof input.authScheme === 'string' && /^[A-Za-z0-9-]*$/.test(input.authScheme.trim())
      ? input.authScheme.trim().slice(0, 24)
      : 'Bearer'

  return {
    ok: true,
    server: {
      id,
      name,
      transport: 'http',
      command: '',
      args: [],
      envKeys: [],
      url,
      authHeader,
      authScheme,
      enabled: false,
      allowedTools: [],
      confirmTools: [],
      discoveredTools: [],
      createdAt: Date.now(),
    },
  }
}

function createMcpRegistry(options = {}) {
  const filePath = options.filePath || null
  const secretStore = options.secretStore
  if (!secretStore) throw new Error('secretStore é obrigatório para McpRegistry')

  let servers = []

  if (filePath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      if (Array.isArray(parsed?.servers)) {
        servers = parsed.servers
          .filter((s) => s && typeof s.id === 'string' && SERVER_ID_PATTERN.test(s.id) && !RESERVED_SERVER_IDS.has(s.id))
          .slice(0, MAX_SERVERS)
          .map((s) => ({
            id: s.id,
            name: String(s.name || s.id).slice(0, 64),
            transport: s.transport === 'http' ? 'http' : 'stdio',
            command: typeof s.command === 'string' ? s.command : '',
            args: Array.isArray(s.args) ? s.args.filter((a) => typeof a === 'string') : [],
            envKeys: Array.isArray(s.envKeys) ? s.envKeys.filter((k) => ENV_KEY_PATTERN.test(k)) : [],
            url: typeof s.url === 'string' ? s.url : '',
            authHeader: typeof s.authHeader === 'string' && s.authHeader ? s.authHeader : 'Authorization',
            authScheme: typeof s.authScheme === 'string' ? s.authScheme : 'Bearer',
            enabled: Boolean(s.enabled),
            allowedTools: Array.isArray(s.allowedTools) ? [...new Set(s.allowedTools.filter((t) => typeof t === 'string'))] : [],
            confirmTools: Array.isArray(s.confirmTools) ? [...new Set(s.confirmTools.filter((t) => typeof t === 'string'))] : [],
            discoveredTools: sanitizeDiscoveredTools(s.discoveredTools),
            createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
          }))
      }
    } catch {
      servers = []
    }
  }

  function save() {
    if (!filePath) return
    writeJsonAtomic(filePath, { servers })
  }

  function secretKeyForEnv(serverId, envKey) {
    return `server:${serverId}:env:${envKey}`
  }

  function secretKeyForAuth(serverId) {
    return `server:${serverId}:auth`
  }

  function toPublicServer(s) {
    return {
      id: s.id,
      name: s.name,
      transport: s.transport,
      command: s.command,
      args: [...s.args],
      envKeys: [...s.envKeys],
      url: s.url,
      authHeader: s.authHeader,
      authScheme: s.authScheme,
      hasAuthSecret: secretStore.hasSecret(secretKeyForAuth(s.id)),
      enabled: s.enabled,
      allowedTools: [...s.allowedTools],
      confirmTools: [...s.confirmTools],
      discoveredTools: s.discoveredTools.map((t) => ({ ...t })),
    }
  }

  function listServers() {
    return servers.map(toPublicServer)
  }

  function getServer(id) {
    return servers.find((s) => s.id === id) || null
  }

  function addServer(input) {
    if (servers.length >= MAX_SERVERS) {
      return { ok: false, error: `Limite de ${MAX_SERVERS} servidores MCP atingido.` }
    }
    const existingIds = new Set(servers.map((s) => s.id))
    const validated = validateServerInput(input, existingIds)
    if (!validated.ok) return validated

    const server = validated.server

    // Armazena segredos apenas no cofre (nunca no JSON do registro)
    if (server.transport === 'stdio' && input.env && typeof input.env === 'object') {
      const keys = new Set(server.envKeys)
      for (const [k, v] of Object.entries(input.env)) {
        const cleanKey = k.trim()
        if (!ENV_KEY_PATTERN.test(cleanKey) || typeof v !== 'string') continue
        keys.add(cleanKey)
        if (!isPlaceholderSecret(v)) {
          secretStore.setSecret(secretKeyForEnv(server.id, cleanKey), v)
        }
      }
      server.envKeys = [...keys].slice(0, 16)
    }

    if (server.transport === 'http' && typeof input.authToken === 'string' && !isPlaceholderSecret(input.authToken)) {
      secretStore.setSecret(secretKeyForAuth(server.id), input.authToken.trim())
    }

    servers.push(server)
    save()
    return { ok: true, server: toPublicServer(server) }
  }

  function removeServer(id) {
    const idx = servers.findIndex((s) => s.id === id)
    if (idx === -1) return { ok: false, error: 'Servidor não encontrado.' }
    servers.splice(idx, 1)
    secretStore.deleteByPrefix(`server:${id}:`)
    save()
    return { ok: true }
  }

  function setServerEnabled(id, enabled) {
    const server = getServer(id)
    if (!server || typeof enabled !== 'boolean') {
      return { ok: false, error: 'Servidor ou estado inválido.' }
    }
    server.enabled = enabled
    save()
    return { ok: true, server: toPublicServer(server) }
  }

  function setServerDiscoveredTools(id, tools) {
    const server = getServer(id)
    if (!server) return { ok: false, error: 'Servidor não encontrado.' }
    server.discoveredTools = sanitizeDiscoveredTools(tools)
    // Remove da allowlist ferramentas que deixaram de existir no servidor
    const currentNames = new Set(server.discoveredTools.map((t) => t.name))
    server.allowedTools = server.allowedTools.filter((name) => currentNames.has(name))
    server.confirmTools = server.confirmTools.filter((name) => currentNames.has(name))
    save()
    return { ok: true, server: toPublicServer(server) }
  }

  function setServerToolAllowed(id, toolName, allowed) {
    const server = getServer(id)
    if (!server || typeof toolName !== 'string' || typeof allowed !== 'boolean') {
      return { ok: false, error: 'Parâmetro inválido para permissão da ferramenta.' }
    }
    const clean = toolName.trim()
    if (allowed) {
      if (!server.allowedTools.includes(clean)) server.allowedTools.push(clean)
    } else {
      server.allowedTools = server.allowedTools.filter((t) => t !== clean)
    }
    save()
    return { ok: true, server: toPublicServer(server) }
  }

  function getServerSecrets(id) {
    const server = getServer(id)
    if (!server) return { env: {}, authToken: null }
    const env = {}
    for (const key of server.envKeys) {
      const val = secretStore.getSecret(secretKeyForEnv(id, key))
      if (val !== null) env[key] = val
    }
    const authToken = secretStore.getSecret(secretKeyForAuth(id))
    return { env, authToken }
  }

  function importFromJson(rawJsonText) {
    if (typeof rawJsonText !== 'string' || !rawJsonText.trim()) {
      return { ok: false, error: 'Cole um JSON válido para importar.' }
    }
    let parsed
    try {
      parsed = JSON.parse(rawJsonText)
    } catch {
      return { ok: false, error: 'JSON inválido. Verifique a sintaxe.' }
    }

    const entries = []
    if (parsed && typeof parsed === 'object' && parsed.mcpServers && typeof parsed.mcpServers === 'object') {
      for (const [name, cfg] of Object.entries(parsed.mcpServers)) {
        entries.push({ name, cfg })
      }
    } else if (Array.isArray(parsed)) {
      for (const item of parsed) {
        entries.push({ name: item?.name || item?.id || '', cfg: item })
      }
    } else {
      return { ok: false, error: 'Formato não reconhecido. Use {"mcpServers": { "nome": { ... } }}.' }
    }

    const imported = []
    const warnings = []

    for (const { name, cfg } of entries) {
      if (!cfg || typeof cfg !== 'object') {
        warnings.push(`"${name}": entrada ignorada (objeto inválido).`)
        continue
      }
      if (cfg.type === 'sse' || cfg.transport === 'sse') {
        warnings.push(`"${name}": transporte SSE legado não suportado; use STDIO ou Streamable HTTP.`)
        continue
      }
      const isHttp = Boolean(cfg.url)
      let authToken = ''
      let authHeader = 'Authorization'
      let authScheme = 'Bearer'
      if (isHttp && cfg.headers && typeof cfg.headers === 'object') {
        for (const [hk, hv] of Object.entries(cfg.headers)) {
          if (typeof hv !== 'string') continue
          if (hk.toLowerCase() === 'authorization') {
            const parts = hv.trim().split(/\s+/)
            if (parts.length >= 2) {
              authScheme = parts[0]
              authToken = parts.slice(1).join(' ')
            } else {
              authScheme = ''
              authToken = hv.trim()
            }
          } else if (hk.toLowerCase().includes('key') || hk.toLowerCase().includes('token')) {
            authHeader = hk
            authScheme = ''
            authToken = hv.trim()
          }
        }
      }

      const res = addServer({
        name,
        transport: isHttp ? 'http' : 'stdio',
        command: cfg.command,
        args: cfg.args,
        env: cfg.env,
        url: cfg.url,
        authHeader,
        authScheme,
        authToken,
      })
      if (res.ok) {
        imported.push(res.server.id)
      } else {
        warnings.push(`"${name}": ${res.error}`)
      }
    }

    return {
      ok: imported.length > 0,
      imported,
      warnings,
      error: imported.length === 0 ? warnings[0] || 'Nenhum servidor importado.' : undefined,
    }
  }

  function exportToJson() {
    const mcpServers = {}
    for (const s of servers) {
      if (s.transport === 'stdio') {
        const entry = {
          command: s.command,
          args: [...s.args],
        }
        if (s.envKeys.length > 0) {
          entry.env = {}
          for (const k of s.envKeys) {
            entry.env[k] = `<SECRET:${k}>`
          }
        }
        mcpServers[s.name] = entry
      } else {
        const entry = {
          url: s.url,
        }
        if (secretStore.hasSecret(secretKeyForAuth(s.id))) {
          entry.headers = {
            [s.authHeader]: s.authScheme ? `${s.authScheme} <SECRET>` : '<SECRET>',
          }
        }
        mcpServers[s.name] = entry
      }
    }
    return JSON.stringify({ mcpServers }, null, 2)
  }

  return {
    listServers,
    getServer,
    addServer,
    removeServer,
    setServerEnabled,
    setServerDiscoveredTools,
    setServerToolAllowed,
    getServerSecrets,
    importFromJson,
    exportToJson,
  }
}

module.exports = {
  slugifyServerId,
  validateServerInput,
  createMcpRegistry,
}
