const { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, safeStorage, screen, shell, systemPreferences, Tray } = require('electron')
const path = require('node:path')
const {
  CHAT_MODE_MIN_SIZE,
  COMPACT_SIZE,
  COMPANION_MAX_SIZE,
  COMPANION_MIN_SIZE,
  DEFAULT_VISUAL_STATE,
  SHORTCUT_PRESETS,
  computeChatModeBounds,
  computeMovedBounds,
  computeResizedBounds,
  computeSettingsBounds,
  ensureBoundsVisible,
  getDefaultBounds,
  isValidShortcut,
  loadVisualState,
  resolveInitialBounds,
  saveVisualState,
  validateMoveDelta,
} = require('./window-state.cjs')
const { createTrayIconBitmap } = require('./tray-icon.cjs')
const { createChatService } = require('./llm/chat-service.cjs')
const { createContextService } = require('./context/context-service.cjs')
const { createMcpManager } = require('./mcp/mcp-manager.cjs')
const { createReminderRunner } = require('./mcp/reminder-runner.cjs')
const { createTtsService } = require('./natural/tts.cjs')
const { createSttService } = require('./natural/stt.cjs')
const { captureScreenPreview } = require('./natural/screenshot.cjs')

const DEV_URL = 'http://127.0.0.1:5173'
let mainWindow
let tray
let stateFilePath
let chatService
let contextService
let mcpManager
let reminderRunner
let ttsService
let sttService
let activeSttController = null
let micSessionAuthorized = false
let visualState = { ...DEFAULT_VISUAL_STATE }
let activeShortcut = ''
let saveTimer
let settingsOpen = false
let suppressBoundsSync = false

function getPublicState() {
  return {
    expanded: visualState.expanded,
    chatMode: visualState.chatMode,
    muted: visualState.muted,
    soundsEnabled: visualState.soundsEnabled,
    soundVolume: visualState.soundVolume,
    shortcut: visualState.shortcut,
    shortcutActive: Boolean(activeShortcut && activeShortcut === visualState.shortcut),
  }
}

function persistStateNow() {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = undefined
  }
  if (!stateFilePath) return
  try {
    saveVisualState(stateFilePath, visualState)
  } catch (err) {
    console.error('Falha ao salvar estado visual:', err)
  }
}

function schedulePersistState() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = undefined
    persistStateNow()
  }, 250)
}

function broadcastState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pingo:state-changed', getPublicState())
  }
  updateTrayMenu()
}

function assertAuthorizedSender(event) {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== mainWindow.webContents.mainFrame
  ) {
    throw new Error('IPC não autorizado')
  }
}

function applyWindowBounds(bounds) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  suppressBoundsSync = true
  try {
    mainWindow.setBounds(bounds)
  } finally {
    setTimeout(() => {
      suppressBoundsSync = false
    }, 60)
  }
}

function applyWindowConstraints() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (visualState.chatMode) {
    mainWindow.setAlwaysOnTop(false)
    if (process.platform === 'darwin') {
      mainWindow.setVisibleOnAllWorkspaces(false)
    }
    mainWindow.setResizable(true)
    mainWindow.setMinimumSize(CHAT_MODE_MIN_SIZE.width, CHAT_MODE_MIN_SIZE.height)
    mainWindow.setMaximumSize(1600, 1200)
    return
  }
  mainWindow.setAlwaysOnTop(true, 'floating')
  if (process.platform === 'darwin') {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  if (visualState.expanded) {
    mainWindow.setResizable(true)
    mainWindow.setMinimumSize(COMPANION_MIN_SIZE.width, COMPANION_MIN_SIZE.height)
    mainWindow.setMaximumSize(COMPANION_MAX_SIZE.width, COMPANION_MAX_SIZE.height)
  } else {
    mainWindow.setMinimumSize(COMPACT_SIZE.width, COMPACT_SIZE.height)
    mainWindow.setMaximumSize(COMPACT_SIZE.width, COMPACT_SIZE.height)
    mainWindow.setResizable(false)
  }
}

function syncBoundsFromWindow() {
  if (!mainWindow || mainWindow.isDestroyed() || suppressBoundsSync) return
  const bounds = mainWindow.getBounds()
  if (visualState.chatMode) {
    visualState.chatX = bounds.x
    visualState.chatY = bounds.y
    visualState.chatWidth = bounds.width
    visualState.chatHeight = bounds.height
    return
  }
  if (settingsOpen) return
  visualState.x = bounds.x
  visualState.y = bounds.y
  if (visualState.expanded) {
    visualState.width = bounds.width
    visualState.height = bounds.height
  }
}

