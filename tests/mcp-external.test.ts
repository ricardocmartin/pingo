import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createMcpManager } = require('../electron/mcp/mcp-manager.cjs')
const { createChatService } = require('../electron/llm/chat-service.cjs')

function startFixtureServer(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler)
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('Endereço inválido'))
        return
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((res, rej) => server.close((err) => (err ? rej(err) : res()))),
      })
    })
  })
}

test('Rede desabilitada por padrão impede chamadas externas e não faz tráfego', async () => {
  let hitCount = 0
  const server = await startFixtureServer((_req, res) => {
    hitCount += 1
    res.writeHead(200)
    res.end('{}')
  })
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-ext-off-'))
  const manager = createMcpManager({
    baseDir: tmpDir,
    externalEnvOverrides: {
      PINGO_WEATHER_GEO_URL: server.url,
      PINGO_WEATHER_API_URL: server.url,
      PINGO_FINANCE_YAHOO_URL: server.url,
      PINGO_FINANCE_FX_URL: server.url,
    },
  })

  try {
    assert.equal(manager.getState().networkEnabled, false)
    const enabledNames = manager.getEnabledToolDefinitions().map((t: any) => t.function.name)
    assert.equal(enabledNames.includes('weather_forecast'), false)
    assert.equal(enabledNames.includes('finance_quote'), false)

    const wRes = await manager.executeToolCall('weather_forecast', { city: 'São Paulo' })
    assert.equal(wRes.ok, false)
    assert.equal(wRes.code, 'NETWORK_DISABLED')

    const fRes = await manager.executeToolCall('finance_quote', { symbol: 'IBOVESPA' })
    assert.equal(fRes.ok, false)
    assert.equal(fRes.code, 'NETWORK_DISABLED')

    assert.equal(hitCount, 0)
  } finally {
    await manager.closeAll()
    await server.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('MCP externo weather_forecast retorna previsão por período, fonte e fuso sem vazar contexto pessoal', async () => {
  const seenUrls: string[] = []
  const server = await startFixtureServer((req, res) => {
    seenUrls.push(req.url || '')
    if (req.url?.startsWith('/v1/search')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          results: [
            {
              name: 'Curitiba',
              admin1: 'Paraná',
              country: 'Brasil',
              latitude: -25.4284,
              longitude: -49.2733,
              timezone: 'America/Sao_Paulo',
            },
          ],
        }),
      )
      return
    }
    if (req.url?.startsWith('/v1/forecast')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          timezone: 'America/Sao_Paulo',
          current: { temperature_2m: 21.5, precipitation: 0 },
          daily: {
            time: ['2026-12-21'],
            temperature_2m_min: [16.2],
            temperature_2m_max: [25.4],
            precipitation_probability_max: [75],
          },
          hourly: {
            time: ['2026-12-21T09:00', '2026-12-21T15:00', '2026-12-21T20:00'],
            precipitation_probability: [15, 75, 40],
            precipitation: [0, 3.4, 0.8],
            temperature_2m: [19, 24, 18],
          },
        }),
      )
      return
    }
    res.writeHead(404)
    res.end()
  })

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-ext-weather-'))
  const manager = createMcpManager({
    baseDir: tmpDir,
    externalEnvOverrides: {
      PINGO_WEATHER_GEO_URL: server.url,
      PINGO_WEATHER_API_URL: server.url,
    },
  })

  try {
    manager.setNetworkEnabled(true)
    manager.setToolEnabled('weather_forecast', true)

    const res = await manager.executeToolCall('weather_forecast', { city: 'Curitiba' })
    assert.equal(res.ok, true)
    assert.equal(res.data.location, 'Curitiba, Paraná, Brasil')
    assert.equal(res.data.source, 'Open-Meteo')
    assert.equal(res.data.timezone, 'America/Sao_Paulo')
    assert.equal(res.data.todayMaxRainProbabilityPercent, 75)
    assert.equal(res.data.rainPeriodsToday.length, 3)
    assert.equal(res.data.rainPeriodsToday[1].period, 'Tarde (12h–18h)')
    assert.equal(res.data.rainPeriodsToday[1].maxRainProbabilityPercent, 75)

    // Apenas a cidade foi enviada na URL, sem dados pessoais
    assert.ok(seenUrls[0].includes('name=Curitiba'))
  } finally {
    await manager.closeAll()
    await server.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('MCP externo finance_quote informa valor, fonte, fuso e atraso para Ibovespa e trata erro sem inventar', async () => {
  const server = await startFixtureServer((req, res) => {
    if (req.url?.startsWith('/v8/finance/chart/%5EBVSP')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  symbol: '^BVSP',
                  shortName: 'IBOVESPA',
                  regularMarketPrice: 128450.5,
                  chartPreviousClose: 127200.0,
                  regularMarketTime: 1797865200,
                  exchangeTimezoneName: 'America/Sao_Paulo',
                  currency: 'BRL',
                },
              },
            ],
          },
        }),
      )
      return
    }
    if (req.url?.startsWith('/json/last/USD-BRL')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          USDBRL: {
            name: 'Dólar Americano/Real Brasileiro',
            bid: '5.42',
            pctChange: '-0.35',
            codein: 'BRL',
            timestamp: '1797865200',
          },
        }),
      )
      return
    }
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'upstream error' }))
  })

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-ext-fin-'))
  const manager = createMcpManager({
    baseDir: tmpDir,
    externalEnvOverrides: {
      PINGO_FINANCE_YAHOO_URL: server.url,
      PINGO_FINANCE_FX_URL: server.url,
    },
  })

  try {
    manager.setNetworkEnabled(true)
    manager.setToolEnabled('finance_quote', true)

    const ibov = await manager.executeToolCall('finance_quote', { symbol: 'IBOVESPA' })
    assert.equal(ibov.ok, true)
    assert.equal(ibov.data.price, 128450.5)
    assert.equal(ibov.data.unit, 'pontos')
    assert.equal(ibov.data.source, 'Yahoo Finance')
    assert.equal(ibov.data.timezone, 'America/Sao_Paulo')
    assert.equal(ibov.data.isDelayed, true)
    assert.match(ibov.data.delayNote, /atraso/i)

    const usd = await manager.executeToolCall('finance_quote', { symbol: 'dólar' })
    assert.equal(usd.ok, true)
    assert.equal(usd.data.price, 5.42)
    assert.equal(usd.data.source, 'AwesomeAPI')
    assert.equal(usd.data.isDelayed, false)

    // Erro HTTP 500 retorna falha estruturada sem inventar valor
    const failed = await manager.executeToolCall('finance_quote', { symbol: 'ERRO500' })
    assert.equal(failed.ok, false)

    // Integração com ChatService emite tool_start (isExternal: true) e proveniência em sources
    let turn = 0
    const chatService = createChatService({
      configFilePath: path.join(tmpDir, 'chat-config.json'),
      historyFilePath: path.join(tmpDir, 'chat-history.json'),
      mcpManager: manager,
      providerFactory: () => ({
        name: 'stub',
        async checkHealth() {
          return { ok: true, reachable: true, models: ['stub'], modelInstalled: true }
        },
        async *stream() {
          turn += 1
          if (turn === 1) {
            yield { type: 'tool_calls', calls: [{ name: 'finance_quote', arguments: { symbol: 'IBOVESPA' } }] }
            yield { type: 'done', metrics: null }
            return
          }
          yield { type: 'delta', content: 'Ibovespa em 128.450,5 pontos (Yahoo Finance, com atraso).' }
          yield { type: 'done', metrics: null }
        },
      }),
    })

    const events: any[] = []
    const sent = chatService.sendMessage({ text: 'Qual a cotação do Ibovespa?' }, (ev: any) => events.push(ev))
    assert.equal(sent.ok, true)
    await sent.done

    assert.equal(events.some((e) => e.type === 'tool_start' && e.isExternal === true), true)
    const doneEv = events.find((e) => e.type === 'done')
    assert.equal(doneEv.sources[0].kind, 'external')
    assert.equal(doneEv.sources[0].file, 'Yahoo Finance')
  } finally {
    await manager.closeAll()
    await server.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
