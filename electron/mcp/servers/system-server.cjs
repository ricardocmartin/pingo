const fs = require('node:fs')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js')
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js')

function bytesToGb(bytes) {
  return Number((bytes / (1024 ** 3)).toFixed(2))
}

function formatUptime(seconds) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  const parts = []
  if (days > 0) parts.push(`${days}d`)
  if (hours > 0) parts.push(`${hours}h`)
  parts.push(`${mins}min`)
  return parts.join(' ')
}

function readDiskMetrics() {
  try {
    const stat = fs.statfsSync('/')
    const total = stat.bsize * stat.blocks
    const free = stat.bsize * stat.bavail
    const used = Math.max(0, total - free)
    return {
      mount: '/',
      totalGb: bytesToGb(total),
      usedGb: bytesToGb(used),
      availableGb: bytesToGb(free),
      usedPercent: total > 0 ? Number(((used / total) * 100).toFixed(1)) : 0,
    }
  } catch {
    return null
  }
}

function readTopProcesses(limit = 5) {
  try {
    const out = execFileSync('ps', ['-axo', 'pid,%cpu,%mem,comm'], {
      encoding: 'utf8',
      timeout: 2000,
    })
    const lines = out.trim().split('\n').slice(1)
    const parsed = lines
      .map((line) => {
        const match = /^\s*(\d+)\s+([\d.]+)\s+([\d.]+)\s+(.+)$/.exec(line)
        if (!match) return null
        return {
          pid: Number(match[1]),
          cpuPercent: Number(match[2]),
          memPercent: Number(match[3]),
          name: match[4].trim().split('/').pop() || match[4].trim(),
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.cpuPercent - a.cpuPercent || b.memPercent - a.memPercent)
      .slice(0, Math.min(8, Math.max(1, limit)))
    return parsed
  } catch {
    return []
  }
}

function collectSystemMetrics(includeProcesses = false) {
  const cpus = os.cpus() || []
  const totalMem = os.totalmem()
  const freeMem = os.freemem()
  const usedMem = Math.max(0, totalMem - freeMem)
  const uptimeSeconds = Math.round(os.uptime())
  const now = new Date()
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

  const payload = {
    timestamp: now.toISOString(),
    timezone,
    platform: `${os.platform()} ${os.arch()}`,
    cpu: {
      model: cpus[0]?.model || 'desconhecido',
      cores: cpus.length,
      loadAvg1m5m15m: os.loadavg().map((v) => Number(v.toFixed(2))),
    },
    memory: {
      totalGb: bytesToGb(totalMem),
      usedGb: bytesToGb(usedMem),
      freeGb: bytesToGb(freeMem),
      usedPercent: totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(1)) : 0,
    },
    disk: readDiskMetrics(),
    uptime: {
      seconds: uptimeSeconds,
      formatted: formatUptime(uptimeSeconds),
    },
  }

  if (includeProcesses) {
    payload.topProcesses = readTopProcesses(5)
  }

  return payload
}

async function main() {
  const server = new Server(
    { name: 'pingo-system-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'system_metrics',
        description: 'Retorna métricas reais somente leitura do computador (CPU, memória, disco, uptime e processos opcionais) com unidades e timestamp.',
        inputSchema: {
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
    ],
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name !== 'system_metrics') {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'Ferramenta desconhecida.' }) }],
      }
    }
    const includeProcesses = Boolean(request.params.arguments?.includeProcesses)
    const data = collectSystemMetrics(includeProcesses)
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, data }) }],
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

module.exports = { collectSystemMetrics }