function setExpandedState(nextExpanded, options = {}) {
  const { focusOnExpand = false } = options
  if (!mainWindow || mainWindow.isDestroyed()) return getPublicState()
  if (visualState.chatMode && !nextExpanded) {
    return setChatModeState(false)
  }
  settingsOpen = false
  const currentBounds = mainWindow.getBounds()
  const display = screen.getDisplayMatching(currentBounds)
  const nextBounds = computeResizedBounds(currentBounds, nextExpanded, display.workArea, visualState)
  visualState.expanded = nextExpanded
  visualState.x = nextBounds.x
  visualState.y = nextBounds.y
  applyWindowConstraints()
  applyWindowBounds(nextBounds)
  if (nextExpanded) {
    if (focusOnExpand) {
      mainWindow.show()
      mainWindow.focus()
    } else if (!mainWindow.isVisible()) {
      mainWindow.showInactive()
    }
  }
  persistStateNow()
  broadcastState()
  return getPublicState()
}

function setChatModeState(nextChatMode) {
  if (!mainWindow || mainWindow.isDestroyed()) return getPublicState()
  if (visualState.chatMode === nextChatMode) return getPublicState()
  settingsOpen = false
  visualState.chatMode = nextChatMode
  if (nextChatMode) {
    visualState.expanded = true
  }
  const displays = screen.getAllDisplays()
  const primaryWorkArea = screen.getPrimaryDisplay().workArea
  applyWindowConstraints()
  const targetBounds = nextChatMode
    ? computeChatModeBounds(visualState, displays, primaryWorkArea)
    : resolveInitialBounds({ ...visualState, chatMode: false }, displays, primaryWorkArea)
  if (nextChatMode) {
    visualState.chatX = targetBounds.x
    visualState.chatY = targetBounds.y
    visualState.chatWidth = targetBounds.width
    visualState.chatHeight = targetBounds.height
  } else {
    visualState.x = targetBounds.x
    visualState.y = targetBounds.y
  }
  applyWindowBounds(targetBounds)
  mainWindow.show()
  mainWindow.focus()
  persistStateNow()
  broadcastState()
  return getPublicState()
}

function setSettingsOpenState(open) {
  if (!mainWindow || mainWindow.isDestroyed()) return getPublicState()
  settingsOpen = Boolean(open)
  if (visualState.chatMode) return getPublicState()
  const currentBounds = mainWindow.getBounds()
  const display = screen.getDisplayMatching(currentBounds)
  if (settingsOpen) {
    if (!visualState.expanded) {
      visualState.expanded = true
      applyWindowConstraints()
    }
    const wideBounds = computeSettingsBounds(currentBounds, display.workArea)
    applyWindowBounds(wideBounds)
  } else {
    applyWindowConstraints()
    const restored = computeResizedBounds(currentBounds, visualState.expanded, display.workArea, visualState)
    applyWindowBounds(restored)
  }
  return getPublicState()
}

function setSoundPrefsState(patch) {
  if (!patch || typeof patch !== 'object') return getPublicState()
  if (typeof patch.soundsEnabled === 'boolean') {
    visualState.soundsEnabled = patch.soundsEnabled
  }
  if (typeof patch.soundVolume === 'number' && Number.isFinite(patch.soundVolume)) {
    visualState.soundVolume = Number(Math.max(0, Math.min(1, patch.soundVolume)).toFixed(2))
  }
  persistStateNow()
  broadcastState()
  return getPublicState()
}

function setMutedState(nextMuted) {
  visualState.muted = nextMuted
  if (nextMuted && ttsService) {
    ttsService.stop()
  }
  persistStateNow()
  broadcastState()
  return getPublicState()
}

function resetWindowPosition() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const primaryWorkArea = screen.getPrimaryDisplay().workArea
  const nextBounds = getDefaultBounds(visualState.expanded, primaryWorkArea)
  visualState.x = nextBounds.x
  visualState.y = nextBounds.y
  mainWindow.setBounds(nextBounds)
  persistStateNow()
}

