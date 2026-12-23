import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  DEFAULT_ENDPOINT,
  DEFAULT_MODEL,
  PINGO_SYSTEM_PROMPT,
  normalizeLoopbackEndpoint,
  normalizeOllamaEndpoint,
  validateChatConfigPatch,
  saveChatConfig,
  loadChatConfig,
} = require('../electron/llm/config.cjs')
const { buildPromptMessages } = require('../electron/llm/context.cjs')
const { createOllamaProvider, createDemoProvider } = require('../electron/llm/providers.cjs')
const { createChatService } = require('../electron/llm/chat-service.cjs')

function startMockServer(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler)
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        reject(new Error('Endereço inválido do servidor simulado'))
        return
      }
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err ? rej(err) : res()))
          }),
      })
    })
  })
}

test('normalizeLoopbackEndpoint aceita apenas loopback e rejeita endereços externos', () => {
  assert.equal(normalizeLoopbackEndpoint('http://127.0.0.1:11434/'), 'http://127.0.0.1:11434')
  assert.equal(normalizeLoopbackEndpoint('http://localhost:11434'), 'http://localhost:11434')
  assert.equal(normalizeLoopbackEndpoint('https://api.openai.com'), null)
  assert.equal(normalizeLoopbackEndpoint('http://192.168.1.50:11434'), null)
  assert.equal(normalizeLoopbackEndpoint('http://user:pass@127.0.0.1:11434'), null)
  assert.equal(normalizeLoopbackEndpoint('http://127.0.0.1:11434/api/chat'), null)

  // Opt-in LAN privada aceita apenas RFC 1918 e *.local, bloqueando internet pública
  assert.equal(normalizeOllamaEndpoint('http://192.168.68.110:11434/', true), 'http://192.168.68.110:11434')
  assert.equal(normalizeOllamaEndpoint('http://10.0.0.5:11434', true), 'http://10.0.0.5:11434')
  assert.equal(normalizeOllamaEndpoint('http://172.16.0.10:11434', true), 'http://172.16.0.10:11434')
  assert.equal(normalizeOllamaEndpoint('http://pc-casa.local:11434', true), 'http://pc-casa.local:11434')
  assert.equal(normalizeOllamaEndpoint('http://8.8.8.8:11434', true), null)
  assert.equal(normalizeOllamaEndpoint('https://api.openai.com', true), null)
  assert.equal(normalizeOllamaEndpoint('http://172.32.0.1:11434', true), null)

  // validateChatConfigPatch exige opt-in para aceitar LAN privada
  assert.equal(validateChatConfigPatch({ endpoint: 'http://192.168.68.110:11434' }).ok, false)
  assert.equal(
    validateChatConfigPatch({ allowLanEndpoint: true, endpoint: 'http://192.168.68.110:11434' }).ok,
    true,
  )
})

test('validateChatConfigPatch rejeita entradas inválidas e aplica valores válidos', () => {
  assert.equal(validateChatConfigPatch({ endpoint: 'https://evil.example' }).ok, false)
  assert.equal(validateChatConfigPatch({ model: 'bad model name!' }).ok, false)
  assert.equal(validateChatConfigPatch({ contextTokens: 999999 }).ok, false)
  assert.equal(validateChatConfigPatch({ mode: 'openai' }).ok, false)
  assert.equal(validateChatConfigPatch({ responseMode: 'turbo' }).ok, false)

  const ok = validateChatConfigPatch({
    mode: 'ollama',
    endpoint: 'http://127.0.0.1:11434/',
    model: 'gemma4:e4b-mlx',
    responseMode: 'ultra',
    contextTokens: 8192,
    persistHistory: true,
  })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.patch, {
    mode: 'ollama',
    endpoint: 'http://127.0.0.1:11434',
    model: 'gemma4:e4b-mlx',
    responseMode: 'ultra',
    contextTokens: 8192,
    persistHistory: true,
  })
})

