const { execFile } = require('node:child_process')
const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js')
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js')

const DEFAULT_GEO_URL = 'https://geocoding-api.open-meteo.com'
const DEFAULT_WEATHER_URL = 'https://api.open-meteo.com'
const DEFAULT_YAHOO_URL = 'https://query1.finance.yahoo.com'
const DEFAULT_FX_URL = 'https://economia.awesomeapi.com.br'

const REQUEST_TIMEOUT_MS = 8000
const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX_REQUESTS = 10

const FX_ALIASES = Object.freeze({
  dolar: 'USD-BRL',
  'dólar': 'USD-BRL',
  usd: 'USD-BRL',
  'usd-brl': 'USD-BRL',
  usdbrl: 'USD-BRL',
  euro: 'EUR-BRL',
  eur: 'EUR-BRL',
  'eur-brl': 'EUR-BRL',
  eurbrl: 'EUR-BRL',
  bitcoin: 'BTC-BRL',
  btc: 'BTC-BRL',
  'btc-brl': 'BTC-BRL',
  btcbrl: 'BTC-BRL',
})

const YAHOO_ALIASES = Object.freeze({
  ibovespa: '^BVSP',
  ibov: '^BVSP',
  bvsp: '^BVSP',
  '^bvsp': '^BVSP',
  sp500: '^GSPC',
  's&p500': '^GSPC',
  's&p 500': '^GSPC',
  '^gspc': '^GSPC',
  nasdaq: '^IXIC',
  '^ixic': '^IXIC',
})

const requestTimestamps = []

function checkRateLimit() {
  const now = Date.now()
  while (requestTimestamps.length > 0 && now - requestTimestamps[0] > RATE_LIMIT_WINDOW_MS) {
    requestTimestamps.shift()
  }
  if (requestTimestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    return false
  }
  requestTimestamps.push(now)
  return true
}

function isTlsChainError(err) {
  const code = err?.cause?.code || err?.code || ''
  return (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'
  )
}

function fetchJsonViaMacOsCurl(url) {
  return new Promise((resolve) => {
    const args = [
      '-sS',
      '--max-time',
      String(Math.ceil(REQUEST_TIMEOUT_MS / 1000)),
      '-H',
      'Accept: application/json',
      '-H',
      'User-Agent: PingoDesktop/0.5 (local-first assistant)',
      '-w',
      '\n%{http_code}',
      '--',
      url,
    ]
    execFile('/usr/bin/curl', args, { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err) {
        if (err.code === 28 || err.killed) {
          resolve({ ok: false, error: 'Tempo esgotado ao consultar a fonte externa.' })
          return
        }
        resolve({ ok: false, error: 'Não foi possível conectar à fonte externa.' })
        return
      }
      const trimmed = String(stdout || '').trimEnd()
      const lastNewline = trimmed.lastIndexOf('\n')
      const body = lastNewline === -1 ? '' : trimmed.slice(0, lastNewline)
      const status = Number(lastNewline === -1 ? trimmed : trimmed.slice(lastNewline + 1))
      if (!Number.isFinite(status) || status < 200 || status >= 300) {
        resolve({ ok: false, status, error: `API externa retornou HTTP ${status || 'inválido'}.` })
        return
      }
      try {
        resolve({ ok: true, data: JSON.parse(body) })
      } catch {
        resolve({ ok: false, error: 'Resposta inválida da fonte externa.' })
      }
    })
  })
}

async function fetchJsonWithTimeout(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('TIMEOUT')), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PingoDesktop/0.5 (local-first assistant)',
      },
      signal: controller.signal,
    })
    if (!res.ok) {
      return { ok: false, status: res.status, error: `API externa retornou HTTP ${res.status}.` }
    }
    const data = await res.json()
    return { ok: true, data }
  } catch (err) {
    if (err?.name === 'AbortError' || err?.message === 'TIMEOUT') {
      return { ok: false, error: 'Tempo esgotado ao consultar a fonte externa.' }
    }
    // No macOS com CA corporativa no Keychain do sistema, recorre ao curl nativo (TLS estrito, sem -k)
    if (process.platform === 'darwin' && url.startsWith('https://') && isTlsChainError(err)) {
      return fetchJsonViaMacOsCurl(url)
    }
    return { ok: false, error: 'Não foi possível conectar à fonte externa.' }
  } finally {
    clearTimeout(timer)
  }
}

