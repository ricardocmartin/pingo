const fs = require('node:fs')
const path = require('node:path')

const COMPACT_SIZE = Object.freeze({ width: 112, height: 116 })
const EXPANDED_SIZE = Object.freeze({ width: 388, height: 530 })
const COMPANION_MIN_SIZE = Object.freeze({ width: 340, height: 440 })
const COMPANION_MAX_SIZE = Object.freeze({ width: 960, height: 860 })
const SETTINGS_MIN_SIZE = Object.freeze({ width: 640, height: 560 })
const CHAT_MODE_SIZE = Object.freeze({ width: 920, height: 680 })
const CHAT_MODE_MIN_SIZE = Object.freeze({ width: 680, height: 500 })
const DEFAULT_MARGIN = 20
const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+P'

const SHORTCUT_PRESETS = Object.freeze([
  { label: '⌘⇧P (padrão)', accelerator: 'CommandOrControl+Shift+P' },
  { label: '⌘⌥P', accelerator: 'CommandOrControl+Alt+P' },
  { label: '⌘⇧Espaço', accelerator: 'CommandOrControl+Shift+Space' },
  { label: 'Desativado', accelerator: '' },
])

const VALID_MODIFIERS = new Set([
  'Command',
  'Cmd',
  'Control',
  'Ctrl',
  'CommandOrControl',
  'CmdOrCtrl',
  'Alt',
  'Option',
  'AltGr',
  'Shift',
  'Super',
  'Meta',
])

const VALID_KEY_PATTERN = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Plus|Minus)$/

const DEFAULT_VISUAL_STATE = Object.freeze({
  x: null,
  y: null,
  width: EXPANDED_SIZE.width,
  height: EXPANDED_SIZE.height,
  expanded: true,
  chatMode: false,
  chatX: null,
  chatY: null,
  chatWidth: CHAT_MODE_SIZE.width,
  chatHeight: CHAT_MODE_SIZE.height,
  muted: false,
  soundsEnabled: true,
  soundVolume: 0.55,
  shortcut: DEFAULT_SHORTCUT,
})

function isValidShortcut(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed === '') return true
  if (trimmed.length > 64) return false
  const parts = trimmed.split('+').map((part) => part.trim()).filter(Boolean)
  if (parts.length < 2 || parts.length > 4) return false
  const key = parts[parts.length - 1]
  const modifiers = parts.slice(0, -1)
  if (!VALID_KEY_PATTERN.test(key)) return false
  return modifiers.every((mod) => VALID_MODIFIERS.has(mod))
}

function clampNumber(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, value))
}

function clampCompanionSize(width, height) {
  return {
    width: Math.round(clampNumber(width, COMPANION_MIN_SIZE.width, COMPANION_MAX_SIZE.width, EXPANDED_SIZE.width)),
    height: Math.round(clampNumber(height, COMPANION_MIN_SIZE.height, COMPANION_MAX_SIZE.height, EXPANDED_SIZE.height)),
  }
}

function clampChatSize(width, height) {
  return {
    width: Math.round(clampNumber(width, CHAT_MODE_MIN_SIZE.width, 1600, CHAT_MODE_SIZE.width)),
    height: Math.round(clampNumber(height, CHAT_MODE_MIN_SIZE.height, 1200, CHAT_MODE_SIZE.height)),
  }
}