test('saveChatConfig e loadChatConfig persistem e recuperam com fallback seguro', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-llm-cfg-'))
  const filePath = path.join(tmpDir, 'chat-config.json')
  try {
    saveChatConfig(filePath, {
      mode: 'demo',
      endpoint: 'http://localhost:11434',
      model: 'llama3.2:3b',
      contextTokens: 6144,
      persistHistory: true,
      timeoutMs: 30000,
    })
    const loaded = loadChatConfig(filePath)
    assert.equal(loaded.mode, 'demo')
    assert.equal(loaded.endpoint, 'http://localhost:11434')
    assert.equal(loaded.model, 'llama3.2:3b')
    assert.equal(loaded.contextTokens, 6144)
    assert.equal(loaded.persistHistory, true)

    fs.writeFileSync(filePath, '{corrompido', 'utf8')
    const recovered = loadChatConfig(filePath)
    assert.equal(recovered.endpoint, DEFAULT_ENDPOINT)
    assert.equal(recovered.model, DEFAULT_MODEL)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('buildPromptMessages mantém system prompt e trunca mensagens antigas fora do orçamento', () => {
  const longText = 'palavra '.repeat(250)
  const history = [
    { id: '1', role: 'user', text: `antiga 1 ${longText}` },
    { id: '2', role: 'assistant', text: `antiga 2 ${longText}` },
    { id: '3', role: 'user', text: 'mensagem recente final' },
  ]
  const built = buildPromptMessages(history, {
    systemPrompt: PINGO_SYSTEM_PROMPT,
    maxContextTokens: 800,
  })
  assert.equal(built.messages[0].role, 'system')
  assert.equal(built.messages[built.messages.length - 1].content, 'mensagem recente final')
  assert.ok(built.truncatedMessages >= 1)
})

test('OllamaProvider checkHealth detecta modelos instalados e modelo ausente', async () => {
  const server = await startMockServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ models: [{ name: 'gemma4:e4b-mlx' }, { name: 'qwen2.5:7b' }] }))
      return
    }
    res.writeHead(404)
    res.end()
  })

  try {
    const installed = createOllamaProvider({ endpoint: server.url, model: 'gemma4:e4b-mlx' })
    const okRes = await installed.checkHealth()
    assert.equal(okRes.ok, true)
    assert.equal(okRes.modelInstalled, true)
    assert.deepEqual(okRes.models, ['gemma4:e4b-mlx', 'qwen2.5:7b'])

    const missing = createOllamaProvider({ endpoint: server.url, model: 'modelo-inexistente:1b' })
    const missingRes = await missing.checkHealth()
    assert.equal(missingRes.ok, false)
    assert.equal(missingRes.reachable, true)
    assert.equal(missingRes.code, 'MODEL_NOT_FOUND')
  } finally {
    await server.close()
  }
})

test('OllamaProvider stream recebe chunks incrementais NDJSON e calcula métricas', async () => {
  let receivedBody: any = null
  const server = await startMockServer((req, res) => {
    if (req.url === '/api/chat' && req.method === 'POST') {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })
      req.on('end', () => {
        receivedBody = JSON.parse(body)
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        res.write(`${JSON.stringify({ message: { role: 'assistant', content: 'Olá, ' }, done: false })}\n`)
        res.write(`${JSON.stringify({ message: { role: 'assistant', content: 'tudo bem?' }, done: false })}\n`)
        res.end(
          `${JSON.stringify({
            message: { role: 'assistant', content: '' },
            done: true,
            prompt_eval_count: 42,
            eval_count: 10,
            eval_duration: 250_000_000,
          })}\n`,
        )
      })
      return
    }
    res.writeHead(404)
    res.end()
  })

  try {
    const provider = createOllamaProvider({
      endpoint: server.url,
      model: 'gemma4:e4b-mlx',
      contextTokens: 4096,
    })
    const events: any[] = []
    for await (const ev of provider.stream([{ role: 'user', content: 'Oi!' }])) {
      events.push(ev)
    }
    assert.equal(receivedBody.model, 'gemma4:e4b-mlx')
    assert.equal(receivedBody.stream, true)
    assert.equal(receivedBody.think, false)
    assert.equal(receivedBody.options.num_ctx, 4096)

    const text = events
      .filter((e) => e.type === 'delta')
      .map((e) => e.content)
      .join('')
    assert.equal(text, 'Olá, tudo bem?')

    const doneEvent = events.find((e) => e.type === 'done')
    assert.ok(doneEvent)
    assert.equal(doneEvent.metrics.promptTokens, 42)
    assert.equal(doneEvent.metrics.completionTokens, 10)
    assert.equal(doneEvent.metrics.tokensPerSecond, 40)
    assert.ok(doneEvent.metrics.ttftMs >= 1)
    assert.ok(doneEvent.metrics.memoryMb > 0)
  } finally {
    await server.close()
  }
})

