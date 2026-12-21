const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pingo', {
  getState: () => ipcRenderer.invoke('pingo:get-state'),
  setExpanded: (expanded) => ipcRenderer.invoke('pingo:set-expanded', expanded),
  setChatMode: (enabled) => ipcRenderer.invoke('pingo:set-chat-mode', enabled),
  setSettingsOpen: (open) => ipcRenderer.invoke('pingo:set-settings-open', open),
  setSoundPrefs: (patch) => ipcRenderer.invoke('pingo:set-sound-prefs', patch),
  setMuted: (muted) => ipcRenderer.invoke('pingo:set-muted', muted),
  setShortcut: (shortcut) => ipcRenderer.invoke('pingo:set-shortcut', shortcut),
  moveBy: (dx, dy) => ipcRenderer.invoke('pingo:move-by', { dx, dy }),
  resetPosition: () => ipcRenderer.invoke('pingo:reset-position'),
  onStateChange: (listener) => {
    if (typeof listener !== 'function') return () => {}
    const wrapped = (_event, state) => listener(state)
    ipcRenderer.on('pingo:state-changed', wrapped)
    return () => ipcRenderer.removeListener('pingo:state-changed', wrapped)
  },
  chat: {
    getState: () => ipcRenderer.invoke('pingo:chat-get-state'),
    updateConfig: (patch) => ipcRenderer.invoke('pingo:chat-update-config', patch),
    checkHealth: () => ipcRenderer.invoke('pingo:chat-check-health'),
    send: (payload) => ipcRenderer.invoke('pingo:chat-send', payload),
    cancel: (requestId) => ipcRenderer.invoke('pingo:chat-cancel', requestId),
    confirmTool: (confirmationId, approved) =>
      ipcRenderer.invoke('pingo:chat-confirm-tool', { confirmationId, approved }),
    clearHistory: () => ipcRenderer.invoke('pingo:chat-clear-history'),
    createConversation: (title) => ipcRenderer.invoke('pingo:chat-create-conversation', title),
    selectConversation: (conversationId) => ipcRenderer.invoke('pingo:chat-select-conversation', conversationId),
    renameConversation: (conversationId, title) =>
      ipcRenderer.invoke('pingo:chat-rename-conversation', { conversationId, title }),
    deleteConversation: (conversationId) => ipcRenderer.invoke('pingo:chat-delete-conversation', conversationId),
    onEvent: (listener) => {
      if (typeof listener !== 'function') return () => {}
      const wrapped = (_event, payload) => listener(payload)
      ipcRenderer.on('pingo:chat-event', wrapped)
      return () => ipcRenderer.removeListener('pingo:chat-event', wrapped)
    },
  },
  context: {
    getState: () => ipcRenderer.invoke('pingo:context-get-state'),
    setProfile: (profile) => ipcRenderer.invoke('pingo:context-set-profile', profile),
    pickDirectory: () => ipcRenderer.invoke('pingo:context-pick-directory'),
    clearDirectory: () => ipcRenderer.invoke('pingo:context-clear-directory'),
    setEmbeddingModel: (model) => ipcRenderer.invoke('pingo:context-set-embedding-model', model),
    setEssentialFiles: (files) => ipcRenderer.invoke('pingo:context-set-essential-files', files),
    reindex: () => ipcRenderer.invoke('pingo:context-reindex'),
    clearIndex: () => ipcRenderer.invoke('pingo:context-clear-index'),
    addMemory: (text, source) => ipcRenderer.invoke('pingo:context-add-memory', { text, source }),
    updateMemory: (id, text) => ipcRenderer.invoke('pingo:context-update-memory', { id, text }),
    deleteMemory: (id) => ipcRenderer.invoke('pingo:context-delete-memory', id),
    clearMemories: () => ipcRenderer.invoke('pingo:context-clear-memories'),
  },
  mcp: {
    getState: () => ipcRenderer.invoke('pingo:mcp-get-state'),
    setToolEnabled: (toolName, enabled) => ipcRenderer.invoke('pingo:mcp-set-tool-enabled', { toolName, enabled }),
    setNetworkEnabled: (enabled) => ipcRenderer.invoke('pingo:mcp-set-network-enabled', enabled),
    setDefaultCity: (city) => ipcRenderer.invoke('pingo:mcp-set-default-city', city),
    cancelReminder: (id) => ipcRenderer.invoke('pingo:mcp-cancel-reminder', id),
    addServer: (input) => ipcRenderer.invoke('pingo:mcp-server-add', input),
    removeServer: (serverId) => ipcRenderer.invoke('pingo:mcp-server-remove', serverId),
    setServerEnabled: (serverId, enabled) => ipcRenderer.invoke('pingo:mcp-server-set-enabled', { serverId, enabled }),
    discoverServer: (serverId) => ipcRenderer.invoke('pingo:mcp-server-discover', serverId),
    restartServer: (serverId) => ipcRenderer.invoke('pingo:mcp-server-restart', serverId),
    setServerToolAllowed: (serverId, toolName, allowed) =>
      ipcRenderer.invoke('pingo:mcp-server-set-tool-allowed', { serverId, toolName, allowed }),
    importServersJson: (rawJson) => ipcRenderer.invoke('pingo:mcp-servers-import', rawJson),
    exportServersJson: () => ipcRenderer.invoke('pingo:mcp-servers-export'),
    onReminderFired: (listener) => {
      if (typeof listener !== 'function') return () => {}
      const wrapped = (_event, reminder) => listener(reminder)
      ipcRenderer.on('pingo:reminder-fired', wrapped)
      return () => ipcRenderer.removeListener('pingo:reminder-fired', wrapped)
    },
  },
  natural: {
    getState: () => ipcRenderer.invoke('pingo:natural-get-state'),
    updateTtsConfig: (patch) => ipcRenderer.invoke('pingo:tts-update-config', patch),
    refreshVoices: () => ipcRenderer.invoke('pingo:tts-refresh-voices'),
    downloadKokoroModels: () => ipcRenderer.invoke('pingo:tts-download-kokoro'),
    speak: (text) => ipcRenderer.invoke('pingo:tts-speak', text),
    stopSpeaking: () => ipcRenderer.invoke('pingo:tts-stop'),
    onSpeakingChange: (listener) => {
      if (typeof listener !== 'function') return () => {}
      const wrapped = (_event, speaking) => listener(speaking)
      ipcRenderer.on('pingo:tts-speaking-changed', wrapped)
      return () => ipcRenderer.removeListener('pingo:tts-speaking-changed', wrapped)
    },
    onAudioChunk: (listener) => {
      if (typeof listener !== 'function') return () => {}
      const wrapped = (_event, chunk) => listener(chunk)
      ipcRenderer.on('pingo:tts-audio-chunk', wrapped)
      return () => ipcRenderer.removeListener('pingo:tts-audio-chunk', wrapped)
    },
    beginMicSession: () => ipcRenderer.invoke('pingo:voice-begin-mic-session'),
    endMicSession: () => ipcRenderer.invoke('pingo:voice-end-mic-session'),
    updateSttConfig: (patch) => ipcRenderer.invoke('pingo:stt-update-config', patch),
    pickSttModel: () => ipcRenderer.invoke('pingo:stt-pick-model'),
    downloadSttModel: (preset) => ipcRenderer.invoke('pingo:stt-download-model', preset),
    openMacOsPrivacy: (section) => ipcRenderer.invoke('pingo:open-macos-privacy', section),
    transcribeWav: (audioBase64) => ipcRenderer.invoke('pingo:stt-transcribe', audioBase64),
    cancelStt: () => ipcRenderer.invoke('pingo:stt-cancel'),
    captureScreenshot: () => ipcRenderer.invoke('pingo:screenshot-capture'),
  },
})
