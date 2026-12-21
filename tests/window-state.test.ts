import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  COMPACT_SIZE,
  EXPANDED_SIZE,
  SETTINGS_MIN_SIZE,
  CHAT_MODE_SIZE,
  DEFAULT_SHORTCUT,
  isValidShortcut,
  sanitizeVisualState,
  resolveInitialBounds,
  computeChatModeBounds,
  computeSettingsBounds,
  computeResizedBounds,
  computeMovedBounds,
  ensureBoundsVisible,
  validateMoveDelta,
  loadVisualState,
  saveVisualState,
} = require('../electron/window-state.cjs')
const { createTrayIconBitmap } = require('../electron/tray-icon.cjs')

const primaryDisplay = { workArea: { x: 0, y: 25, width: 1440, height: 875 } }
const secondaryDisplay = { workArea: { x: 1440, y: 0, width: 1920, height: 1080 } }

test('sanitizeVisualState descarta campos extras e valores inválidos', () => {
  const sanitized = sanitizeVisualState({
    x: 120.7,
    y: Number.NaN,
    width: 520,
    height: 640,
    expanded: false,
    chatMode: true,
    muted: true,
    soundsEnabled: false,
    soundVolume: 1.5,
    shortcut: 'CommandOrControl+Alt+P',
    messages: ['segredo que não deve ser persistido'],
  })
  assert.equal(sanitized.x, 121)
  assert.equal(sanitized.y, null)
  assert.equal(sanitized.width, 520)
  assert.equal(sanitized.height, 640)
  assert.equal(sanitized.expanded, false)
  assert.equal(sanitized.chatMode, true)
  assert.equal(sanitized.muted, true)
  assert.equal(sanitized.soundsEnabled, false)
  assert.equal(sanitized.soundVolume, 1)
  assert.equal(sanitized.shortcut, 'CommandOrControl+Alt+P')
  assert.equal('messages' in sanitized, false)
})

test('computeChatModeBounds e computeSettingsBounds garantem dimensões confortáveis dentro da área útil', () => {
  const chatBounds = computeChatModeBounds({}, [primaryDisplay], primaryDisplay.workArea)
  assert.equal(chatBounds.width, CHAT_MODE_SIZE.width)
  assert.equal(chatBounds.height, CHAT_MODE_SIZE.height)
  assert.ok(chatBounds.x >= primaryDisplay.workArea.x)
  assert.ok(chatBounds.y >= primaryDisplay.workArea.y)

  const compactExpanded = { x: 1000, y: 300, width: EXPANDED_SIZE.width, height: EXPANDED_SIZE.height }
  const settingsBounds = computeSettingsBounds(compactExpanded, primaryDisplay.workArea)
  assert.ok(settingsBounds.width >= SETTINGS_MIN_SIZE.width)
  assert.ok(settingsBounds.height >= SETTINGS_MIN_SIZE.height)
  assert.ok(settingsBounds.x + settingsBounds.width <= primaryDisplay.workArea.x + primaryDisplay.workArea.width)
})

test('isValidShortcut aceita atalhos válidos e rejeita entradas inválidas', () => {
  assert.equal(isValidShortcut(''), true)
  assert.equal(isValidShortcut(DEFAULT_SHORTCUT), true)
  assert.equal(isValidShortcut('CommandOrControl+Shift+Space'), true)
  assert.equal(isValidShortcut('P'), false)
  assert.equal(isValidShortcut('Command+InvalidKey'), false)
  assert.equal(isValidShortcut(123), false)
})

test('resolveInitialBounds posiciona no canto inferior direito por padrão', () => {
  const bounds = resolveInitialBounds({}, [primaryDisplay], primaryDisplay.workArea)
  assert.equal(bounds.width, EXPANDED_SIZE.width)
  assert.equal(bounds.height, EXPANDED_SIZE.height)
  assert.equal(bounds.x, 1440 - EXPANDED_SIZE.width - 20)
  assert.equal(bounds.y, 25 + 875 - EXPANDED_SIZE.height - 20)
})

test('resolveInitialBounds restaura posição no monitor secundário quando conectado', () => {
  const bounds = resolveInitialBounds(
    { x: 1600, y: 200, expanded: false },
    [primaryDisplay, secondaryDisplay],
    primaryDisplay.workArea,
  )
  assert.deepEqual(bounds, {
    x: 1600,
    y: 200,
    width: COMPACT_SIZE.width,
    height: COMPACT_SIZE.height,
  })
})

