import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createMcpManager } = require('../electron/mcp/mcp-manager.cjs')
const { createReminderRunner } = require('../electron/mcp/reminder-runner.cjs')
const { createChatService } = require('../electron/llm/chat-service.cjs')

test('MCP STDIO system_metrics retorna métricas reais com unidade e timestamp', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-mcp-sys-'))
  const manager = createMcpManager({ baseDir: tmpDir })
  try {
    const res = await manager.executeToolCall('system_metrics', { includeProcesses: false })
    assert.equal(res.ok, true)
    assert.ok(typeof res.data.timestamp === 'string' && !Number.isNaN(Date.parse(res.data.timestamp)))
    assert.ok(typeof res.data.timezone === 'string' && res.data.timezone.length > 0)
    assert.ok(res.data.cpu.cores >= 1)
    assert.ok(res.data.memory.totalGb > 0)
    assert.ok(res.data.disk === null || res.data.disk.totalGb > 0)
    assert.ok(res.data.uptime.seconds >= 0)

    const audit = manager.getState().audit
    assert.equal(audit[0].toolName, 'system_metrics')
    assert.equal(audit[0].status, 'ok')
    assert.equal(audit[0].decision, 'allowed')
  } finally {
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('MCP STDIO filesystem busca/lê apenas dentro da pasta autorizada e bloqueia traversal/symlinks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-mcp-fs-'))
  const userDataDir = path.join(tmpDir, 'userdata')
  const allowedDir = path.join(tmpDir, 'allowed')
  const outsideDir = path.join(tmpDir, 'outside')
  fs.mkdirSync(allowedDir, { recursive: true })
  fs.mkdirSync(outsideDir, { recursive: true })

  fs.writeFileSync(path.join(allowedDir, 'notas.md'), '# Notas\nReunião de arquitetura amanhã.\n', 'utf8')
  const secretFile = path.join(outsideDir, 'secreto.md')
  fs.writeFileSync(secretFile, '# Secreto\nDados fora da pasta.\n', 'utf8')
  fs.symlinkSync(secretFile, path.join(allowedDir, 'link-externo.md'))

  const manager = createMcpManager({
    baseDir: userDataDir,
    getAuthorizedFsRoot: () => allowedDir,
  })

  try {
    const search = await manager.executeToolCall('fs_search_files', { query: 'arquitetura' })
    assert.equal(search.ok, true)
    assert.equal(search.data.matches.length, 1)
    assert.equal(search.data.matches[0].path, 'notas.md')

    const readOk = await manager.executeToolCall('fs_read_file', { path: 'notas.md' })
    assert.equal(readOk.ok, true)
    assert.match(readOk.data.content, /Reunião de arquitetura/)

    const readTraversal = await manager.executeToolCall('fs_read_file', { path: '../outside/secreto.md' })
    assert.equal(readTraversal.ok, false)

    const readSymlink = await manager.executeToolCall('fs_read_file', { path: 'link-externo.md' })
    assert.equal(readSymlink.ok, false)
  } finally {
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Ferramenta desativada e argumentos inválidos são bloqueados com erro seguro e auditados', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-mcp-perm-'))
  const manager = createMcpManager({ baseDir: tmpDir })
  try {
    manager.setToolEnabled('system_metrics', false)
    const disabledRes = await manager.executeToolCall('system_metrics', {})
    assert.equal(disabledRes.ok, false)
    assert.equal(disabledRes.code, 'TOOL_DISABLED')

    const invalidArgsRes = await manager.executeToolCall('tasks_create', { title: '' })
    assert.equal(invalidArgsRes.ok, false)
    assert.equal(invalidArgsRes.code, 'INVALID_ARGS')

    const unknownRes = await manager.executeToolCall('shell_exec', { cmd: 'rm -rf /' })
    assert.equal(unknownRes.ok, false)
    assert.equal(unknownRes.code, 'UNKNOWN_TOOL')

    const audit = manager.getState().audit
    assert.equal(audit.length, 3)
    // Auditoria não deve armazenar argumentos sensíveis
    assert.equal('args' in audit[0], false)
  } finally {
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('MCP STDIO tasks exige confirmação, lista com fuso e cancelar impede disparo no ReminderRunner', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-mcp-tasks-'))
  const dbPath = path.join(tmpDir, 'reminders.sqlite')
  const manager = createMcpManager({ baseDir: tmpDir, remindersDbPath: dbPath })
  const fired: any[] = []
  const runner = createReminderRunner({
    dbPath,
    onReminderFired: (r: any) => fired.push(r),
  })

  try {
    // 1. Recusa impede criação
    const rejected = await manager.executeToolCall(
      'tasks_create',
      { title: 'Tomar água', inMinutes: 5 },
      { requestConfirmation: async () => ({ approved: false }) },
    )
    assert.equal(rejected.ok, false)
    assert.equal(rejected.code, 'USER_REJECTED')

    // 2. Aprovação cria lembrete com data/hora e fuso
    const created = await manager.executeToolCall(
      'tasks_create',
      { title: 'Tomar água', inMinutes: 5 },
      { requestConfirmation: async () => ({ approved: true }) },
    )
    assert.equal(created.ok, true)
    const reminderId = created.data.reminder.id
    assert.ok(created.data.reminder.timezone.length > 0)
    assert.ok(created.data.reminder.dueAtFormatted.length > 0)

    const listed = await manager.executeToolCall('tasks_list', {})
    assert.equal(listed.ok, true)
    assert.equal(listed.data.reminders.length, 1)
    assert.equal(listed.data.reminders[0].id, reminderId)

    // 3. Cancelar impede disparo mesmo após o horário
    const cancelled = await manager.executeToolCall(
      'tasks_cancel',
      { id: reminderId },
      { requestConfirmation: async () => ({ approved: true }) },
    )
    assert.equal(cancelled.ok, true)
    runner.tick(Date.now() + 10 * 60 * 1000)
    assert.equal(fired.length, 0)

    // 4. Novo lembrete não cancelado dispara quando vence
    const created2 = await manager.executeToolCall(
      'tasks_create',
      { title: 'Alongar', inMinutes: 1 },
      { requestConfirmation: async () => ({ approved: true }) },
    )
    assert.equal(created2.ok, true)
    runner.tick(Date.now() + 2 * 60 * 1000)
    assert.equal(fired.length, 1)
    assert.equal(fired[0].title, 'Alongar')
  } finally {
    runner.stop()
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('ChatService executa loop de tool calling com confirmação explícita e trata erro de tool call inválida', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-mcp-loop-'))
  const dbPath = path.join(tmpDir, 'reminders.sqlite')
  const manager = createMcpManager({ baseDir: tmpDir, remindersDbPath: dbPath })

  try {
    let callCount = 0
    let receivedToolMessages: any[] = []
    const chatService = createChatService({
      configFilePath: path.join(tmpDir, 'chat-config.json'),
      historyFilePath: path.join(tmpDir, 'chat-history.json'),
      mcpManager: manager,
      providerFactory: () => ({
        name: 'stub',
        async checkHealth() {
          return { ok: true, reachable: true, models: ['stub'], modelInstalled: true }
        },
        async *stream(messages: any[]) {
          callCount += 1
          if (callCount === 1) {
            yield {
              type: 'tool_calls',
              calls: [
                { name: 'tasks_create', arguments: { title: 'Pausa café', inMinutes: 10 } },
                { name: 'ferramenta_invalida', arguments: {} },
              ],
            }
            yield { type: 'done', metrics: null }
            return
          }
          receivedToolMessages = messages.filter((m) => m.role === 'tool')
          yield { type: 'delta', content: 'Lembrete "Pausa café" criado com sucesso após sua confirmação.' }
          yield { type: 'done', metrics: null }
        },
      }),
    })

    const events: any[] = []
    const sendRes = chatService.sendMessage({ text: 'Me lembre de fazer pausa café em 10 min' }, (ev: any) => {
      events.push(ev)
      if (ev.type === 'tool_confirm') {
        chatService.resolveToolConfirmation(ev.confirmationId, true)
      }
    })
    assert.equal(sendRes.ok, true)
    await sendRes.done

    assert.equal(events.some((e) => e.type === 'tool_confirm' && e.toolName === 'tasks_create'), true)
    const doneEv = events.find((e) => e.type === 'done')
    assert.deepEqual(doneEv.toolsUsed, ['tasks_create'])
    // Tool call inválida recebeu erro estruturado (ok: false)
    assert.equal(receivedToolMessages.length, 2)
    assert.match(receivedToolMessages[0].content, /Pausa café/)
    assert.match(receivedToolMessages[1].content, /"ok":false/)
  } finally {
    await manager.closeAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