function sanitizeVisualState(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_VISUAL_STATE }
  }
  const x = typeof raw.x === 'number' && Number.isFinite(raw.x) ? Math.round(raw.x) : null
  const y = typeof raw.y === 'number' && Number.isFinite(raw.y) ? Math.round(raw.y) : null
  const companionSize = clampCompanionSize(raw.width, raw.height)
  const expanded = typeof raw.expanded === 'boolean' ? raw.expanded : DEFAULT_VISUAL_STATE.expanded
  const chatMode = typeof raw.chatMode === 'boolean' ? raw.chatMode : DEFAULT_VISUAL_STATE.chatMode
  const chatX = typeof raw.chatX === 'number' && Number.isFinite(raw.chatX) ? Math.round(raw.chatX) : null
  const chatY = typeof raw.chatY === 'number' && Number.isFinite(raw.chatY) ? Math.round(raw.chatY) : null
  const chatSize = clampChatSize(raw.chatWidth, raw.chatHeight)
  const muted = typeof raw.muted === 'boolean' ? raw.muted : DEFAULT_VISUAL_STATE.muted
  const soundsEnabled =
    typeof raw.soundsEnabled === 'boolean' ? raw.soundsEnabled : DEFAULT_VISUAL_STATE.soundsEnabled
  const soundVolume = Number(clampNumber(raw.soundVolume, 0, 1, DEFAULT_VISUAL_STATE.soundVolume).toFixed(2))
  const shortcut = isValidShortcut(raw.shortcut) ? raw.shortcut.trim() : DEFAULT_VISUAL_STATE.shortcut
  return {
    x,
    y,
    width: companionSize.width,
    height: companionSize.height,
    expanded,
    chatMode,
    chatX,
    chatY,
    chatWidth: chatSize.width,
    chatHeight: chatSize.height,
    muted,
    soundsEnabled,
    soundVolume,
    shortcut,
  }
}

function getSizeForMode(expanded, workArea, savedState) {
  const target = expanded
    ? clampCompanionSize(savedState?.width, savedState?.height)
    : COMPACT_SIZE
  return {
    width: Math.min(workArea.width, target.width),
    height: Math.min(workArea.height, target.height),
  }
}

function intersectionArea(a, b) {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (right <= left || bottom <= top) return 0
  return (right - left) * (bottom - top)
}

function findTargetWorkArea(bounds, displays, primaryWorkArea) {
  if (!Array.isArray(displays) || displays.length === 0) {
    return primaryWorkArea
  }
  let bestArea = null
  let bestOverlap = 0
  for (const display of displays) {
    const workArea = display && display.workArea ? display.workArea : display
    if (!workArea) continue
    const overlap = intersectionArea(bounds, workArea)
    if (overlap > bestOverlap) {
      bestOverlap = overlap
      bestArea = workArea
    }
  }
  return bestArea || primaryWorkArea
}

function clampBoundsToWorkArea(bounds, workArea) {
  const width = Math.min(workArea.width, Math.max(1, Math.round(bounds.width)))
  const height = Math.min(workArea.height, Math.max(1, Math.round(bounds.height)))
  const minX = workArea.x
  const maxX = workArea.x + workArea.width - width
  const minY = workArea.y
  const maxY = workArea.y + workArea.height - height
  const x = Math.max(minX, Math.min(Math.round(bounds.x), maxX))
  const y = Math.max(minY, Math.min(Math.round(bounds.y), maxY))
  return { x, y, width, height }
}

function getDefaultBounds(expanded, primaryWorkArea, savedState) {
  const size = getSizeForMode(expanded, primaryWorkArea, savedState)
  return clampBoundsToWorkArea(
    {
      x: primaryWorkArea.x + primaryWorkArea.width - size.width - DEFAULT_MARGIN,
      y: primaryWorkArea.y + primaryWorkArea.height - size.height - DEFAULT_MARGIN,
      width: size.width,
      height: size.height,
    },
    primaryWorkArea,
  )
}

function computeChatModeBounds(savedState, displays, primaryWorkArea) {
  const state = sanitizeVisualState(savedState)
  const size = clampChatSize(state.chatWidth, state.chatHeight)
  if (state.chatX !== null && state.chatY !== null) {
    const probe = { x: state.chatX, y: state.chatY, width: size.width, height: size.height }
    const targetArea = findTargetWorkArea(probe, displays, primaryWorkArea)
    return clampBoundsToWorkArea(probe, targetArea)
  }
  const width = Math.min(primaryWorkArea.width - 40, size.width)
  const height = Math.min(primaryWorkArea.height - 40, size.height)
  return clampBoundsToWorkArea(
    {
      x: primaryWorkArea.x + Math.round((primaryWorkArea.width - width) / 2),
      y: primaryWorkArea.y + Math.round((primaryWorkArea.height - height) / 2),
      width,
      height,
    },
    primaryWorkArea,
  )
}