function ensureWindowVisibleOnDisplays() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const currentBounds = mainWindow.getBounds()
  const displays = screen.getAllDisplays()
  const primaryWorkArea = screen.getPrimaryDisplay().workArea
  const safeBounds = ensureBoundsVisible(currentBounds, displays, primaryWorkArea)
  if (
    safeBounds.x !== currentBounds.x ||
    safeBounds.y !== currentBounds.y ||
    safeBounds.width !== currentBounds.width ||
    safeBounds.height !== currentBounds.height
  ) {
    visualState.x = safeBounds.x
    visualState.y = safeBounds.y
    mainWindow.setBounds(safeBounds)
    schedulePersistState()
  }
}

function registerShortcut(accelerator) {
  if (activeShortcut) {
    globalShortcut.unregister(activeShortcut)
    activeShortcut = ''
  }
  if (!accelerator) {
    return { ok: true, shortcutActive: false }
  }
  try {
    const registered = globalShortcut.register(accelerator, () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow()
        return
      }
      const next = !visualState.expanded
      setExpandedState(next, { focusOnExpand: next })
    })
    if (!registered) {
      return {
        ok: false,
        shortcutActive: false,
        error: 'Atalho indisponível ou já usado por outro aplicativo.',
      }
    }
    activeShortcut = accelerator
    return { ok: true, shortcutActive: true }
  } catch {
    return {
      ok: false,
      shortcutActive: false,
      error: 'Não foi possível registrar este atalho.',
    }
  }
}

function setShortcutState(nextShortcut) {
  const clean = nextShortcut.trim()
  const result = registerShortcut(clean)
  if (result.ok) {
    visualState.shortcut = clean
    persistStateNow()
  }
  broadcastState()
  return {
    ...result,
    ...getPublicState(),
  }
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return
  tray.setToolTip(
    visualState.muted
      ? 'Pingo — Modo silencioso ativo'
      : 'Pingo — Seu pequeno grande assistente',
  )
  const shortcutSubmenu = SHORTCUT_PRESETS.map((preset) => ({
    label: preset.label,
    type: 'radio',
    checked: visualState.shortcut === preset.accelerator,
    click: () => {
      setShortcutState(preset.accelerator)
    },
  }))
  const menu = Menu.buildFromTemplate([
    {
      label: visualState.expanded ? 'Recolher Pingo' : 'Abrir Pingo',
      accelerator: activeShortcut || undefined,
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          createWindow()
          return
        }
        const next = !visualState.expanded
        setExpandedState(next, { focusOnExpand: next })
      },
    },
    {
      label: 'Modo silencioso (Não perturbe)',
      type: 'checkbox',
      checked: visualState.muted,
      click: (menuItem) => {
        setMutedState(menuItem.checked)
      },
    },
    {
      label: 'Atalho global',
      submenu: shortcutSubmenu,
    },
    {
      label: 'Reposicionar na tela',
      click: () => {
        resetWindowPosition()
      },
    },
    { type: 'separator' },
    {
      label: 'Sair do Pingo',
      click: () => {
        app.quit()
      },
    },
  ])
  tray.setContextMenu(menu)
}

function setupTray() {
  const bitmap = createTrayIconBitmap(36)
  const icon = nativeImage.createFromBitmap(bitmap.buffer, {
    width: bitmap.width,
    height: bitmap.height,
    scaleFactor: bitmap.scaleFactor,
  })
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true)
  }
  tray = new Tray(icon)
  updateTrayMenu()
}

function setupApplicationMenu() {
  if (process.platform !== 'darwin') return
  const menu = Menu.buildFromTemplate([
    {
      label: 'Pingo',
      submenu: [
        { role: 'hide', label: 'Ocultar Pingo' },
        { role: 'hideOthers', label: 'Ocultar Outros' },
        { role: 'unhide', label: 'Mostrar Tudo' },
        { type: 'separator' },
        { role: 'quit', label: 'Sair do Pingo' },
      ],
    },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Desfazer' },
        { role: 'redo', label: 'Refazer' },
        { type: 'separator' },
        { role: 'cut', label: 'Recortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Colar' },
        { role: 'selectAll', label: 'Selecionar Tudo' },
      ],
    },
  ])
  Menu.setApplicationMenu(menu)
}

