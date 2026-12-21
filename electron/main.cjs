const { app, BrowserWindow, ipcMain, screen } = require('electron')
const path = require('node:path')

const DEV_URL = 'http://127.0.0.1:5173'
const compact = { width: 112, height: 116 }
const expanded = { width: 388, height: 530 }
let mainWindow

function resizeWindow(win, isExpanded) {
  const old = win.getBounds()
  const area = screen.getDisplayMatching(old).workArea
  const size = isExpanded ? expanded : compact
  const width = Math.min(area.width, size.width)
  const height = Math.min(area.height, size.height)
  const x = Math.max(area.x, Math.min(old.x + old.width - width, area.x + area.width - width))
  const y = Math.max(area.y, Math.min(old.y + old.height - height, area.y + area.height - height))
  win.setBounds({ x, y, width, height })
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea
  const win = new BrowserWindow({
    ...expanded,
    x: Math.max(area.x, area.x + area.width - expanded.width - 20),
    y: Math.max(area.y, area.y + area.height - expanded.height - 20),
    title: 'Pingo',
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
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
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => { if (mainWindow === win) mainWindow = undefined })

  const dev = !app.isPackaged && process.env.PINGO_DEV === '1'
  if (dev) win.loadURL(DEV_URL)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

app.whenReady().then(() => {
  ipcMain.handle('pingo:set-expanded', (event, isExpanded) => {
    if (!mainWindow || mainWindow.isDestroyed() ||
        event.sender !== mainWindow.webContents ||
        event.senderFrame !== mainWindow.webContents.mainFrame ||
        typeof isExpanded !== 'boolean') {
      throw new Error('IPC não autorizado')
    }
    resizeWindow(mainWindow, isExpanded)
  })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
app.on('window-all-closed', () => app.quit())