function computeSettingsBounds(currentBounds, workArea) {
  const width = Math.min(workArea.width, Math.max(currentBounds.width, SETTINGS_MIN_SIZE.width))
  const height = Math.min(workArea.height, Math.max(currentBounds.height, SETTINGS_MIN_SIZE.height))
  return clampBoundsToWorkArea(
    {
      x: currentBounds.x + currentBounds.width - width,
      y: currentBounds.y + currentBounds.height - height,
      width,
      height,
    },
    workArea,
  )
}

function resolveInitialBounds(savedState, displays, primaryWorkArea) {
  const state = sanitizeVisualState(savedState)
  if (state.chatMode) {
    return computeChatModeBounds(state, displays, primaryWorkArea)
  }
  if (state.x === null || state.y === null) {
    return getDefaultBounds(state.expanded, primaryWorkArea, state)
  }
  const probeSize = state.expanded ? clampCompanionSize(state.width, state.height) : COMPACT_SIZE
  const probeBounds = { x: state.x, y: state.y, width: probeSize.width, height: probeSize.height }
  const targetArea = findTargetWorkArea(probeBounds, displays, primaryWorkArea)
  const size = getSizeForMode(state.expanded, targetArea, state)
  return clampBoundsToWorkArea(
    { x: state.x, y: state.y, width: size.width, height: size.height },
    targetArea,
  )
}

function computeResizedBounds(currentBounds, nextExpanded, workArea, savedState) {
  const size = getSizeForMode(nextExpanded, workArea, savedState)
  return clampBoundsToWorkArea(
    {
      x: currentBounds.x + currentBounds.width - size.width,
      y: currentBounds.y + currentBounds.height - size.height,
      width: size.width,
      height: size.height,
    },
    workArea,
  )
}

function computeMovedBounds(currentBounds, dx, dy, displays, primaryWorkArea) {
  const proposed = {
    x: Math.round(currentBounds.x + dx),
    y: Math.round(currentBounds.y + dy),
    width: currentBounds.width,
    height: currentBounds.height,
  }
  const targetArea = findTargetWorkArea(proposed, displays, primaryWorkArea)
  return clampBoundsToWorkArea(proposed, targetArea)
}

function ensureBoundsVisible(currentBounds, displays, primaryWorkArea) {
  const targetArea = findTargetWorkArea(currentBounds, displays, primaryWorkArea)
  return clampBoundsToWorkArea(currentBounds, targetArea)
}

function validateMoveDelta(payload) {
  if (!payload || typeof payload !== 'object') return null
  const { dx, dy } = payload
  if (typeof dx !== 'number' || typeof dy !== 'number') return null
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  if (Math.abs(dx) > 10000 || Math.abs(dy) > 10000) return null
  return { dx: Math.round(dx), dy: Math.round(dy) }
}

function loadVisualState(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(content)
    return sanitizeVisualState(parsed)
  } catch {
    return { ...DEFAULT_VISUAL_STATE }
  }
}

function saveVisualState(filePath, state) {
  const clean = sanitizeVisualState(state)
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tempPath = `${filePath}.tmp`
  fs.writeFileSync(tempPath, `${JSON.stringify(clean, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tempPath, filePath)
  return clean
}

module.exports = {
  COMPACT_SIZE,
  EXPANDED_SIZE,
  COMPANION_MIN_SIZE,
  COMPANION_MAX_SIZE,
  SETTINGS_MIN_SIZE,
  CHAT_MODE_SIZE,
  CHAT_MODE_MIN_SIZE,
  DEFAULT_MARGIN,
  DEFAULT_SHORTCUT,
  SHORTCUT_PRESETS,
  DEFAULT_VISUAL_STATE,
  isValidShortcut,
  clampCompanionSize,
  clampChatSize,
  sanitizeVisualState,
  getSizeForMode,
  findTargetWorkArea,
  clampBoundsToWorkArea,
  getDefaultBounds,
  computeChatModeBounds,
  computeSettingsBounds,
  resolveInitialBounds,
  computeResizedBounds,
  computeMovedBounds,
  ensureBoundsVisible,
  validateMoveDelta,
  loadVisualState,
  saveVisualState,
}