function summarizeRainPeriods(hourlyTimes, hourlyProbs, hourlyPrecip) {
  if (!Array.isArray(hourlyTimes) || hourlyTimes.length === 0) return []
  const todayPrefix = String(hourlyTimes[0]).slice(0, 10)
  const buckets = [
    { label: 'Manhã (06h–12h)', start: 6, end: 12, maxProb: 0, totalMm: 0, count: 0 },
    { label: 'Tarde (12h–18h)', start: 12, end: 18, maxProb: 0, totalMm: 0, count: 0 },
    { label: 'Noite (18h–24h)', start: 18, end: 24, maxProb: 0, totalMm: 0, count: 0 },
  ]

  for (let i = 0; i < hourlyTimes.length; i++) {
    const t = String(hourlyTimes[i])
    if (!t.startsWith(todayPrefix)) continue
    const hour = Number(t.slice(11, 13))
    if (!Number.isFinite(hour)) continue
    const prob = Number(hourlyProbs?.[i] ?? 0)
    const mm = Number(hourlyPrecip?.[i] ?? 0)
    for (const b of buckets) {
      if (hour >= b.start && hour < b.end) {
        b.maxProb = Math.max(b.maxProb, Number.isFinite(prob) ? prob : 0)
        b.totalMm += Number.isFinite(mm) ? mm : 0
        b.count += 1
      }
    }
  }

  return buckets
    .filter((b) => b.count > 0)
    .map((b) => ({
      period: b.label,
      maxRainProbabilityPercent: Math.round(b.maxProb),
      precipitationMm: Number(b.totalMm.toFixed(1)),
    }))
}