test('OllamaProvider trata modelo ausente (404), timeout e cancelamento', async () => {
  const server = await startMockServer((req, res) => {
    if (req.url === '/api/chat') {
      let body = ''
      req.on('data', (c) => {
        body += c
      })
      req.on('end', () => {
        const parsed = JSON.parse(body)
        if (parsed.model === 'ausente') {
          res.writeHead(404, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: "model 'ausente' not found" }))
          return
        }
        // Simula resposta lenta para testar timeout e abort
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        res.write(`${JSON.stringify({ message: { content: 'Início...' }, done: false })}\n`)
      })
    }
  })

  try {
    // 1. Modelo ausente
    const missingProvider = createOllamaProvider({ endpoint: server.url, model: 'ausente' })
    const missingEvents: any[] = []
    for await (const ev of missingProvider.stream([{ role: 'user', content: 'Oi' }])) {
      missingEvents.push(ev)
    }
    assert.equal(missingEvents[0].type, 'error')
    assert.equal(missingEvents[0].code, 'MODEL_NOT_FOUND')

    // 2. Timeout
    const slowProvider = createOllamaProvider({ endpoint: server.url, model: 'lento', timeoutMs: 80 })
    const timeoutEvents: any[] = []
    for await (const ev of slowProvider.stream([{ role: 'user', content: 'Oi' }])) {
      timeoutEvents.push(ev)
    }
    const timeoutErr = timeoutEvents.find((e) => e.type === 'error')
    assert.equal(timeoutErr?.code, 'TIMEOUT')

    // 3. Cancelamento via AbortController
    const abortController = new AbortController()
    const cancelProvider = createOllamaProvider({ endpoint: server.url, model: 'lento', timeoutMs: 5000 })
    const cancelEvents: any[] = []
    setTimeout(() => abortController.abort(), 40)
    for await (const ev of cancelProvider.stream([{ role: 'user', content: 'Oi' }], abortController.signal)) {
      cancelEvents.push(ev)
    }
    const cancelErr = cancelEvents.find((e) => e.type === 'error')
    assert.equal(cancelErr?.code, 'ABORTED')
  } finally {
    await server.close()
  }
})

test('OllamaProvider aplica perfis fast/ultra e faz fallback quando modelo não suporta think', async () => {
  const seenPayloads: any[] = []
  const server = await startMockServer((req, res) => {
    if (req.url === '/api/chat' && req.method === 'POST') {
      let body = ''
      req.on('data', (c) => {
        body += c
      })
      req.on('end', () => {
        const parsed = JSON.parse(body)
        seenPayloads.push(parsed)
        if (parsed.model === 'llama3.2:latest' && 'think' in parsed) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'registry.ollama.ai/library/llama3.2:latest does not support thinking' }))
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        res.write(`${JSON.stringify({ message: { content: 'OK' }, done: false })}\n`)
        res.end(`${JSON.stringify({ message: { content: '' }, done: true })}\n`)
      })
    }
  })

  try {
    // 1. Perfil fast envia think: false e num_predict: 256
    const fastProvider = createOllamaProvider({
      endpoint: server.url,
      model: 'gemma4:e4b-mlx',
      responseMode: 'fast',
      contextTokens: 8192,
    })
    for await (const _ev of fastProvider.stream([{ role: 'user', content: 'Oi' }])) {
      // consome stream
    }
    assert.equal(seenPayloads[0].think, false)
    assert.equal(seenPayloads[0].options.num_predict, 256)
    assert.equal(seenPayloads[0].options.num_ctx, 4096)

    // 2. Perfil ultra envia think: true
    const ultraProvider = createOllamaProvider({
      endpoint: server.url,
      model: 'gemma4:e4b-mlx',
      responseMode: 'ultra',
      contextTokens: 8192,
    })
    for await (const _ev of ultraProvider.stream([{ role: 'user', content: 'Oi' }])) {
      // consome stream
    }
    assert.equal(seenPayloads[1].think, true)
    assert.equal(seenPayloads[1].options.num_ctx, 8192)

    // 3. Modelo sem suporte a think faz retry automático sem o campo
    const llamaProvider = createOllamaProvider({
      endpoint: server.url,
      model: 'llama3.2:latest',
      responseMode: 'default',
    })
    const events: any[] = []
    for await (const ev of llamaProvider.stream([{ role: 'user', content: 'Oi' }])) {
      events.push(ev)
    }
    assert.equal('think' in seenPayloads[2], true)
    assert.equal('think' in seenPayloads[3], false)
    assert.equal(events.find((e) => e.type === 'delta')?.content, 'OK')
    assert.equal(events.some((e) => e.type === 'done'), true)
  } finally {
    await server.close()
  }
})

