const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js')
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js')
const { createRemindersStore } = require('../reminders-store.cjs')

const LIMITATION_NOTE = 'Lembrete salvo localmente; a notificação só dispara enquanto o Pingo estiver aberto.'

async function main() {
  const dbPath = process.env.PINGO_REMINDERS_DB
  if (!dbPath) {
    throw new Error('PINGO_REMINDERS_DB não configurado')
  }
  const store = createRemindersStore(dbPath)

  const server = new Server(
    { name: 'pingo-tasks-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'tasks_list',
        description: 'Lista os lembretes pendentes (ou todos) com ID, data/hora e fuso horário.',
        inputSchema: {
          type: 'object',
          properties: {
            includeAll: { type: 'boolean', description: 'Se verdadeiro, inclui lembretes disparados e cancelados.' },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'tasks_create',
        description: 'Cria um lembrete simples local. Informe dueAtIso (ISO-8601 com fuso) ou inMinutes (minutos a partir de agora).',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Descrição curta do lembrete.' },
            dueAtIso: { type: 'string', description: 'Data e hora em formato ISO-8601.' },
            inMinutes: { type: 'number', description: 'Minutos a partir de agora (1 a 43200).' },
          },
          required: ['title'],
          additionalProperties: false,
        },
      },
      {
        name: 'tasks_cancel',
        description: 'Cancela um lembrete pendente pelo ID.',
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'ID do lembrete pendente.' },
          },
          required: ['id'],
          additionalProperties: false,
        },
      },
    ],
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const args = request.params.arguments || {}
    let result

    if (name === 'tasks_list') {
      const reminders = store.listReminders({ includeAll: Boolean(args.includeAll) })
      result = { ok: true, data: { reminders, limitationNote: LIMITATION_NOTE } }
    } else if (name === 'tasks_create') {
      const created = store.createReminder({
        title: args.title,
        dueAtIso: args.dueAtIso,
        inMinutes: args.inMinutes,
      })
      result = created.ok
        ? { ok: true, data: { reminder: created.reminder, limitationNote: LIMITATION_NOTE } }
        : created
    } else if (name === 'tasks_cancel') {
      const cancelled = store.cancelReminder(args.id)
      result = cancelled.ok ? { ok: true, data: { reminder: cancelled.reminder } } : cancelled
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

  process.on('SIGTERM', () => {
    store.close()
    process.exit(0)
  })
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