test('resolveInitialBounds volta para área útil do monitor primário se monitor salvo foi desconectado', () => {
  const bounds = resolveInitialBounds(
    { x: 2500, y: 400, expanded: false },
    [primaryDisplay],
    primaryDisplay.workArea,
  )
  assert.equal(bounds.width, COMPACT_SIZE.width)
  assert.equal(bounds.height, COMPACT_SIZE.height)
  assert.ok(bounds.x >= primaryDisplay.workArea.x)
  assert.ok(bounds.x + bounds.width <= primaryDisplay.workArea.x + primaryDisplay.workArea.width)
  assert.ok(bounds.y >= primaryDisplay.workArea.y)
  assert.ok(bounds.y + bounds.height <= primaryDisplay.workArea.y + primaryDisplay.workArea.height)
})

test('computeResizedBounds mantém âncora inferior direita ao recolher e expandir', () => {
  const expandedBounds = { x: 1000, y: 300, width: EXPANDED_SIZE.width, height: EXPANDED_SIZE.height }
  const compactBounds = computeResizedBounds(expandedBounds, false, primaryDisplay.workArea)
  assert.equal(compactBounds.width, COMPACT_SIZE.width)
  assert.equal(compactBounds.height, COMPACT_SIZE.height)
  assert.equal(compactBounds.x + compactBounds.width, expandedBounds.x + expandedBounds.width)
  assert.equal(compactBounds.y + compactBounds.height, expandedBounds.y + expandedBounds.height)

  const reExpanded = computeResizedBounds(compactBounds, true, primaryDisplay.workArea)
  assert.deepEqual(reExpanded, expandedBounds)
})

test('computeMovedBounds permite arrastar e mantém janela dentro da área útil', () => {
  const start = { x: 100, y: 100, width: COMPACT_SIZE.width, height: COMPACT_SIZE.height }
  const moved = computeMovedBounds(start, -500, -500, [primaryDisplay], primaryDisplay.workArea)
  assert.equal(moved.x, primaryDisplay.workArea.x)
  assert.equal(moved.y, primaryDisplay.workArea.y)
})

test('ensureBoundsVisible traz janela de volta após desconexão de monitor', () => {
  const offscreen = { x: 1900, y: 300, width: COMPACT_SIZE.width, height: COMPACT_SIZE.height }
  const safe = ensureBoundsVisible(offscreen, [primaryDisplay], primaryDisplay.workArea)
  assert.equal(safe.x, primaryDisplay.workArea.x + primaryDisplay.workArea.width - COMPACT_SIZE.width)
  assert.equal(safe.y, 300)
})

test('validateMoveDelta rejeita valores não numéricos ou extremos', () => {
  assert.deepEqual(validateMoveDelta({ dx: 12.4, dy: -8.6 }), { dx: 12, dy: -9 })
  assert.equal(validateMoveDelta({ dx: Number.NaN, dy: 0 }), null)
  assert.equal(validateMoveDelta({ dx: 99999, dy: 0 }), null)
  assert.equal(validateMoveDelta(null), null)
})

test('saveVisualState e loadVisualState persistem e recuperam estado visual com segurança', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingo-state-'))
  const filePath = path.join(tmpDir, 'window-state.json')
  try {
    saveVisualState(filePath, {
      x: 500,
      y: 250,
      expanded: false,
      muted: true,
      shortcut: 'CommandOrControl+Shift+Space',
    })
    const loaded = loadVisualState(filePath)
    assert.equal(loaded.x, 500)
    assert.equal(loaded.y, 250)
    assert.equal(loaded.expanded, false)
    assert.equal(loaded.muted, true)
    assert.equal(loaded.shortcut, 'CommandOrControl+Shift+Space')

    fs.writeFileSync(filePath, '{corrompido', 'utf8')
    const recovered = loadVisualState(filePath)
    assert.equal(recovered.expanded, true)
    assert.equal(recovered.muted, false)
    assert.equal(recovered.shortcut, DEFAULT_SHORTCUT)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('createTrayIconBitmap gera bitmap válido com pixels visíveis e fundo transparente', () => {
  const bitmap = createTrayIconBitmap(36)
  assert.equal(bitmap.width, 36)
  assert.equal(bitmap.height, 36)
  assert.equal(bitmap.buffer.length, 36 * 36 * 4)
  // Canto superior esquerdo deve ser transparente
  assert.equal(bitmap.buffer[3], 0)
  // Deve haver pixels opacos compondo a gota
  let opaqueCount = 0
  for (let i = 3; i < bitmap.buffer.length; i += 4) {
    if (bitmap.buffer[i] === 255) opaqueCount++
  }
  assert.ok(opaqueCount > 200)
  assert.ok(opaqueCount < 36 * 36)
})