test('OllamaProvider retorna OLLAMA_UNAVAILABLE quando porta local não está escutando', async () => {
  // Abre e fecha rapidamente para obter uma porta livre em loopback
  const temp = await startMockServer((_req, res) => res.end())
  const closedUrl = temp.url
  await temp.close()

  const provider = createOllamaProvider({ endpoint: closedUrl, model: DEFAULT_MODEL, timeoutMs: 2000 })
  const health = await provider.checkHealth()
  assert.equal(health.ok, false)
  assert.equal(health.code, 'OLLAMA_UNAVAILABLE')

  const events: any[] = []
  for await (const ev of provider.stream([{ role: 'user', content: 'Oi' }])) {
    events.push(ev)
  }
  assert.equal(events[0].type, 'error')
  assert.equal(events[0].code, 'OLLAMA_UNAVAILABLE')
})

test('ChatService gerencia persistência opcional, cancelamento, retry e limpeza de histórico', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-chat-svc-'))
  const configFilePath = path.join(tmpDir, 'chat-config.json')
  const historyFilePath = path.join(tmpDir, 'chat-history.json')

  try {
    let failFirst = true
    const service = createChatService({
      configFilePath,
      historyFilePath,
      providerFactory: (cfg: any) => {
        if (cfg.mode === 'demo') {
          return createDemoProvider({ chunkDelayMs: 5 })
        }
        return {
          name: 'stub',
          async checkHealth() {
            return { ok: true, reachable: true, models: ['stub'], modelInstalled: true }
          },
          async *stream(_messages: any, signal: AbortSignal) {
            if (failFirst) {
              failFirst = false
              yield { type: 'error', code: 'OLLAMA_UNAVAILABLE', message: 'Offline' }
              return
            }
            if (signal?.aborted) {
              yield { type: 'error', code: 'ABORTED', message: 'Cancelado' }
              return
            }
            yield { type: 'delta', content: 'Resposta recuperada' }
            yield {
              type: 'done',
              metrics: {
                provider: 'ollama',
                model: 'stub',
                ttftMs: 10,
                totalMs: 20,
                promptTokens: 5,
                completionTokens: 2,
                tokensPerSecond: 100,
                memoryMb: 50,
                contextTokensEstimate: 20,
                truncatedMessages: 0,
              },
            }
          },
        }
      },
    })

    // Primeira tentativa falha; retry não duplica a mensagem do usuário
    const firstEvents: any[] = []
    const r1 = service.sendMessage({ text: 'Teste retry' }, (ev: any) => firstEvents.push(ev))
    assert.equal(r1.ok, true)
    await r1.done
    assert.equal(firstEvents.at(-1).code, 'OLLAMA_UNAVAILABLE')
    assert.equal(service.getState().history.length, 1)

    const retryEvents: any[] = []
    const r2 = service.sendMessage({ retry: true }, (ev: any) => retryEvents.push(ev))
    assert.equal(r2.ok, true)
    await r2.done
    assert.equal(retryEvents.at(-1).type, 'done')
    assert.equal(service.getState().history.length, 2)
    assert.equal(service.getState().history[0].text, 'Teste retry')
    assert.equal(service.getState().history[1].text, 'Resposta recuperada')

    // Persistência desligada por padrão: arquivo não deve existir
    assert.equal(fs.existsSync(historyFilePath), false)

    // Ligar persistência salva o histórico atual
    service.updateConfig({ persistHistory: true })
    assert.equal(fs.existsSync(historyFilePath), true)

    // Limpar histórico apaga memória e arquivo
    service.clearHistory()
    assert.equal(service.getState().history.length, 0)
    assert.equal(fs.existsSync(historyFilePath), false)

    // Modo demo com cancelamento
    service.updateConfig({ mode: 'demo' })
    const demoEvents: any[] = []
    const r3 = service.sendMessage({ text: 'Oi!' }, (ev: any) => demoEvents.push(ev))
    assert.equal(r3.ok, true)
    service.cancel(r3.requestId)
    await r3.done
    assert.equal(service.getState().busy, false)
    assert.equal(demoEvents.at(-1).code, 'ABORTED')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('ChatService gerencia múltiplas conversas isoladas por perfil (personal vs work)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-multi-conv-'))
  const configFilePath = path.join(tmpDir, 'chat-config.json')
  const historyFilePath = path.join(tmpDir, 'chat-history.json')

  try {
    const service = createChatService({
      configFilePath,
      historyFilePath,
      providerFactory: () => createDemoProvider({ chunkDelayMs: 0 }),
    })
    service.updateConfig({ mode: 'demo', persistHistory: true })

    // Conversa 1 no perfil personal
    const r1 = service.sendMessage({ text: 'Planejar viagem de férias' })
    await r1.done
    const conv1Id = service.getState().activeConversationId
    assert.equal(service.getState().conversations[0].title, 'Planejar viagem de férias')

    // Cria Conversa 2 no perfil personal
    service.createConversation()
    const r2 = service.sendMessage({ text: 'Receita de café gelado' })
    await r2.done
    const conv2Id = service.getState().activeConversationId
    assert.equal(service.getState().conversations.length, 2)
    assert.notEqual(conv1Id, conv2Id)

    // Renomear e alternar
    service.renameConversation(conv2Id, 'Café Especial')
    assert.equal(service.getState().conversations.find((c: any) => c.id === conv2Id)?.title, 'Café Especial')
    service.selectConversation(conv1Id)
    assert.equal(service.getState().history[0].text, 'Planejar viagem de férias')

    // Trocar para perfil work isola totalmente as conversas
    service.setProfile('work')
    assert.equal(service.getState().conversations.length, 1)
    assert.equal(service.getState().history.length, 0)
    const rw = service.sendMessage({ text: 'Sprint do trimestre' })
    await rw.done
    assert.equal(service.getState().history[0].text, 'Sprint do trimestre')

    // Voltar para personal preserva as 2 conversas e excluir remove apenas a selecionada
    service.setProfile('personal')
    assert.equal(service.getState().conversations.length, 2)
    service.deleteConversation(conv2Id)
    assert.equal(service.getState().conversations.length, 1)
    assert.equal(service.getState().conversations[0].id, conv1Id)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Configuração customizada de prompt, prompt de voz e parâmetros da LLM é validada, persistida e aplicada', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-custom-llm-'))
  const configFilePath = path.join(tmpDir, 'chat-config.json')
  try {
    // Validação rejeita parâmetros fora da faixa
    assert.equal(validateChatConfigPatch({ temperature: 3 }).ok, false)
    assert.equal(validateChatConfigPatch({ topP: 0.01 }).ok, false)
    assert.equal(validateChatConfigPatch({ repeatPenalty: 2.0 }).ok, false)
    assert.equal(validateChatConfigPatch({ maxTokens: 10 }).ok, false)
    assert.equal(validateChatConfigPatch({ thinkMode: 'invalid' }).ok, false)

    let capturedPayload: any = null
    let capturedSystem = ''
    const service = createChatService({
      configFilePath,
      historyFilePath: path.join(tmpDir, 'chat-history.json'),
      providerFactory: (cfg: any) => {
        capturedPayload = cfg
        return {
          name: 'stub',
          async checkHealth() {
            return { ok: true, reachable: true, models: ['stub'], modelInstalled: true }
          },
          async *stream(messages: any[]) {
            capturedSystem = messages[0].content
            yield { type: 'delta', content: 'Ok!' }
            yield { type: 'done', metrics: null }
          },
        }
      },
    })

    const updated = service.updateConfig({
      systemPrompt: 'Você é um mentor técnico direto e bem-humorado.',
      voicePrompt: 'Fale bem curto e sem pontuação complexa.',
      temperature: 0.35,
      topP: 0.85,
      repeatPenalty: 1.15,
      maxTokens: 512,
      thinkMode: 'on',
    })
    assert.equal(updated.ok, true)
    assert.equal(updated.config.temperature, 0.35)
    assert.equal(updated.config.topP, 0.85)
    assert.equal(updated.config.repeatPenalty, 1.15)
    assert.equal(updated.config.maxTokens, 512)
    assert.equal(updated.config.thinkMode, 'on')

    const sent = service.sendMessage({ text: 'Oi', voiceMode: true })
    await sent.done
    assert.match(capturedSystem, /mentor técnico direto/)
    assert.match(capturedSystem, /Fale bem curto e sem pontuação complexa/)
    // Guardrails do core continuam protegidos mesmo com prompt customizado
    assert.match(capturedSystem, /DADOS NÃO CONFIÁVEIS/)
    assert.equal(capturedPayload.temperature, 0.35)
    assert.equal(capturedPayload.topP, 0.85)
    assert.equal(capturedPayload.repeatPenalty, 1.15)
    assert.equal(capturedPayload.maxTokens, 512)
    assert.equal(capturedPayload.thinkMode, 'on')

    // Persistência sobrevive ao recarregar do disco
    const reloaded = loadChatConfig(configFilePath)
    assert.equal(reloaded.systemPrompt, 'Você é um mentor técnico direto e bem-humorado.')
    assert.equal(reloaded.temperature, 0.35)
    assert.equal(reloaded.maxTokens, 512)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