async function fetchWeatherForecast({ city }, env = process.env) {
  const targetCity = (typeof city === 'string' && city.trim()) || (env.PINGO_DEFAULT_CITY || '').trim()
  if (!targetCity) {
    return {
      ok: false,
      error: 'Informe uma cidade na pergunta ou configure uma cidade padrão na aba Ferramentas.',
    }
  }
  if (!checkRateLimit()) {
    return { ok: false, error: 'Limite de consultas externas por minuto atingido. Aguarde um instante.' }
  }

  const geoBase = (env.PINGO_WEATHER_GEO_URL || DEFAULT_GEO_URL).replace(/\/$/, '')
  const weatherBase = (env.PINGO_WEATHER_API_URL || DEFAULT_WEATHER_URL).replace(/\/$/, '')

  const geoUrl = `${geoBase}/v1/search?name=${encodeURIComponent(targetCity)}&count=1&language=pt&format=json`
  const geoRes = await fetchJsonWithTimeout(geoUrl)
  if (!geoRes.ok) return { ok: false, error: geoRes.error }

  const place = Array.isArray(geoRes.data?.results) ? geoRes.data.results[0] : null
  if (!place || typeof place.latitude !== 'number' || typeof place.longitude !== 'number') {
    return { ok: false, error: `Cidade "${targetCity}" não encontrada na base meteorológica.` }
  }

  const forecastUrl =
    `${weatherBase}/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    '&current=temperature_2m,precipitation,weather_code' +
    '&hourly=precipitation_probability,precipitation,temperature_2m' +
    '&daily=precipitation_probability_max,temperature_2m_max,temperature_2m_min' +
    '&timezone=auto&forecast_days=2'

  const wRes = await fetchJsonWithTimeout(forecastUrl)
  if (!wRes.ok) return { ok: false, error: wRes.error }

  const d = wRes.data || {}
  const timezone = d.timezone || place.timezone || 'UTC'
  const periods = summarizeRainPeriods(
    d.hourly?.time,
    d.hourly?.precipitation_probability,
    d.hourly?.precipitation,
  )
  const maxRainToday = Array.isArray(d.daily?.precipitation_probability_max)
    ? Number(d.daily.precipitation_probability_max[0])
    : periods.reduce((acc, p) => Math.max(acc, p.maxRainProbabilityPercent), 0)

  const resolvedLocation = [place.name, place.admin1, place.country].filter(Boolean).join(', ')

  return {
    ok: true,
    data: {
      location: resolvedLocation,
      date: Array.isArray(d.daily?.time) ? d.daily.time[0] : new Date().toISOString().slice(0, 10),
      currentTemperatureC: typeof d.current?.temperature_2m === 'number' ? d.current.temperature_2m : null,
      currentPrecipitationMm: typeof d.current?.precipitation === 'number' ? d.current.precipitation : null,
      todayMinC: Array.isArray(d.daily?.temperature_2m_min) ? d.daily.temperature_2m_min[0] : null,
      todayMaxC: Array.isArray(d.daily?.temperature_2m_max) ? d.daily.temperature_2m_max[0] : null,
      todayMaxRainProbabilityPercent: Number.isFinite(maxRainToday) ? Math.round(maxRainToday) : null,
      rainPeriodsToday: periods,
      units: { temperature: '°C', precipitation: 'mm', probability: '%' },
      timezone,
      fetchedAt: new Date().toISOString(),
      source: 'Open-Meteo',
    },
  }
}

function resolveFinanceTarget(rawSymbol) {
  const clean = typeof rawSymbol === 'string' ? rawSymbol.trim() : ''
  if (!clean) return null
  const lower = clean.toLowerCase()
  if (FX_ALIASES[lower]) {
    return { provider: 'awesomeapi', symbol: FX_ALIASES[lower] }
  }
  if (YAHOO_ALIASES[lower]) {
    return { provider: 'yahoo', symbol: YAHOO_ALIASES[lower] }
  }
  const upper = clean.toUpperCase()
  // Ação brasileira padrão (ex.: PETR4, VALE3, BOVA11) -> sufixo .SA no Yahoo Finance
  if (/^[A-Z]{4}\d{1,2}$/.test(upper)) {
    return { provider: 'yahoo', symbol: `${upper}.SA` }
  }
  if (/^[A-Z0-9^.=_-]{1,16}$/.test(upper)) {
    return { provider: 'yahoo', symbol: upper }
  }
  return null
}

function formatTimestamp(ms, timezone) {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timezone || 'America/Sao_Paulo',
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString()
  }
}

async function fetchFinanceQuote({ symbol }, env = process.env) {
  const target = resolveFinanceTarget(symbol)
  if (!target) {
    return {
      ok: false,
      error: 'Símbolo financeiro inválido. Exemplos: IBOVESPA, USD-BRL, PETR4, ^GSPC.',
    }
  }
  if (!checkRateLimit()) {
    return { ok: false, error: 'Limite de consultas externas por minuto atingido. Aguarde um instante.' }
  }

  if (target.provider === 'awesomeapi') {
    const fxBase = (env.PINGO_FINANCE_FX_URL || DEFAULT_FX_URL).replace(/\/$/, '')
    const res = await fetchJsonWithTimeout(`${fxBase}/json/last/${encodeURIComponent(target.symbol)}`)
    if (!res.ok) return { ok: false, error: res.error }

    const key = target.symbol.replace('-', '')
    const quote = res.data?.[key]
    if (!quote || !quote.bid) {
      return { ok: false, error: `Cotação não encontrada para ${target.symbol}.` }
    }
    const tsMs = quote.timestamp ? Number(quote.timestamp) * 1000 : Date.now()
    const timezone = 'America/Sao_Paulo'
    return {
      ok: true,
      data: {
        symbol: target.symbol,
        name: quote.name || target.symbol,
        price: Number(quote.bid),
        changePercent: quote.pctChange !== undefined ? Number(quote.pctChange) : null,
        unit: quote.codein || 'BRL',
        marketTimeIso: new Date(tsMs).toISOString(),
        marketTimeFormatted: formatTimestamp(tsMs, timezone),
        timezone,
        isDelayed: false,
        delayNote: 'Cotação cambial de referência (atualização contínua).',
        fetchedAt: new Date().toISOString(),
        source: 'AwesomeAPI',
      },
    }
  }

  const yahooBase = (env.PINGO_FINANCE_YAHOO_URL || DEFAULT_YAHOO_URL).replace(/\/$/, '')
  const url = `${yahooBase}/v8/finance/chart/${encodeURIComponent(target.symbol)}?range=1d&interval=5m`
  const res = await fetchJsonWithTimeout(url)
  if (!res.ok) return { ok: false, error: res.error }

  const meta = res.data?.chart?.result?.[0]?.meta
  if (!meta || typeof meta.regularMarketPrice !== 'number') {
    return { ok: false, error: `Cotação não encontrada para "${target.symbol}".` }
  }

  const price = meta.regularMarketPrice
  const prevClose = typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : null
  const changePercent =
    prevClose && prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : null
  const marketTimeMs = typeof meta.regularMarketTime === 'number' ? meta.regularMarketTime * 1000 : Date.now()
  const timezone = meta.exchangeTimezoneName || 'America/Sao_Paulo'
  const isIndex = target.symbol.startsWith('^')

  return {
    ok: true,
    data: {
      symbol: meta.symbol || target.symbol,
      name: meta.shortName || meta.longName || target.symbol,
      price,
      changePercent,
      unit: isIndex ? 'pontos' : meta.currency || 'BRL',
      currency: meta.currency || null,
      marketTimeIso: new Date(marketTimeMs).toISOString(),
      marketTimeFormatted: formatTimestamp(marketTimeMs, timezone),
      timezone,
      isDelayed: true,
      delayNote: 'Cotação com atraso (tipicamente ~15 minutos em índices e ações B3/globais).',
      fetchedAt: new Date().toISOString(),
      source: 'Yahoo Finance',
    },
  }
}

async function main() {
  const server = new Server(
    { name: 'pingo-external-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'weather_forecast',
        description: 'Consulta previsão do tempo e probabilidade de chuva por período para uma cidade explícita (Open-Meteo).',
        inputSchema: {
          type: 'object',
          properties: {
            city: { type: 'string', description: 'Nome da cidade (ex.: São Paulo, Curitiba). Opcional se houver cidade padrão.' },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'finance_quote',
        description: 'Consulta cotação de índice, ação ou câmbio (ex.: IBOVESPA, USD-BRL, PETR4) com fonte, horário e indicador de atraso.',
        inputSchema: {
          type: 'object',
          properties: {
            symbol: { type: 'string', description: 'Símbolo ou nome do ativo (ex.: IBOVESPA, USD-BRL, EUR-BRL, PETR4).' },
          },
          required: ['symbol'],
          additionalProperties: false,
        },
      },
    ],
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const args = request.params.arguments || {}
    let result
    if (name === 'weather_forecast') {
      result = await fetchWeatherForecast(args, process.env)
    } else if (name === 'finance_quote') {
      result = await fetchFinanceQuote(args, process.env)
    } else {
      result = { ok: false, error: 'Ferramenta externa desconhecida.' }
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

module.exports = {
  resolveFinanceTarget,
  summarizeRainPeriods,
  fetchWeatherForecast,
  fetchFinanceQuote,
}