function createWindow() {
  const displays = screen.getAllDisplays()
  const primaryWorkArea = screen.getPrimaryDisplay().workArea
  const initialBounds = resolveInitialBounds(visualState, displays, primaryWorkArea)
  visualState.x = initialBounds.x
  visualState.y = initialBounds.y

  const win = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    title: 'Pingo',
    frame: false,
    transparent: true,
    resizable: visualState.expanded || visualState.chatMode,
    alwaysOnTop: !visualState.chatMode,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })

  mainWindow = win
  applyWindowConstraints()

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => {
    if (permission === 'media' && micSessionAuthorized) {
      callback(true)
      return
    }
    callback(false)
  })

  win.once('ready-to-show', () => {
    if (visualState.expanded || visualState.chatMode) win.show()
    else win.showInactive()
  })

  win.on('moved', () => {
    syncBoundsFromWindow()
    schedulePersistState()
  })

  win.on('resize', () => {
    syncBoundsFromWindow()
    schedulePersistState()
  })

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = undefined
  })

  const dev = !app.isPackaged && process.env.PINGO_DEV === '1'
  if (dev) win.loadURL(DEV_URL)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

function registerIpcHandlers() {
  ipcMain.handle('pingo:get-state', (event) => {
    assertAuthorizedSender(event)
    return getPublicState()
  })

  ipcMain.handle('pingo:set-expanded', (event, isExpanded) => {
    assertAuthorizedSender(event)
    if (typeof isExpanded !== 'boolean') {
      throw new Error('Parâmetro inválido para expansão')
    }
    return setExpandedState(isExpanded)
  })

  ipcMain.handle('pingo:set-chat-mode', (event, enabled) => {
    assertAuthorizedSender(event)
    if (typeof enabled !== 'boolean') {
      throw new Error('Parâmetro inválido para Chat Mode')
    }
    return setChatModeState(enabled)
  })

  ipcMain.handle('pingo:set-settings-open', (event, open) => {
    assertAuthorizedSender(event)
    if (typeof open !== 'boolean') {
      throw new Error('Parâmetro inválido para configurações')
    }
    return setSettingsOpenState(open)
  })

  ipcMain.handle('pingo:set-sound-prefs', (event, patch) => {
    assertAuthorizedSender(event)
    return setSoundPrefsState(patch)
  })

  ipcMain.handle('pingo:set-muted', (event, isMuted) => {
    assertAuthorizedSender(event)
    if (typeof isMuted !== 'boolean') {
      throw new Error('Parâmetro inválido para modo silencioso')
    }
    return setMutedState(isMuted)
  })

  ipcMain.handle('pingo:set-shortcut', (event, shortcut) => {
    assertAuthorizedSender(event)
    if (!isValidShortcut(shortcut)) {
      throw new Error('Atalho inválido')
    }
    return setShortcutState(shortcut)
  })

  ipcMain.handle('pingo:move-by', (event, payload) => {
    assertAuthorizedSender(event)
    const delta = validateMoveDelta(payload)
    if (!delta) {
      throw new Error('Deslocamento inválido')
    }
    const currentBounds = mainWindow.getBounds()
    const displays = screen.getAllDisplays()
    const primaryWorkArea = screen.getPrimaryDisplay().workArea
    const nextBounds = computeMovedBounds(currentBounds, delta.dx, delta.dy, displays, primaryWorkArea)
    visualState.x = nextBounds.x
    visualState.y = nextBounds.y
    mainWindow.setBounds(nextBounds)
    schedulePersistState()
  })

  ipcMain.handle('pingo:reset-position', (event) => {
    assertAuthorizedSender(event)
    resetWindowPosition()
  })

  ipcMain.handle('pingo:chat-get-state', (event) => {
    assertAuthorizedSender(event)
    return chatService.getState()
  })

  ipcMain.handle('pingo:chat-update-config', (event, patch) => {
    assertAuthorizedSender(event)
    return chatService.updateConfig(patch)
  })

  ipcMain.handle('pingo:chat-check-health', (event) => {
    assertAuthorizedSender(event)
    return chatService.checkHealth()
  })

  ipcMain.handle('pingo:chat-send', (event, payload) => {
    assertAuthorizedSender(event)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, code: 'INVALID_INPUT', error: 'Parâmetro inválido para envio.' }
    }
    const result = chatService.sendMessage(payload, (chatEvent) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pingo:chat-event', chatEvent)
      }
    })
    if (!result.ok) {
      return { ok: false, code: result.code, error: result.error }
    }
    return {
      ok: true,
      requestId: result.requestId,
      userMessage: result.userMessage,
      assistantMessageId: result.assistantMessageId,
    }
  })

  ipcMain.handle('pingo:chat-cancel', (event, requestId) => {
    assertAuthorizedSender(event)
    if (requestId !== undefined && typeof requestId !== 'string') {
      throw new Error('Identificador de requisição inválido')
    }
    return chatService.cancel(requestId)
  })

  ipcMain.handle('pingo:chat-clear-history', (event) => {
    assertAuthorizedSender(event)
    return chatService.clearHistory()
  })

  ipcMain.handle('pingo:chat-create-conversation', (event, title) => {
    assertAuthorizedSender(event)
    return chatService.createConversation(typeof title === 'string' ? title : undefined)
  })

  ipcMain.handle('pingo:chat-select-conversation', (event, conversationId) => {
    assertAuthorizedSender(event)
    return chatService.selectConversation(conversationId)
  })

  ipcMain.handle('pingo:chat-rename-conversation', (event, payload) => {
    assertAuthorizedSender(event)
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'Parâmetro inválido.' }
    return chatService.renameConversation(payload.conversationId, payload.title)
  })

  ipcMain.handle('pingo:chat-delete-conversation', (event, conversationId) => {
    assertAuthorizedSender(event)
    return chatService.deleteConversation(conversationId)
  })

  ipcMain.handle('pingo:chat-confirm-tool', (event, payload) => {
    assertAuthorizedSender(event)
    if (!payload || typeof payload !== 'object' || typeof payload.confirmationId !== 'string' || typeof payload.approved !== 'boolean') {
      return { ok: false, error: 'Parâmetro inválido para confirmação.' }
    }
    return chatService.resolveToolConfirmation(payload.confirmationId, payload.approved)
  })

  ipcMain.handle('pingo:mcp-get-state', (event) => {
    assertAuthorizedSender(event)
    return {
      ...mcpManager.getState(),
      reminders: reminderRunner.listReminders({ includeAll: false }),
    }
  })

  ipcMain.handle('pingo:mcp-set-tool-enabled', (event, payload) => {
    assertAuthorizedSender(event)
    if (!payload || typeof payload !== 'object' || typeof payload.toolName !== 'string' || typeof payload.enabled !== 'boolean') {
      return { ok: false, error: 'Parâmetro inválido para permissão de ferramenta.' }
    }
    const res = mcpManager.setToolEnabled(payload.toolName, payload.enabled)
    return {
      ...res,
      state: {
        ...mcpManager.getState(),
        reminders: reminderRunner.listReminders({ includeAll: false }),
      },
    }
  })

  ipcMain.handle('pingo:mcp-set-network-enabled', (event, enabled) => {
    assertAuthorizedSender(event)
    if (typeof enabled !== 'boolean') {
      return { ok: false, error: 'Parâmetro inválido para opt-in de rede.' }
    }
    const res = mcpManager.setNetworkEnabled(enabled)
    return {
      ...res,
      state: {
        ...mcpManager.getState(),
        reminders: reminderRunner.listReminders({ includeAll: false }),
      },
    }
  })

  ipcMain.handle('pingo:mcp-set-default-city', (event, city) => {
    assertAuthorizedSender(event)
    if (typeof city !== 'string') {
      return { ok: false, error: 'Cidade inválida.' }
    }
    const res = mcpManager.setDefaultCity(city)
    return {
      ...res,
      state: {
        ...mcpManager.getState(),
        reminders: reminderRunner.listReminders({ includeAll: false }),
      },
    }
  })

  ipcMain.handle('pingo:mcp-cancel-reminder', (event, id) => {
    assertAuthorizedSender(event)
    if (typeof id !== 'string' || !id.trim()) {
      return { ok: false, error: 'ID de lembrete inválido.' }
    }
    const res = reminderRunner.cancelReminder(id)
    return {
      ...res,
      state: {
        ...mcpManager.getState(),
        reminders: reminderRunner.listReminders({ includeAll: false }),
      },
    }
  })

  function buildFullMcpState() {
    return {
      ...mcpManager.getState(),
      reminders: reminderRunner.listReminders({ includeAll: false }),
    }
  }

  ipcMain.handle('pingo:mcp-server-add', (event, input) => {
    assertAuthorizedSender(event)
    const res = mcpManager.addCustomServer(input)
    return { ...res, state: buildFullMcpState() }
  })

  ipcMain.handle('pingo:mcp-server-remove', async (event, serverId) => {
    assertAuthorizedSender(event)
    if (typeof serverId !== 'string' || !serverId.trim()) {
      return { ok: false, error: 'ID de servidor inválido.', state: buildFullMcpState() }
    }
    const res = await mcpManager.removeCustomServer(serverId)
    return { ...res, state: buildFullMcpState() }
  })

  ipcMain.handle('pingo:mcp-server-set-enabled', async (event, payload) => {
    assertAuthorizedSender(event)
    if (!payload || typeof payload !== 'object' || typeof payload.serverId !== 'string' || typeof payload.enabled !== 'boolean') {
      return { ok: false, error: 'Parâmetro inválido.', state: buildFullMcpState() }
    }
    const res = await mcpManager.setCustomServerEnabled(payload.serverId, payload.enabled)
    return { ...res, state: buildFullMcpState() }
  })

  ipcMain.handle('pingo:mcp-server-discover', async (event, serverId) => {
    assertAuthorizedSender(event)
    if (typeof serverId !== 'string' || !serverId.trim()) {
      return { ok: false, error: 'ID de servidor inválido.', state: buildFullMcpState() }
    }
    const res = await mcpManager.discoverCustomServer(serverId)
    return { ...res, state: buildFullMcpState() }
  })

  ipcMain.handle('pingo:mcp-server-restart', async (event, serverId) => {
    assertAuthorizedSender(event)
    if (typeof serverId !== 'string' || !serverId.trim()) {
      return { ok: false, error: 'ID de servidor inválido.', state: buildFullMcpState() }
    }
    const res = await mcpManager.restartCustomServer(serverId)
    return { ...res, state: buildFullMcpState() }
  })

  ipcMain.handle('pingo:mcp-server-set-tool-allowed', (event, payload) => {
    assertAuthorizedSender(event)
    if (
      !payload ||
      typeof payload !== 'object' ||
      typeof payload.serverId !== 'string' ||
      typeof payload.toolName !== 'string' ||
      typeof payload.allowed !== 'boolean'
    ) {
      return { ok: false, error: 'Parâmetro inválido.', state: buildFullMcpState() }
    }
    const res = mcpManager.setCustomServerToolAllowed(payload.serverId, payload.toolName, payload.allowed)
    return { ...res, state: buildFullMcpState() }
  })

  ipcMain.handle('pingo:mcp-servers-import', (event, rawJson) => {
    assertAuthorizedSender(event)
    const res = mcpManager.importCustomServersJson(rawJson)
    return { ...res, state: buildFullMcpState() }
  })

  ipcMain.handle('pingo:mcp-servers-export', (event) => {
    assertAuthorizedSender(event)
    return { ok: true, json: mcpManager.exportCustomServersJson() }
  })

  function buildNaturalState() {
    return {
      tts: ttsService.getState(),
      stt: sttService.getStatus(),
    }
  }

  ipcMain.handle('pingo:natural-get-state', (event) => {
    assertAuthorizedSender(event)
    return buildNaturalState()
  })

  ipcMain.handle('pingo:tts-update-config', (event, patch) => {
    assertAuthorizedSender(event)
    const res = ttsService.updateConfig(patch)
    return { ...res, state: buildNaturalState() }
  })

  ipcMain.handle('pingo:tts-refresh-voices', (event) => {
    assertAuthorizedSender(event)
    const res = ttsService.refreshVoices()
    return { ...res, state: buildNaturalState() }
  })

  ipcMain.handle('pingo:tts-download-kokoro', async (event) => {
    assertAuthorizedSender(event)
    const res = await ttsService.downloadKokoroModels()
    return { ...res, state: buildNaturalState() }
  })

  ipcMain.handle('pingo:tts-speak', (event, text) => {
    assertAuthorizedSender(event)
    return ttsService.speak(text)
  })

  ipcMain.handle('pingo:tts-stop', (event) => {
    assertAuthorizedSender(event)
    return ttsService.stop()
  })

  ipcMain.handle('pingo:voice-begin-mic-session', async (event) => {
    assertAuthorizedSender(event)
    if (process.platform === 'darwin' && typeof systemPreferences?.askForMediaAccess === 'function') {
      const granted = await systemPreferences.askForMediaAccess('microphone')
      if (!granted) {
        micSessionAuthorized = false
        return {
          ok: false,
          code: 'MIC_DENIED',
          error:
            'Permissão de microfone negada no macOS. Ative em Ajustes do Sistema → Privacidade e Segurança → Microfone. O chat por texto continua funcionando.',
        }
      }
    }
    micSessionAuthorized = true
    return { ok: true }
  })

  ipcMain.handle('pingo:voice-end-mic-session', (event) => {
    assertAuthorizedSender(event)
    micSessionAuthorized = false
    return { ok: true }
  })

  ipcMain.handle('pingo:stt-update-config', (event, patch) => {
    assertAuthorizedSender(event)
    const res = sttService.updateConfig(patch)
    return { ...res, state: buildNaturalState() }
  })

  ipcMain.handle('pingo:stt-pick-model', async (event) => {
    assertAuthorizedSender(event)
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Selecionar modelo Whisper.cpp (.bin)',
      properties: ['openFile'],
      filters: [{ name: 'Modelo GGML', extensions: ['bin'] }],
    })
    if (result.canceled || !result.filePaths.length) {
      return { ok: false, cancelled: true, state: buildNaturalState() }
    }
    const res = sttService.updateConfig({ whisperModelPath: result.filePaths[0] })
    return { ...res, state: buildNaturalState() }
  })

  ipcMain.handle('pingo:stt-download-model', async (event, preset) => {
    assertAuthorizedSender(event)
    if (preset !== 'base' && preset !== 'small') {
      return { ok: false, error: 'Modelo inválido.', state: buildNaturalState() }
    }
    const res = await sttService.downloadModel(preset)
    return { ...res, state: buildNaturalState() }
  })

  ipcMain.handle('pingo:open-macos-privacy', async (event, section) => {
    assertAuthorizedSender(event)
    if (process.platform !== 'darwin') {
      return { ok: false, error: 'Disponível apenas no macOS.' }
    }
    const ALLOWED_PREF_URLS = {
      screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      voices: 'x-apple.systempreferences:com.apple.Accessibility-Settings.extension?SpokenContent',
    }
    const targetUrl = ALLOWED_PREF_URLS[section]
    if (!targetUrl) {
      return { ok: false, error: 'Seção de ajustes inválida.' }
    }
    try {
      await shell.openExternal(targetUrl)
      return { ok: true }
    } catch {
      return { ok: false, error: 'Não foi possível abrir os Ajustes do Sistema.' }
    }
  })

  ipcMain.handle('pingo:stt-transcribe', async (event, audioBase64) => {
    assertAuthorizedSender(event)
    micSessionAuthorized = false
    if (activeSttController) {
      activeSttController.abort()
    }
    const controller = new AbortController()
    activeSttController = controller
    try {
      return await sttService.transcribeWavBase64(audioBase64, controller.signal)
    } finally {
      if (activeSttController === controller) activeSttController = null
    }
  })

  ipcMain.handle('pingo:stt-cancel', (event) => {
    assertAuthorizedSender(event)
    micSessionAuthorized = false
    if (activeSttController) {
      activeSttController.abort()
      activeSttController = null
    }
    return { ok: true }
  })

  ipcMain.handle('pingo:screenshot-capture', async (event) => {
    assertAuthorizedSender(event)
    return captureScreenPreview({ desktopCapturer, systemPreferences })
  })

  ipcMain.handle('pingo:context-get-state', (event) => {
    assertAuthorizedSender(event)
    return contextService.getState()
  })

  ipcMain.handle('pingo:context-set-profile', (event, profile) => {
    assertAuthorizedSender(event)
    const prev = contextService.getState().activeProfile
    const res = contextService.setActiveProfile(profile)
    if (res.ok && prev !== profile) {
      chatService.setProfile(profile)
    }
    return res
  })

  ipcMain.handle('pingo:context-pick-directory', async (event) => {
    assertAuthorizedSender(event)
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Selecionar pasta Markdown autorizada',
      properties: ['openDirectory'],
    })
    if (result.canceled || !result.filePaths.length) {
      return { ok: false, cancelled: true, state: contextService.getState() }
    }
    const active = contextService.getState().activeProfile
    return contextService.setProfileDirectory(active, result.filePaths[0])
  })

  ipcMain.handle('pingo:context-clear-directory', (event) => {
    assertAuthorizedSender(event)
    const active = contextService.getState().activeProfile
    return contextService.setProfileDirectory(active, null)
  })

  ipcMain.handle('pingo:context-set-embedding-model', (event, model) => {
    assertAuthorizedSender(event)
    return contextService.setEmbeddingModel(model)
  })

  ipcMain.handle('pingo:context-set-essential-files', (event, files) => {
    assertAuthorizedSender(event)
    const active = contextService.getState().activeProfile
    return contextService.setEssentialFiles(active, files)
  })

  ipcMain.handle('pingo:context-reindex', (event) => {
    assertAuthorizedSender(event)
    const active = contextService.getState().activeProfile
    return contextService.reindex(active)
  })

  ipcMain.handle('pingo:context-clear-index', (event) => {
    assertAuthorizedSender(event)
    const active = contextService.getState().activeProfile
    return contextService.clearIndex(active)
  })

  ipcMain.handle('pingo:context-add-memory', (event, payload) => {
    assertAuthorizedSender(event)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Parâmetro inválido para memória.' }
    }
    const active = contextService.getState().activeProfile
    return contextService.addMemory(active, payload.text, payload.source)
  })

  ipcMain.handle('pingo:context-update-memory', (event, payload) => {
    assertAuthorizedSender(event)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Parâmetro inválido para memória.' }
    }
    const active = contextService.getState().activeProfile
    return contextService.updateMemory(active, payload.id, payload.text)
  })

  ipcMain.handle('pingo:context-delete-memory', (event, id) => {
    assertAuthorizedSender(event)
    const active = contextService.getState().activeProfile
    return contextService.deleteMemory(active, id)
  })

  ipcMain.handle('pingo:context-clear-memories', (event) => {
    assertAuthorizedSender(event)
    const active = contextService.getState().activeProfile
    return contextService.clearMemories(active)
  })
}

