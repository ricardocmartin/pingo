const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const MAX_AUDIT_ENTRIES = 100

const TOOL_CATALOG = Object.freeze([
  {
    name: 'system_metrics',
    server: 'system',
    group: 'system',
    label: 'Métricas do sistema',
    description: 'CPU, memória, disco, uptime e processos (somente leitura).',
    risk: 'read',
    requiresConfirmation: false,
    defaultEnabled: true,
  },
  {
    name: 'fs_search_files',
    server: 'filesystem',
    group: 'filesystem',
    label: 'Buscar arquivos autorizados',
    description: 'Pesquisa nomes e trechos na pasta Markdown autorizada (somente leitura).',
    risk: 'read',
    requiresConfirmation: false,
    defaultEnabled: true,
  },
  {
    name: 'fs_read_file',
    server: 'filesystem',
    group: 'filesystem',
    label: 'Ler arquivo autorizado',
    description: 'Lê arquivo Markdown dentro da pasta autorizada (somente leitura).',
    risk: 'read',
    requiresConfirmation: false,
    defaultEnabled: true,
  },
  {
    name: 'tasks_list',
    server: 'tasks',
    group: 'tasks',
    label: 'Listar lembretes',
    description: 'Consulta lembretes locais salvos (somente leitura).',
    risk: 'read',
    requiresConfirmation: false,
    defaultEnabled: true,
  },
  {
    name: 'tasks_create',
    server: 'tasks',
    group: 'tasks',
    label: 'Criar lembrete',
    description: 'Cria lembrete local mediante confirmação explícita.',
    risk: 'write',
    requiresConfirmation: true,
    defaultEnabled: true,
  },
  {
    name: 'tasks_cancel',
    server: 'tasks',
    group: 'tasks',
    label: 'Cancelar lembrete',
    description: 'Cancela lembrete pendente mediante confirmação explícita.',
    risk: 'write',
    requiresConfirmation: true,
    defaultEnabled: true,
  },
])

const CATALOG_BY_NAME = new Map(TOOL_CATALOG.map((item) => [item.name, item]))

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp`
  fs.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tempPath, filePath)
}

function defaultEnabledMap() {
  const map = {}
  for (const item of TOOL_CATALOG) {
    map[item.name] = item.defaultEnabled
  }
  return map
}

function sanitizeEnabledMap(raw) {
  const base = defaultEnabledMap()
  if (!raw || typeof raw !== 'object') return base
  for (const item of TOOL_CATALOG) {
    if (typeof raw[item.name] === 'boolean') {
      base[item.name] = raw[item.name]
    }
  }
  return base
}

function createPermissionManager(options = {}) {
  const configFilePath = options.configFilePath || null
  const auditFilePath = options.auditFilePath || null

  let enabledTools = defaultEnabledMap()
  if (configFilePath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configFilePath, 'utf8'))
      enabledTools = sanitizeEnabledMap(parsed?.enabledTools)
    } catch {
      enabledTools = defaultEnabledMap()
    }
  }

  let auditLog = []
  if (auditFilePath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(auditFilePath, 'utf8'))
      if (Array.isArray(parsed)) {
        auditLog = parsed.slice(-MAX_AUDIT_ENTRIES)
      }
    } catch {
      auditLog = []
    }
  }

  function saveConfig() {
    if (!configFilePath) return
    writeJsonAtomic(configFilePath, { enabledTools })
  }

  function saveAudit() {
    if (!auditFilePath) return
    writeJsonAtomic(auditFilePath, auditLog)
  }

  function getToolMeta(toolName) {
    return CATALOG_BY_NAME.get(toolName) || null
  }

  function evaluate(toolName) {
    const meta = getToolMeta(toolName)
    if (!meta) return { decision: 'deny', reason: 'UNKNOWN_TOOL', meta: null }
    if (!enabledTools[toolName]) return { decision: 'deny', reason: 'TOOL_DISABLED', meta }
    if (meta.requiresConfirmation) return { decision: 'confirm', reason: 'REQUIRES_CONFIRMATION', meta }
    return { decision: 'allow', reason: 'READ_ONLY_ENABLED', meta }
  }

  function setToolEnabled(toolName, enabled) {
    if (!CATALOG_BY_NAME.has(toolName) || typeof enabled !== 'boolean') {
      return { ok: false, error: 'Ferramenta ou estado inválido.' }
    }
    enabledTools[toolName] = enabled
    saveConfig()
    return { ok: true, tools: getToolsState() }
  }

  function recordAudit({ toolName, server, decision, status, durationMs, errorCode }) {
    const entry = {
      id: crypto.randomUUID().slice(0, 8),
      timestamp: new Date().toISOString(),
      toolName: String(toolName || 'unknown'),
      server: String(server || 'unknown'),
      decision: String(decision || 'denied'),
      status: String(status || 'blocked'),
      durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
      errorCode: errorCode ? String(errorCode) : undefined,
    }
    auditLog = [...auditLog, entry].slice(-MAX_AUDIT_ENTRIES)
    saveAudit()
    return entry
  }

  function getAuditLog(limit = 25) {
    const cap = Math.max(1, Math.min(MAX_AUDIT_ENTRIES, Number(limit) || 25))
    return auditLog.slice(-cap).reverse()
  }

  function getToolsState() {
    return TOOL_CATALOG.map((item) => ({
      ...item,
      enabled: Boolean(enabledTools[item.name]),
    }))
  }

  return {
    getToolMeta,
    evaluate,
    setToolEnabled,
    recordAudit,
    getAuditLog,
    getToolsState,
  }
}

module.exports = {
  TOOL_CATALOG,
  createPermissionManager,
}
