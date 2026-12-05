'use strict'

/**
 * MelodyFlow Studio — aplicación de escritorio.
 *
 * Arranca el servidor local (interfaz + API), abre la ventana y deja que el
 * servidor decida el modo:
 *   - local:   motor de síntesis propio, sin instalar nada.
 *   - acestep: si detecta ACE-Step corriendo en 127.0.0.1:7861.
 */

const { app, BrowserWindow, dialog, shell } = require('electron')
const path = require('path')
const { startServer } = require('./server')

let mainWindow = null
let localServer = null
let shuttingDown = false

// Una sola instancia: si se abre otra, se enfoca la ventana existente en vez
// de arrancar un segundo servidor y competir por el historial.
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

function createWindow(url) {
  const win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 980,
    minHeight: 640,
    title: 'MelodyFlow Studio',
    backgroundColor: '#0b0714',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.loadURL(url)

  // Los enlaces externos se abren en el navegador, no dentro de la app.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) shell.openExternal(target)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, target) => {
    let allowed = false
    try {
      allowed = Boolean(localServer) && new URL(target).origin === localServer.url
    } catch {
      allowed = false
    }
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//i.test(target)) shell.openExternal(target)
    }
  })

  win.on('closed', () => {
    mainWindow = null
  })

  mainWindow = win
  return win
}

async function boot() {
  const rootDir = path.join(__dirname, '..')
  const userData = app.getPath('userData')

  const requestedMode = process.env.MELODYFLOW_MODE
  const mode = requestedMode === 'local' || requestedMode === 'acestep' ? requestedMode : 'auto'
  const requestedPort = Number(process.env.MELODYFLOW_PORT)

  localServer = await startServer({
    rootDir,
    outputDir: path.join(userData, 'output'),
    refsDir: path.join(userData, 'refs'),
    historyFile: path.join(userData, 'history.json'),
    aceStepUrl: process.env.MELODYFLOW_ACE_STEP_URL || 'http://127.0.0.1:7861',
    port: Number.isFinite(requestedPort) && requestedPort > 0 ? requestedPort : 7862,
    mode,
  })

  createWindow(`${localServer.url}/index.html?app=1`)
}

if (gotSingleInstanceLock) {
  app.whenReady().then(boot).catch((err) => {
    dialog.showErrorBox(
      'MelodyFlow Studio',
      'No se pudo arrancar el servidor local:\n\n' + (err && err.message ? err.message : String(err))
    )
    app.quit()
  })
}

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && localServer) {
    createWindow(`${localServer.url}/index.html?app=1`)
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  if (shuttingDown) return
  shuttingDown = true
  if (localServer) localServer.close().catch(() => {})
})