app.whenReady().then(() => {
  const userDataDir = app.getPath('userData')
  const remindersDbPath = path.join(userDataDir, 'reminders.sqlite')
  stateFilePath = path.join(userDataDir, 'window-state.json')
  visualState = loadVisualState(stateFilePath)
  contextService = createContextService({
    baseDir: userDataDir,
    getEndpoint: () => (chatService ? chatService.getState().config.endpoint : 'http://127.0.0.1:11434'),
  })
  mcpManager = createMcpManager({
    baseDir: userDataDir,
    remindersDbPath,
    safeStorage,
    getAuthorizedFsRoot: () => {
      const st = contextService.getState()
      return st.profiles[st.activeProfile]?.rootDir || null
    },
  })
  reminderRunner = createReminderRunner({
    dbPath: remindersDbPath,
    onReminderFired: (reminder) => {
      if (!visualState.muted && Notification.isSupported()) {
        new Notification({
          title: 'Pingo — Lembrete',
          body: `${reminder.title} (${reminder.dueAtFormatted} · ${reminder.timezone})`,
        }).show()
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pingo:reminder-fired', reminder)
      }
    },
  })
  reminderRunner.start()
  const naturalConfigPath = path.join(userDataDir, 'natural-config.json')
  const naturalModelsDir = path.join(userDataDir, 'models')
  ttsService = createTtsService({
    configFilePath: naturalConfigPath,
    modelsDir: naturalModelsDir,
    projectRoot: path.resolve(__dirname, '..'),
    isMuted: () => visualState.muted,
    onSpeakingChange: (speaking) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pingo:tts-speaking-changed', speaking)
      }
    },
    onAudioChunk: (chunk) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pingo:tts-audio-chunk', chunk)
      }
    },
  })
  sttService = createSttService({
    configFilePath: naturalConfigPath,
    modelsDir: naturalModelsDir,
  })
  chatService = createChatService({
    configFilePath: path.join(userDataDir, 'chat-config.json'),
    historyFilePath: path.join(userDataDir, 'chat-history.json'),
    contextService,
    mcpManager,
    onReminderChanged: () => {
      if (reminderRunner) reminderRunner.tick()
    },
  })

  setupApplicationMenu()
  registerIpcHandlers()
  createWindow()
  setupTray()
  registerShortcut(visualState.shortcut)
  updateTrayMenu()

  screen.on('display-removed', ensureWindowVisibleOnDisplays)
  screen.on('display-metrics-changed', ensureWindowVisibleOnDisplays)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
    }
  })
})

app.on('before-quit', () => {
  micSessionAuthorized = false
  if (activeSttController) activeSttController.abort()
  if (ttsService) ttsService.shutdown()
  if (chatService) chatService.cancel()
  if (reminderRunner) reminderRunner.stop()
  if (mcpManager) void mcpManager.closeAll()
  if (contextService) contextService.close()
  persistStateNow()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})

app.on('window-all-closed', () => app.quit())
