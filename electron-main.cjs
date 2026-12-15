const { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, safeStorage, shell } = require('electron')
const log = require('electron-log/main')
const { autoUpdater } = require('electron-updater')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { spawn, spawnSync } = require('node:child_process')
const backend = require('./electron-backend.cjs')
const { nextUpdateCheck } = require('./update-schedule.cjs')
const { GITHUB_RELEASES_API_URL, latestCompatibleRelease, releaseFeedUrl, releaseVersion, classifyReleaseUpdate, releaseInstaller } = require('./github-release.cjs')

let mainWindow = null
let billingWindow = null
let openBillingOnReady = false
let lockTimer = null
let backendInitError = ''
let tray = null
let appReady = false
const iconPath = path.join(__dirname, 'public', 'overhead.ico')
const INACTIVITY_LOCK_MS = 30 * 60 * 1000
const MAX_RECOVERY_RETRIES = 3
const APP_ENTRY_PATH = path.join(__dirname, 'dist', 'index.html')
const APP_ENTRY_URL = pathToFileURL(APP_ENTRY_PATH).href
const DEVELOPER_EMAIL = 'solidartentertainment@gmail.com'
const DEPLOYMENT_MODE = process.env.OVERHEAD_DEPLOYMENT_MODE === 'cylinder' ? 'cylinder' : 'desktop'
const DEPLOYMENT_VARIANT = DEPLOYMENT_MODE === 'cylinder' && process.env.OVERHEAD_CYLINDER_VARIANT === 'client' ? 'client' : 'server'
const RELEASE_TARGET = DEPLOYMENT_MODE === 'cylinder' && DEPLOYMENT_VARIANT === 'client' ? 'cylinder-client' : DEPLOYMENT_MODE
const UPDATE_FEED_PATH = RELEASE_TARGET === 'cylinder-client' ? '/updates/cylinder-client' : DEPLOYMENT_MODE === 'cylinder' ? '/updates/cylinder' : '/updates'
const UPDATE_FEED_URL = process.env.OVERHEAD_UPDATE_URL || `https://overhead-office.web.app${UPDATE_FEED_PATH}`
const STARTUP_UPDATE_TIMEOUT_MS = 2500
const GITHUB_UPDATE_TIMEOUT_MS = 10000
const AUTO_UPDATE_CHECK_INTERVAL_MS = 60 * 1000
const GITHUB_RELEASE_CACHE_MS = 60 * 1000
const MANAGER_MANAGED_UPDATES = RELEASE_TARGET === 'desktop'
let updateCheckInFlight = false
let pendingUpdateAssessment = null
let cachedGitHubRelease = null
let cachedGitHubReleaseAt = 0
let githubReleaseRequest = null
const STARTUP_RECOVERY_HTML = 'data:text/html;charset=utf-8,' + encodeURIComponent([
  '<!doctype html><html><head><meta charset="utf-8"><title>OverHead Recovery</title>',
  '<style>body{font:16px system-ui,-apple-system,"Segoe UI",sans-serif;background:#edf1f4;color:#18212b;margin:0;display:grid;min-height:100vh;place-items:center}.card{max-width:520px;padding:32px;background:white;border-radius:18px;box-shadow:0 18px 50px #1a27301c}h1{margin-top:0}p{line-height:1.55}button{background:#152b3d;color:#fff;border:0;border-radius:9px;padding:11px 16px;font-weight:700;cursor:pointer}</style></head>',
  '<body><main class="card"><h1>OverHead is recovering</h1><p>The main screen could not finish loading. Your local information was left untouched.</p>',
  `<p>Close this screen and reopen OverHead to try again. If it keeps happening, contact ${DEVELOPER_EMAIL}.</p>`,
  '<button onclick="window.close()">Close recovery screen</button></main></body></html>',
].join(''))
// This desktop console does not need GPU acceleration. Keeping rendering on the
// CPU avoids a common launch failure on machines with older or unstable drivers.
app.disableHardwareAcceleration()
if (process.env.OVERHEAD_SMOKE_DATA) app.setPath('appData', path.resolve(process.env.OVERHEAD_SMOKE_DATA))
const defaultUserDataPath = path.join(app.getPath('appData'), RELEASE_TARGET === 'cylinder-client' ? 'OverHead Cylinder Client' : DEPLOYMENT_MODE === 'cylinder' ? 'OverHead Cylinder' : 'OverHead')
let configuredDesktopDataRoot = ''
if (RELEASE_TARGET === 'desktop') {
  try {
    const managerConfigPath = path.join(app.getPath('appData'), 'OverHead Install Manager', 'manager.json')
    const managerConfig = JSON.parse(fs.readFileSync(managerConfigPath, 'utf8'))
    const candidate = String(managerConfig.desktopDataRoot || '').trim()
    if (path.isAbsolute(candidate)) configuredDesktopDataRoot = path.normalize(candidate)
  } catch {}
}
app.setPath('userData', configuredDesktopDataRoot || defaultUserDataPath)
const recoveryStatePath = path.join(app.getPath('userData'), 'runtime-recovery.json')
const updatePreferencesPath = path.join(app.getPath('userData'), 'update-preferences.json')
log.initialize()
log.transports.file.level = 'info'
autoUpdater.autoDownload = !MANAGER_MANAGED_UPDATES
autoUpdater.autoInstallOnAppQuit = !MANAGER_MANAGED_UPDATES
autoUpdater.autoRunAppAfterInstall = !MANAGER_MANAGED_UPDATES
let updatePreferences = readUpdatePreferences()
let updateState = {
  status: 'not-checked',
  feedUrl: UPDATE_FEED_URL,
  version: '',
  message: '',
  checkedAt: '',
}
const singleInstanceLock = app.requestSingleInstanceLock()
const watchedFiles = [
  'electron-main.cjs',
  'electron-preload.cjs',
  path.join('dist', 'index.html'),
]

function editorCandidates() {
  const localAppData = process.env.LOCALAPPDATA || ''
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const entries = [
    { id: 'vscode', label: 'Visual Studio Code', command: path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe') },
    { id: 'vscode', label: 'Visual Studio Code', command: path.join(programFiles, 'Microsoft VS Code', 'Code.exe') },
    { id: 'vscode', label: 'Visual Studio Code', command: path.join(programFilesX86, 'Microsoft VS Code', 'Code.exe') },
    { id: 'oss', label: 'Code - OSS', command: path.join(localAppData, 'Programs', 'Code - OSS', 'Code - OSS.exe') },
    { id: 'oss', label: 'Code - OSS', command: path.join(programFiles, 'Code - OSS', 'Code - OSS.exe') },
    { id: 'oss', label: 'VSCodium (Code - OSS)', command: path.join(localAppData, 'Programs', 'VSCodium', 'VSCodium.exe') },
    { id: 'oss', label: 'VSCodium (Code - OSS)', command: path.join(programFiles, 'VSCodium', 'VSCodium.exe') },
  ]
  const found = new Map()
  for (const entry of entries) if (entry.command && fs.existsSync(entry.command) && !found.has(entry.id)) found.set(entry.id, entry)
  for (const entry of [
    { id: 'vscode', label: 'Visual Studio Code', command: 'code' },
    { id: 'oss', label: 'Code - OSS', command: 'code-oss' },
    { id: 'oss', label: 'VSCodium (Code - OSS)', command: 'codium' },
  ]) {
    const lookup = spawnSync('where.exe', [entry.command], { windowsHide: true, encoding: 'utf8' })
    const command = String(lookup.stdout || '').split(/\r?\n/).find((candidate) => candidate.trim())?.trim()
    if (lookup.status === 0 && command && !found.has(entry.id)) found.set(entry.id, { ...entry, command })
  }
  return [...found.values()]
}

function chooseEditor(preferredEditor) {
  const editors = editorCandidates()
  return editors.find((editor) => editor.id === preferredEditor) || editors.find((editor) => editor.id === 'vscode') || editors[0] || null
}

process.on('uncaughtException', (error) => {
  log.error('OverHead main-process exception', error)
  if (app.isReady()) showStartupRecovery('OverHead ran into a startup problem. The recovery screen is open so you can retry safely.')
})

process.on('unhandledRejection', (reason) => {
  log.error('OverHead unhandled main-process rejection', reason)
})

function readRecoveryState() {
  try {
    return JSON.parse(fs.readFileSync(recoveryStatePath, 'utf8'))
  } catch {
    return { launchAttempts: 0, rendererRecoveries: 0, lastIssue: '', updatedAt: '' }
  }
}

function readUpdatePreferences() {
  try {
    const saved = JSON.parse(fs.readFileSync(updatePreferencesPath, 'utf8'))
    return { autoCheck: saved.autoCheck !== false, lastAttemptAt: saved.lastAttemptAt || '' }
  } catch {
    return { autoCheck: true, lastAttemptAt: '' }
  }
}

function writeJsonAtomically(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    fs.renameSync(temporaryPath, filePath)
  } catch (error) {
    try { fs.rmSync(temporaryPath, { force: true }) } catch {}
    throw error
  }
}

function saveUpdatePreferences() {
  writeJsonAtomically(updatePreferencesPath, updatePreferences)
}

function writeRecoveryState(nextState) {
  writeJsonAtomically(recoveryStatePath, { ...nextState, updatedAt: new Date().toISOString() })
}

function markLaunchAttempt() {
  const current = readRecoveryState()
  const next = { ...current, launchAttempts: Number(current.launchAttempts || 0) + 1 }
  writeRecoveryState(next)
  return next
}

function markLaunchHealthy() {
  writeRecoveryState({ launchAttempts: 0, rendererRecoveries: 0, lastIssue: 'healthy' })
}

function showRecoveryFailure(reason) {
  const message = `OverHead tried to recover 3 times and still could not stay responsive.\n\nPlease email ${DEVELOPER_EMAIL} with a screenshot and the issue: ${reason}`
  log.error(message)
  writeRecoveryState({ launchAttempts: 0, rendererRecoveries: 0, lastIssue: reason })
}

function showStartupRecovery(reason) {
  log.error('OverHead startup recovery', reason)
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = new BrowserWindow({
      width: 660,
      height: 460,
      minWidth: 520,
      minHeight: 380,
      title: 'OverHead Recovery',
      icon: iconPath,
      backgroundColor: '#edf1f4',
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    })
    mainWindow.on('closed', () => { mainWindow = null })
  }
  mainWindow.loadURL(STARTUP_RECOVERY_HTML).catch((error) => log.error('OverHead recovery screen could not load', error))
  mainWindow.show()
  mainWindow.focus()
}

function recoverRenderer(reason) {
  const current = readRecoveryState()
  const recoveryCount = Number(current.rendererRecoveries || 0) + 1
  writeRecoveryState({ ...current, rendererRecoveries: recoveryCount, lastIssue: reason })
  if (recoveryCount > MAX_RECOVERY_RETRIES) {
    showRecoveryFailure(reason)
    return
  }
  log.warn(`OverHead renderer recovery ${recoveryCount}/${MAX_RECOVERY_RETRIES}: ${reason}`)
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.destroy()
  }
  createWindow()
}

function hashFile(filePath) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
  } catch {
    return ''
  }
}

function integrityReport() {
  const root = __dirname
  const files = watchedFiles.map((relativePath) => {
    const absolutePath = path.join(root, relativePath)
    return {
      relativePath,
      exists: fs.existsSync(absolutePath),
      hash: hashFile(absolutePath),
    }
  })
  const missing = files.filter((file) => !file.exists).length
  const emptyHashes = files.filter((file) => file.exists && !file.hash).length
  const report = {
    generatedAt: new Date().toISOString(),
    appPath: root,
    status: missing || emptyHashes ? 'attention' : 'clean',
    files,
    notes: [
      'Runtime hashes detect unexpected local file replacement for watched files.',
      'Installer signature and OS protections remain separate verification layers.',
      'External camera photos cannot be blocked by software and require screen/privacy policy controls.',
    ],
  }
  if (singleInstanceLock) backend.persistIntegritySnapshot(report, app.getVersion())
  return report
}

function isTrustedSender(event) {
  try {
    const frame = event.senderFrame
    if (frame?.parent !== null) return false
    const senderUrl = new URL(frame.url)
    const expectedUrl = new URL(APP_ENTRY_URL)
    const isAppDocument = senderUrl.protocol === 'file:'
      && senderUrl.host === expectedUrl.host
      && senderUrl.pathname.toLowerCase() === expectedUrl.pathname.toLowerCase()
      && !senderUrl.hash
    const mainWindowSender = event.sender === mainWindow?.webContents && isAppDocument && !senderUrl.search
    const query = [...senderUrl.searchParams.entries()]
    const billingWindowSender = event.sender === billingWindow?.webContents
      && isAppDocument
      && query.length === 1
      && query[0][0] === 'module'
      && query[0][1] === 'billing'
    return mainWindowSender || billingWindowSender
  } catch {
    return false
  }
}

function trustedHandler(handler) {
  return async (event, ...args) => {
    if (!isTrustedSender(event)) {
      const senderUrl = event.senderFrame?.url || 'unknown sender'
      log.warn(`Blocked IPC request from ${senderUrl}`)
      throw new Error('This request did not come from the OverHead desktop window. Please restart OverHead and try again.')
    }
    try {
      return await handler(event, ...args)
    } catch (error) {
      // Electron otherwise exposes only its generic "Error invoking remote method"
      // text to the user, which is not enough to identify a failed desktop action.
      log.error('OverHead IPC request failed', {
        channel: event.type || 'invoke',
        senderUrl: event.senderFrame?.url || 'unknown sender',
        message: error?.message || String(error),
      })
      throw error
    }
  }
}

function openAllowedExternal(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    return ['overhead.local', 'support.overhead.local'].includes(parsed.hostname)
  } catch {
    return false
  }
}

function createBillingWindow() {
  if (DEPLOYMENT_MODE !== 'desktop') throw new Error('OverHead Billing is available in the standard OverHead Desktop app.')
  if (billingWindow && !billingWindow.isDestroyed()) {
    if (billingWindow.isMinimized()) billingWindow.restore()
    billingWindow.show()
    billingWindow.focus()
    return billingWindow
  }

  if (!fs.existsSync(APP_ENTRY_PATH)) throw new Error('OverHead Billing files are missing. Rebuild or reinstall OverHead and try again.')
  billingWindow = new BrowserWindow({
    width: 1180,
    height: 880,
    minWidth: 720,
    minHeight: 680,
    title: 'OverHead Billing',
    icon: iconPath,
    backgroundColor: '#edf1f4',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: path.join(__dirname, 'billing-preload.cjs'),
      additionalArguments: [`--overhead-deployment=${DEPLOYMENT_MODE}`, `--overhead-variant=${DEPLOYMENT_VARIANT}`],
    },
  })
  try { billingWindow.setContentProtection(true) } catch (error) { log.warn('OverHead Billing could not enable window content protection', error) }
  billingWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (openAllowedExternal(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  billingWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  billingWindow.webContents.on('will-attach-webview', (event) => event.preventDefault())
  billingWindow.webContents.on('will-navigate', (event, url) => {
    const expectedBillingUrl = `${APP_ENTRY_URL}?module=billing`
    if (url === expectedBillingUrl) return
    event.preventDefault()
    if (openAllowedExternal(url)) shell.openExternal(url)
  })
  billingWindow.on('closed', () => {
    billingWindow = null
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show()
      mainWindow.focus()
    }
  })
  billingWindow.loadFile(APP_ENTRY_PATH, { query: { module: 'billing' } }).catch((error) => {
    log.error('OverHead Billing could not start', error)
    if (billingWindow && !billingWindow.isDestroyed()) billingWindow.close()
  })
  return billingWindow
}

function createWindow({ initiallyHidden = false } = {}) {
  if (focusMainWindow()) return
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 700,
      title: RELEASE_TARGET === 'cylinder-client' ? 'OverHead Cylinder Client' : DEPLOYMENT_MODE === 'cylinder' ? 'OverHead Cylinder' : 'OverHead',
    icon: iconPath,
    backgroundColor: '#edf1f4',
    show: !initiallyHidden,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: path.join(__dirname, 'electron-preload.cjs'),
      additionalArguments: [`--overhead-deployment=${DEPLOYMENT_MODE}`, `--overhead-variant=${DEPLOYMENT_VARIANT}`],
    },
  })

  try {
    mainWindow.setContentProtection(true)
  } catch (error) {
    log.warn('OverHead could not enable window content protection', error)
  }

  mainWindow.webContents.once('did-finish-load', () => {
    markLaunchHealthy()
  })

  mainWindow.on('unresponsive', () => {
    recoverRenderer('Renderer became unresponsive.')
  })

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    recoverRenderer(`Renderer process ended: ${details.reason || 'unknown'}.`)
  })

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return
    showStartupRecovery(`The main screen could not load (${errorCode}: ${errorDescription}) at ${validatedURL || 'local app file'}.`)
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (openAllowedExternal(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault())

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url === APP_ENTRY_URL) return
    event.preventDefault()
    if (openAllowedExternal(url)) shell.openExternal(url)
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    if (lockTimer) clearTimeout(lockTimer)
  })

  mainWindow.on('blur', () => {
    if (lockTimer) clearTimeout(lockTimer)
    lockTimer = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('security-lock')
        if (Notification.isSupported()) {
          new Notification({ title: 'OverHead locked', body: 'The desktop session was protected after inactivity.', icon: iconPath }).show()
        }
      }
    }, INACTIVITY_LOCK_MS)
  })

  mainWindow.on('focus', () => {
    if (lockTimer) clearTimeout(lockTimer)
  })

  if (!fs.existsSync(APP_ENTRY_PATH)) {
    showStartupRecovery('The OverHead screen files are missing. Reinstall OverHead to restore them.')
    return
  }
  mainWindow.loadFile(APP_ENTRY_PATH).catch((error) => showStartupRecovery(`The main screen could not start: ${error.message || String(error)}`))
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return false
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  return true
}

function powerCycle() {
  log.info('OverHead power cycle requested from the desktop window')
  app.relaunch()
  app.exit(0)
  return { restarting: true }
}

function createTray() {
  if (tray) return
  tray = new Tray(iconPath)
  tray.setToolTip(RELEASE_TARGET === 'cylinder-client' ? 'OverHead Cylinder Client' : DEPLOYMENT_MODE === 'cylinder' ? 'OverHead Cylinder' : 'OverHead Desktop')
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: 'Open OverHead',
      click: () => {
        if (!mainWindow) createWindow()
        mainWindow.show()
        mainWindow.focus()
      },
    },
    {
      label: 'Check for Updates',
      click: () => checkForUpdatesBeforeLaunch({ force: true }),
    },
    {
      label: MANAGER_MANAGED_UPDATES ? 'Update with Install Manager' : 'Install Downloaded Update',
      click: () => installDownloadedUpdate(),
    },
    {
      label: 'Lock Session',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('security-lock')
      },
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]))
}

function updaterStatus() {
  return {
    enabled: true,
    managerManaged: MANAGER_MANAGED_UPDATES,
    currentVersion: app.getVersion(),
    autoDownload: autoUpdater.autoDownload,
    channel: autoUpdater.channel || 'latest',
    configured: app.isPackaged,
    autoCheck: updatePreferences.autoCheck,
    lastAttemptAt: updatePreferences.lastAttemptAt,
    nextCheckAt: new Date(nextUpdateCheck(updatePreferences.lastAttemptAt)).toISOString(),
    ...updateState,
    note: app.isPackaged
      ? (MANAGER_MANAGED_UPDATES
          ? (updatePreferences.autoCheck ? 'Checks before opening the workspace when due. Updates notify you and start Install Manager after you consent.' : 'Auto-Check is off. Use Check when you want to look for an update; Install Manager handles updates after consent.')
          : (updatePreferences.autoCheck ? 'Checks before opening the workspace when due, at most once every 72 hours. Failed attempts also count. Downloaded updates install when you close the app.' : 'Auto-Check is off. Manual checks also respect the 72-hour interval.'))
      : 'Source mode skips live update checks. Packaged releases check before the main window opens.',
  }
}

async function setAutoCheck(payload = {}) {
  updatePreferences.autoCheck = payload.enabled !== false
  saveUpdatePreferences()
  setUpdateState(updatePreferences.autoCheck ? 'auto-check-enabled' : 'auto-check-disabled', {
    message: updatePreferences.autoCheck ? 'Auto-Check is enabled.' : 'Auto-Check is disabled. Use Check whenever you want to look for an update.',
  })
  if (updatePreferences.autoCheck) await checkForUpdatesBeforeLaunch()
  return updaterStatus()
}

function setUpdateState(status, details = {}) {
  updateState = { ...updateState, status, checkedAt: updatePreferences.lastAttemptAt || '', ...details }
  log.info('OverHead update status', updateState)
}

function installDownloadedUpdate() {
  if (MANAGER_MANAGED_UPDATES) return askAndLaunchInstallManager()
  if (updateState.status !== 'downloaded') {
    return { installing: false, message: 'No downloaded update is ready to install.' }
  }
  setUpdateState('installing')
  autoUpdater.quitAndInstall(false, true)
  return { installing: true }
}

function getInstallManagerPath() {
  const managerName = 'OverHead Install Manager.exe'
  const embeddedRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'install-manager')
    : path.join(__dirname, 'build', `install-manager-companion-${app.getVersion()}`)
  const embeddedPath = path.join(embeddedRoot, managerName)
  const policyPath = path.join(embeddedRoot, 'publisher-policy.json')
  if (!fs.existsSync(embeddedPath) || !fs.existsSync(policyPath)) return ''
  const publisherPolicy = JSON.parse(fs.readFileSync(policyPath, 'utf8'))
  const expectedSigner = String(publisherPolicy.expectedSigner || '').trim()
  const allowUnsigned = publisherPolicy.allowUnsigned === true
  const embeddedManager = fs.readFileSync(embeddedPath)
  const embeddedHash = crypto.createHash('sha256').update(embeddedManager).digest('hex')
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  const targetDirectory = path.join(localAppData, 'OverHead Install Manager', 'Runners', `${app.getVersion()}-${embeddedHash}`)
  fs.mkdirSync(targetDirectory, { recursive: true })
  const targetPath = path.join(targetDirectory, managerName)
  if (!fs.existsSync(targetPath)) {
    const temporaryPath = `${targetPath}.${crypto.randomBytes(8).toString('hex')}.tmp`
    try {
      fs.writeFileSync(temporaryPath, embeddedManager, { flag: 'wx' })
      fs.renameSync(temporaryPath, targetPath)
    } catch (error) {
      fs.rmSync(temporaryPath, { force: true })
      throw error
    }
  }
  const cachedHash = crypto.createHash('sha256').update(fs.readFileSync(targetPath)).digest('hex')
  if (cachedHash !== embeddedHash) throw new Error('The cached Install Manager does not match the copy bundled with this OverHead release.')
  const encodedPath = Buffer.from(targetPath, 'utf8').toString('base64')
  const encodedSigner = Buffer.from(expectedSigner, 'utf8').toString('base64')
  const script = `$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPath}')); $e=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedSigner}')); $s=Get-AuthenticodeSignature -LiteralPath $p; [pscustomobject]@{status=[string]$s.Status;subject=[string]$s.SignerCertificate.Subject;expected=$e}|ConvertTo-Json -Compress`
  const encodedScript = Buffer.from(script, 'utf16le').toString('base64')
  const signature = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript], { encoding: 'utf8', windowsHide: true, timeout: 30000 })
  if (signature.error || signature.status !== 0) throw new Error('The Install Manager publisher could not be verified.')
  const result = JSON.parse(String(signature.stdout || '{}').trim())
  const approved = expectedSigner
    ? result.status === 'Valid' && result.subject === expectedSigner
    : allowUnsigned && ['Valid', 'NotSigned'].includes(result.status)
  if (!approved) throw new Error('The Install Manager signature does not match this package trust policy.')
  return targetPath
}

async function startInstallManager(managerPath = '') {
  managerPath ||= getInstallManagerPath()
  if (!managerPath) {
    const message = 'This OverHead installation does not include an Install Manager permitted by this release policy. Install a manager-enabled release before updating.'
    setUpdateState('manager-unavailable', { message })
    return { installing: false, message }
  }
  if (!safeStorage.isEncryptionAvailable()) {
    const message = 'Windows account protection is unavailable, so the update approval could not be handed securely to Install Manager.'
    setUpdateState('manager-unavailable', { message })
    return { installing: false, message }
  }
  const consentTicket = crypto.randomBytes(32).toString('hex')
  const consentDirectory = path.join(process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'), 'OverHead Install Manager', 'Update Consent')
  fs.mkdirSync(consentDirectory, { recursive: true })
  const consentFile = path.join(consentDirectory, `${consentTicket}.consent`)
  const consentRecord = safeStorage.encryptString(JSON.stringify({
    productId: RELEASE_TARGET,
    parentPid: process.pid,
    consentedAt: Date.now(),
    affirmative: true,
  })).toString('base64')
  fs.writeFileSync(consentFile, consentRecord, { encoding: 'utf8', flag: 'wx' })
  return new Promise((resolve, reject) => {
    const child = spawn(managerPath, ['--install-update', `--parent-pid=${process.pid}`, `--consent-ticket=${consentTicket}`], {
      detached: true, stdio: 'ignore', windowsHide: true,
    })
    child.once('error', (error) => {
      fs.rmSync(consentFile, { force: true })
      reject(error)
    })
    child.once('spawn', () => {
      child.unref()
      setUpdateState('manager-starting', { message: 'Install Manager started. It will back up data, replace OverHead, and verify the installation.' })
      resolve({ installing: true, managerStarted: true })
      app.quit()
    })
  })
}

async function askAndLaunchInstallManager() {
  if (!MANAGER_MANAGED_UPDATES || updateState.status !== 'available') {
    return { installing: false, message: 'No manager-managed update is waiting for consent.' }
  }
  let managerPath = ''
  try { managerPath = getInstallManagerPath() } catch (error) {
    const message = error?.message || 'The Install Manager could not be verified against this release policy.'
    setUpdateState('manager-unavailable', { message })
    return { installing: false, message }
  }
  if (!managerPath) {
    const message = 'This OverHead installation does not include an Install Manager permitted by this release policy. Install a manager-enabled release before updating.'
    setUpdateState('manager-unavailable', { message })
    return { installing: false, message }
  }
  const releaseDate = formatGitHubPublishedDate(updateState.releasePublishedAt)
  const consentOptions = {
    type: 'info', buttons: ['Update with Install Manager', 'Later'], defaultId: 0, cancelId: 1,
    title: 'OverHead update available',
    message: `OverHead ${updateState.version} is available. Published ${releaseDate}. Start the Install Manager now?`,
    detail: 'After you consent, Install Manager backs up your data, removes the current program, installs the update, and verifies the result.',
  }
  const result = mainWindow ? await dialog.showMessageBox(mainWindow, consentOptions) : await dialog.showMessageBox(consentOptions)
  if (result.response !== 0) {
    setUpdateState('available', { message: `OverHead ${updateState.version} is available. Install Manager will update it after you consent.` })
    return { installing: false, message: 'Update postponed.' }
  }
  return startInstallManager(managerPath)
}

async function checkDesktopUpdateWithManager() {
  const release = await verifyGitHubRelease()
  if (!release) throw new Error('GitHub has no compatible stable OverHead Desktop release.')
  const assessment = {
    ...classifyReleaseUpdate(app.getVersion(), release),
    source: 'github', installerUrl: releaseInstaller(release, RELEASE_TARGET),
    releaseUrl: release.html_url || '', releaseTag: release.tag_name || '', releasePublishedAt: release.published_at || '', managerManaged: true,
  }
  if (!assessment.newer) {
    setUpdateState('current', { ...assessment, version: assessment.availableVersion, message: 'GitHub reports that this is the latest OverHead version.' })
    return updaterStatus()
  }
  setUpdateState('available', {
    ...assessment,
    version: assessment.availableVersion,
    message: `GitHub release ${release.tag_name}, published ${formatGitHubPublishedDate(release.published_at)}, is available. You will be asked before Install Manager replaces this installation.`,
  })
  if (Notification.isSupported()) {
    new Notification({ title: 'OverHead update available', body: `GitHub release ${assessment.availableVersion} (published ${formatGitHubPublishedDate(release.published_at)}) is ready. Choose whether to start Install Manager.`, icon: iconPath }).show()
  }
  await askAndLaunchInstallManager()
  return updaterStatus()
}

function formatGitHubPublishedDate(value) {
  const date = new Date(value || '')
  return Number.isNaN(date.getTime()) ? 'publication date unavailable' : new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric' }).format(date)
}

async function verifyUpdateFeed() {
  const manifestUrl = `${UPDATE_FEED_URL.replace(/\/+$/, '')}/latest.yml`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), STARTUP_UPDATE_TIMEOUT_MS)
  try {
    const response = await fetch(manifestUrl, { signal: controller.signal })
    const manifest = await response.text()
    const versionMatch = manifest.match(/^version:\s*(\S+)/m)
    if (!response.ok || !versionMatch) {
      throw new Error('The update feed is not published yet.')
    }
    return versionMatch[1]
  } finally {
    clearTimeout(timeout)
  }
}

async function verifyGitHubRelease() {
  const now = Date.now()
  if (cachedGitHubRelease && now - cachedGitHubReleaseAt < GITHUB_RELEASE_CACHE_MS) return cachedGitHubRelease
  if (githubReleaseRequest) return githubReleaseRequest
  githubReleaseRequest = (async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), GITHUB_UPDATE_TIMEOUT_MS)
    try {
      const response = await fetch(GITHUB_RELEASES_API_URL, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        signal: controller.signal,
      })
      if (!response.ok) return null
      const releases = await response.json()
      const release = latestCompatibleRelease(releases, RELEASE_TARGET)
      if (release) {
        cachedGitHubRelease = release
        cachedGitHubReleaseAt = Date.now()
      }
      return release
    } catch {
      return null
    } finally {
      clearTimeout(timeout)
    }
  })().finally(() => { githubReleaseRequest = null })
  return githubReleaseRequest
}

async function checkForUpdatesBeforeLaunch({ force = false } = {}) {
  if (!app.isPackaged) {
    setUpdateState('source-mode', { message: 'Live update checks are skipped while running from source.' })
    return updaterStatus()
  }
  if (updateCheckInFlight) return updaterStatus()
  const next = nextUpdateCheck(updatePreferences.lastAttemptAt)
  if (!force && Date.now() < next) {
    if (!['downloaded', 'downloading', 'installing'].includes(updateState.status)) {
      setUpdateState('scheduled', { message: `Next update check available ${new Date(next).toLocaleString()}. Checks are limited to once every 72 hours.` })
    }
    return updaterStatus()
  }
  updateCheckInFlight = true
  try {
    updatePreferences.lastAttemptAt = new Date().toISOString()
    saveUpdatePreferences()
    if (MANAGER_MANAGED_UPDATES) {
      try { return await checkDesktopUpdateWithManager() } catch (error) {
        setUpdateState('unavailable', { source: 'github', managerManaged: true, message: error?.message || 'GitHub update check failed.' })
        return updaterStatus()
      } finally { updateCheckInFlight = false }
    }
    let githubRelease = null
    let availableVersion
    let activeFeed = 'firebase'
    try {
      availableVersion = await verifyUpdateFeed()
      pendingUpdateAssessment = {
        ...classifyReleaseUpdate(app.getVersion(), { tag_name: availableVersion }),
        source: 'firebase', installerUrl: '', releaseUrl: '',
      }
      autoUpdater.setFeedURL({ provider: 'generic', url: UPDATE_FEED_URL })
      setUpdateState('checking', { ...pendingUpdateAssessment, version: availableVersion, message: `Checking the OverHead Firebase update feed at version ${availableVersion}.` })
    } catch (firebaseError) {
      githubRelease = await verifyGitHubRelease()
      if (!githubRelease) throw firebaseError
      activeFeed = 'github'
      availableVersion = releaseVersion(githubRelease)
      pendingUpdateAssessment = {
        ...classifyReleaseUpdate(app.getVersion(), githubRelease),
        source: 'github', installerUrl: releaseInstaller(githubRelease, RELEASE_TARGET), releaseUrl: githubRelease.html_url || '',
      }
      autoUpdater.setFeedURL({ provider: 'generic', url: releaseFeedUrl(githubRelease) })
      setUpdateState('checking', { ...pendingUpdateAssessment, version: availableVersion, message: `Firebase is unavailable; checking GitHub release ${githubRelease.tag_name} against installed version ${app.getVersion()}.` })
    }
    const check = autoUpdater.checkForUpdates().catch(async (error) => {
      if (activeFeed === 'firebase') {
        try {
          githubRelease = await verifyGitHubRelease()
          if (!githubRelease) throw new Error('No compatible GitHub release is published.')
          const fallbackVersion = releaseVersion(githubRelease)
          pendingUpdateAssessment = {
            ...classifyReleaseUpdate(app.getVersion(), githubRelease),
            source: 'github', installerUrl: releaseInstaller(githubRelease, RELEASE_TARGET), releaseUrl: githubRelease.html_url || '',
          }
          autoUpdater.setFeedURL({ provider: 'generic', url: releaseFeedUrl(githubRelease) })
          setUpdateState('checking', { ...pendingUpdateAssessment, version: fallbackVersion, message: `Firebase update check failed; trying GitHub release ${githubRelease.tag_name}.` })
          return await autoUpdater.checkForUpdates()
        } catch (fallbackError) {
          setUpdateState('unavailable', { message: `Firebase update check failed (${error?.message || 'unavailable'}); GitHub fallback failed (${fallbackError?.message || 'unavailable'}).` })
          return null
        }
      }
      setUpdateState('unavailable', { message: error?.message || 'Update service could not be reached.' })
      return null
    }).finally(() => { updateCheckInFlight = false })
    await Promise.race([
      check,
      new Promise((resolve) => setTimeout(resolve, STARTUP_UPDATE_TIMEOUT_MS)),
    ])
  } catch (error) {
    updateCheckInFlight = false
    setUpdateState('unavailable', { message: error?.message || 'Update service could not be reached.' })
  }
  return updaterStatus()
}

async function checkForUpdatesFromGitHub() {
  if (!app.isPackaged) {
    setUpdateState('source-mode', { source: 'github', message: 'GitHub update checks require a packaged OverHead installation.' })
    return updaterStatus()
  }
  if (MANAGER_MANAGED_UPDATES) {
    if (updateCheckInFlight) return updaterStatus()
    updateCheckInFlight = true
    updatePreferences.lastAttemptAt = new Date().toISOString()
    saveUpdatePreferences()
    try { return await checkDesktopUpdateWithManager() } catch (error) {
      setUpdateState('unavailable', { source: 'github', managerManaged: true, message: error?.message || 'GitHub update check failed.' })
      return updaterStatus()
    } finally { updateCheckInFlight = false }
  }
  if (updateCheckInFlight) return updaterStatus()
  updateCheckInFlight = true
  updatePreferences.lastAttemptAt = new Date().toISOString()
  saveUpdatePreferences()
  try {
    const release = await verifyGitHubRelease()
    if (!release) {
      pendingUpdateAssessment = null
      setUpdateState('unavailable', { source: 'github', updateKind: '', installerUrl: '', message: 'GitHub has no compatible stable OverHead release for this installation.' })
      return updaterStatus()
    }
    const assessment = {
      ...classifyReleaseUpdate(app.getVersion(), release),
      source: 'github', installerUrl: releaseInstaller(release, RELEASE_TARGET), releaseUrl: release.html_url || '',
      releaseTag: release.tag_name || '',
    }
    pendingUpdateAssessment = assessment
    if (!assessment.newer) {
      setUpdateState('current', {
        ...assessment, version: assessment.availableVersion,
        message: `GitHub release ${release.tag_name} is not newer than installed version ${app.getVersion()}.`,
      })
      return updaterStatus()
    }
    autoUpdater.setFeedURL({ provider: 'generic', url: releaseFeedUrl(release) })
    setUpdateState('checking', {
      ...assessment, version: assessment.availableVersion,
      message: assessment.kind === 'major'
        ? `Major GitHub update ${assessment.availableVersion} found. The full installer is available; OverHead will also download it in the background for in-app installation.`
        : `Incremental GitHub update ${assessment.availableVersion} found. It will download in the background and install when OverHead closes.`,
    })
    await autoUpdater.checkForUpdates()
  } catch (error) {
    setUpdateState('unavailable', { source: 'github', message: error?.message || 'GitHub update check failed.' })
  } finally {
    updateCheckInFlight = false
  }
  return updaterStatus()
}

async function openGitHubInstaller() {
  const installerUrl = updateState.source === 'github' ? updateState.installerUrl : ''
  if (!installerUrl) return { opened: false, message: 'No verified GitHub installer is available for this update.' }
  const installerPrefix = RELEASE_TARGET === 'cylinder-client' ? 'OverHead-Cylinder-Client-Setup-' : DEPLOYMENT_MODE === 'cylinder' ? 'OverHead-Cylinder-Setup-' : 'OverHead-Setup-'
  const allowed = releaseInstaller({ assets: [{ name: `${installerPrefix}0.0.0-win-x64.exe`, browser_download_url: installerUrl }] }, RELEASE_TARGET)
  if (!allowed) return { opened: false, message: 'The GitHub installer URL could not be verified.' }
  await shell.openExternal(allowed)
  return { opened: true, message: 'Opened the full signed installer download. Run it normally for the installer wizard, or use the in-app downloaded update when it is ready.' }
}

autoUpdater.on('update-available', (info) => {
  const assessment = pendingUpdateAssessment || {}
  const version = info.version || assessment.availableVersion || ''
  setUpdateState('downloading', {
    ...assessment, version,
    message: assessment.kind === 'major'
      ? `Major update ${version} is downloading in the background. The full installer can also be downloaded separately.`
      : 'A newer OverHead update is downloading in the background.',
  })
})

autoUpdater.on('update-not-available', () => setUpdateState('current', { message: 'This is the latest OverHead version.' }))

autoUpdater.on('download-progress', (progress) => {
  setUpdateState('downloading', { message: `Downloading update: ${Math.round(progress.percent || 0)}%` })
})

autoUpdater.on('update-downloaded', (info) => {
  setUpdateState('downloaded', { version: info.version || '', message: 'Update downloaded and will install when OverHead closes.' })
  if (Notification.isSupported()) {
    new Notification({ title: 'OverHead update ready', body: 'The update will install when you close OverHead.', icon: iconPath }).show()
  }
})

autoUpdater.on('error', (error) => {
  if (updateState.status !== 'download-failed') setUpdateState('unavailable', { message: error?.message || 'Update service could not be reached.' })
})

if (!singleInstanceLock) {
  log.info('OverHead second launch detected; handing control to the existing instance.')
  app.quit()
}

if (singleInstanceLock) {
  app.on('second-instance', (_event, commandLine) => {
    if (commandLine.includes('--billing')) {
      if (appReady) createBillingWindow()
      else openBillingOnReady = true
      return
    }
    if (!focusMainWindow()) log.info(`OverHead second launch received before startup completed (ready: ${appReady}).`)
  })
}

if (singleInstanceLock) app.whenReady().then(async () => {
    const launchState = markLaunchAttempt()
    if (launchState.launchAttempts > MAX_RECOVERY_RETRIES) {
      showRecoveryFailure(launchState.lastIssue || 'Startup did not complete.')
      showStartupRecovery('OverHead detected repeated incomplete launches. The recovery screen is available instead of closing the app.')
      return
    }
    const checkUpdatesAfterWindowLoads = updatePreferences.autoCheck && MANAGER_MANAGED_UPDATES
    if (updatePreferences.autoCheck && !MANAGER_MANAGED_UPDATES) {
      await checkForUpdatesBeforeLaunch()
    } else if (!updatePreferences.autoCheck) {
      setUpdateState('auto-check-disabled', { message: 'Auto-Check is off. Use Check when you want to look for updates.' })
    }
    try {
      backend.initBackend(app, {
        requireEncryptedStorage: app.isPackaged,
        secureStore: {
          available: safeStorage.isEncryptionAvailable(),
          encryptString: (text) => safeStorage.encryptString(text).toString('base64'),
          decryptString: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
        },
      })
      log.info('OverHead backend initialized')
    } catch (error) {
      backendInitError = error.message || 'Backend initialization failed.'
      log.error('OverHead backend initialization failed', error)
    }
    ipcMain.handle('integrity-report', trustedHandler(() => integrityReport()))
    ipcMain.handle('backend:bootstrap', trustedHandler(() => {
      if (backendInitError) throw new Error(backendInitError)
      return backend.getBootstrap()
    }))
    ipcMain.handle('backend:health', trustedHandler(() => {
      if (backendInitError) return { status: 'attention', backendInitError }
      return backend.getHealth()
    }))
    ipcMain.handle('auth:register', trustedHandler((_event, payload) => backend.registerSharedProfile(payload)))
    ipcMain.handle('auth:register-customer', trustedHandler((_event, payload) => backend.registerCustomerAccess(payload)))
    ipcMain.handle('auth:sign-in', trustedHandler((_event, payload) => backend.signInSharedProfile(payload)))
    ipcMain.handle('auth:check-username', trustedHandler((_event, payload) => backend.checkSignInUsername(payload)))
    ipcMain.handle('auth:request-password-reset', trustedHandler((_event, payload) => backend.requestPasswordResetEmail(payload)))
    ipcMain.handle('auth:remembered-sign-in', trustedHandler(() => backend.getRememberedSignIn()))
    ipcMain.handle('auth:resume-session', trustedHandler(() => backend.resumeRememberedSession()))
    ipcMain.handle('auth:verify-email', trustedHandler((_event, payload) => backend.verifyEmail(payload)))
    ipcMain.handle('developer:workspace', trustedHandler(() => backend.getDeveloperWorkspace()))
    ipcMain.handle('developer:choose-workspace', trustedHandler(async () => {
      const result = await dialog.showOpenDialog({ title: 'Choose OverHead source folder', properties: ['openDirectory'] })
      if (result.canceled || !result.filePaths[0]) return backend.getDeveloperWorkspace()
      return backend.setDeveloperWorkspace({ workspacePath: result.filePaths[0] })
    }))
    ipcMain.handle('developer:set-editor', trustedHandler((_event, payload) => backend.setDeveloperEditor(payload)))
    ipcMain.handle('developer:editors', trustedHandler(() => editorCandidates().map(({ id, label }) => ({ id, label }))))
    ipcMain.handle('developer:open-workspace', trustedHandler(async () => {
      const workspace = backend.getDeveloperWorkspace()
      if (!workspace.configured) throw new Error(workspace.message || 'Choose the OverHead source folder before opening a code editor.')
      const editor = chooseEditor(workspace.preferredEditor)
      if (!editor) throw new Error('Install Visual Studio Code or Code - OSS, then try again.')
      const child = spawn(editor.command, [workspace.workspacePath], { detached: true, stdio: 'ignore', windowsHide: true })
      child.unref()
      backend.recordDeveloperEditorLaunch(editor.label, workspace.workspacePath)
      return { editor: editor.label, workspacePath: workspace.workspacePath }
    }))
    ipcMain.handle('session:lock', trustedHandler((_event, sessionId) => backend.lockSession(sessionId)))
    ipcMain.handle('session:list-device', trustedHandler(() => backend.listDeviceSessions()))
    ipcMain.handle('session:revoke-device', trustedHandler((_event, payload) => backend.revokeDeviceSession(payload)))
    ipcMain.handle('customers:list', trustedHandler(() => backend.listCustomers()))
    ipcMain.handle('customers:sync', trustedHandler(() => backend.syncCustomersWithWorkspace()))
    ipcMain.handle('tasks:list', trustedHandler(() => backend.listTasks()))
    ipcMain.handle('tasks:update-status', trustedHandler((_event, payload) => backend.updateTaskStatus(payload)))
    ipcMain.handle('features:list', trustedHandler((_event, collection) => backend.listFeatureRecords(collection)))
    ipcMain.handle('features:upsert', trustedHandler((_event, payload) => backend.upsertFeatureRecord(payload)))
    ipcMain.handle('features:bulk-status', trustedHandler((_event, payload) => backend.updateFeatureRecordStatuses(payload)))
    ipcMain.handle('features:delete', trustedHandler((_event, payload) => backend.deleteFeatureRecord(payload)))
    ipcMain.handle('jobs:queue', trustedHandler((_event, payload) => backend.queueWorkflowJob(payload)))
    ipcMain.handle('jobs:process-due', trustedHandler(() => backend.processDueJobs()))
    ipcMain.handle('jobs:retry', trustedHandler((_event, payload) => backend.retryWorkflowJob(payload)))
    ipcMain.handle('jobs:list', trustedHandler(() => backend.listWorkflowJobs()))
    ipcMain.handle('customers:create', trustedHandler((_event, payload) => backend.createCustomer(payload)))
    ipcMain.handle('customers:merge', trustedHandler((_event, payload) => backend.mergeCustomers(payload)))
    ipcMain.handle('documents:select-file', trustedHandler(async () => {
      const result = await dialog.showOpenDialog({ title: 'Choose customer document', properties: ['openFile'], filters: [{ name: 'Supported documents', extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'png', 'jpg', 'jpeg'] }] })
      return result.canceled ? { canceled: true, filePath: '' } : { canceled: false, filePath: result.filePaths[0] || '' }
    }))
    ipcMain.handle('documents:attach', trustedHandler((_event, payload) => backend.attachCustomerDocument(payload)))
    ipcMain.handle('documents:open', trustedHandler(async (_event, documentId) => {
      const error = await shell.openPath(backend.getStoredDocumentPath(documentId))
      if (error) throw new Error(error)
      return { opened: true }
    }))
    ipcMain.handle('documents:export-bundle', trustedHandler(async (_event, documentIds) => {
      const result = await dialog.showSaveDialog(mainWindow, { title: 'Export selected customer documents', defaultPath: 'OverHead-Documents.zip', filters: [{ name: 'ZIP archive', extensions: ['zip'] }] })
      if (result.canceled || !result.filePath) return { canceled: true }
      return backend.exportDocumentBundle({ documentIds, destinationPath: result.filePath })
    }))
    ipcMain.handle('documents:annotate-pdf', trustedHandler((_event, payload) => backend.annotateStoredPdf(payload)))
    ipcMain.handle('documents:search-content', trustedHandler((_event, payload) => backend.searchStoredDocumentContents(payload)))
    ipcMain.handle('customers:create-portal-invite', trustedHandler((_event, payload) => backend.createCustomerPortalInvite(payload)))
    ipcMain.handle('appointments:create', trustedHandler((_event, payload) => backend.createAppointment(payload)))
    ipcMain.handle('quotes:create', trustedHandler((_event, payload) => backend.createQuote(payload)))
    ipcMain.handle('invoices:create', trustedHandler((_event, payload) => backend.createInvoice(payload)))
    ipcMain.handle('expenses:create', trustedHandler((_event, payload) => backend.createExpense(payload)))
    ipcMain.handle('expenses:update-status', trustedHandler((_event, payload) => backend.updateExpenseStatus(payload)))
    ipcMain.handle('expenses:set-budget', trustedHandler((_event, payload) => backend.setExpenseBudget(payload)))
    ipcMain.handle('expenses:summary', trustedHandler((_event, month) => backend.getExpenseSummary(month)))
    ipcMain.handle('operations:assign-customer', trustedHandler((_event, payload) => backend.assignOperationalCustomer(payload)))
    ipcMain.handle('operations:update-status', trustedHandler((_event, payload) => backend.updateOperationalStatus(payload)))
    ipcMain.handle('microsoft:connect', trustedHandler(async (_event, payload) => backend.connectMicrosoft(payload, (deviceCode) => {
      shell.openExternal(deviceCode.verificationUri).catch((error) => log.error('Could not open Microsoft sign-in', error))
      BrowserWindow.getAllWindows().forEach((window) => window.webContents.send('microsoft-device-code', deviceCode))
    })))
    ipcMain.handle('microsoft:list-connections', trustedHandler(() => backend.listMicrosoftConnections()))
    ipcMain.handle('microsoft:preview-import', trustedHandler((_event, payload) => backend.previewMicrosoftImport(payload)))
    ipcMain.handle('microsoft:import-preview', trustedHandler((_event, payload) => backend.importMicrosoftPreview(payload)))
    ipcMain.handle('microsoft:undo-import', trustedHandler((_event, payload) => backend.undoMicrosoftImport(payload)))
    ipcMain.handle('playbooks:apply', trustedHandler((_event, payload) => backend.applyCustomerPlaybook(payload)))
    ipcMain.handle('guided-launch:build', trustedHandler(() => backend.buildGuidedLaunchPlan()))
    ipcMain.handle('legal:acknowledge', trustedHandler((_event, payload) => backend.acknowledgeLegal(payload)))
    ipcMain.handle('fraud:list', trustedHandler(() => backend.listFraudSignals()))
    ipcMain.handle('stripe:authorization-url', trustedHandler(() => backend.getStripeAuthorizationUrl()))
    ipcMain.handle('stripe:open-authorization', trustedHandler(async () => {
      const result = backend.getStripeAuthorizationUrl()
      await shell.openExternal(result.url)
      return result
    }))
    ipcMain.handle('stripe:save-connection', trustedHandler((_event, payload) => backend.saveStripeConnection(payload)))
    ipcMain.handle('stripe:list-connections', trustedHandler(() => backend.listStripeConnections()))
    ipcMain.handle('stripe:import-snapshot', trustedHandler((_event, payload) => backend.importStripeSnapshot(payload)))
    ipcMain.handle('stripe:list-imports', trustedHandler(() => backend.listStripeImports()))
    ipcMain.handle('stripe:sync-billing', trustedHandler(() => backend.syncStripeBilling()))
    ipcMain.handle('stripe:status', trustedHandler(() => backend.getStripeConnectorStatus()))
    ipcMain.handle('payments:list-records', trustedHandler(() => backend.listPaymentRecords()))
    ipcMain.handle('square:authorization-url', trustedHandler(() => backend.getSquareAuthorizationUrl()))
    ipcMain.handle('square:open-authorization', trustedHandler(async () => {
      const result = backend.getSquareAuthorizationUrl()
      await shell.openExternal(result.url)
      return result
    }))
    ipcMain.handle('square:save-connection', trustedHandler((_event, payload) => backend.saveSquareConnection(payload)))
    ipcMain.handle('square:import-snapshot', trustedHandler((_event, payload) => backend.importSquareSnapshot(payload)))
    ipcMain.handle('square:list-connections', trustedHandler(() => backend.listSquareConnections()))
    ipcMain.handle('square:list-imports', trustedHandler(() => backend.listSquareImports()))
    ipcMain.handle('billing:create-embedded-checkout', trustedHandler((_event, payload) => backend.createEmbeddedCheckout(payload)))
    ipcMain.handle('billing:open-module', trustedHandler(() => {
      const window = createBillingWindow()
      const showSubscription = () => {
        if (window && !window.isDestroyed()) window.webContents.send('billing:navigate', 'subscription')
      }
      if (window.webContents.isLoading()) window.webContents.once('did-finish-load', showSubscription)
      else showSubscription()
      return { opened: true }
    }))
    ipcMain.on('billing:license-updated', (event) => {
      if (event.sender !== billingWindow?.webContents) return
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('license:updated')
    })
    ipcMain.handle('billing:start-free-gold-trial', trustedHandler(() => backend.startFreeGoldTrial()))
    ipcMain.handle('billing:cancel-with-unused-time-refund', trustedHandler(() => backend.cancelSubscriptionWithUnusedTimeRefund()))
    ipcMain.handle('billing:get-entitlements', trustedHandler(() => backend.getRemoteEntitlements()))
    ipcMain.handle('billing:get-activity', trustedHandler(() => backend.getRemoteBillingActivity()))
    ipcMain.handle('entitlements:get', trustedHandler(() => backend.getEntitlementState()))
    ipcMain.handle('billing:save-profile', trustedHandler((_event, payload) => backend.saveBillingProfile(payload)))
    ipcMain.handle('billing:list-profiles', trustedHandler(() => backend.listBillingProfiles()))
    ipcMain.handle('users:list', trustedHandler(() => backend.listUserProfiles()))
    ipcMain.handle('users:create-staff', trustedHandler((_event, payload) => backend.createStaffAccount(payload)))
    ipcMain.handle('users:update', trustedHandler((_event, payload) => backend.updateUserProfile(payload)))
    ipcMain.handle('cylinder:management', trustedHandler((_event, payload) => backend.cylinderManagement(payload)))
    ipcMain.handle('licenses:list', trustedHandler(() => backend.listLicenses()))
    ipcMain.handle('licenses:refresh-user', trustedHandler((_event, payload) => backend.refreshUserLicense(payload)))
    ipcMain.handle('employee-licenses:list', trustedHandler(() => backend.listEmployeeLicenses()))
    ipcMain.handle('employee-licenses:create', trustedHandler((_event, payload) => backend.createEmployeeLicense(payload)))
    ipcMain.handle('employee-licenses:update', trustedHandler((_event, payload) => backend.updateEmployeeLicense(payload)))
    ipcMain.handle('approvals:create', trustedHandler((_event, payload) => backend.createApprovalRequest(payload)))
    ipcMain.handle('approvals:decide', trustedHandler((_event, payload) => backend.decideApprovalRequest(payload)))
    ipcMain.handle('approvals:list', trustedHandler(() => backend.listApprovalRequests()))
    ipcMain.handle('auth:reset-password', trustedHandler((_event, payload) => backend.resetPassword(payload)))
    ipcMain.handle('auth:change-credentials', trustedHandler((_event, payload) => backend.changeSignInCredentials(payload)))
    ipcMain.handle('toggles:update', trustedHandler((_event, payload) => backend.updateToggle(payload)))
    ipcMain.handle('support:create-ticket', trustedHandler((_event, payload) => backend.createSupportTicket(payload)))
    ipcMain.handle('support:list-shared-tickets', trustedHandler(() => backend.listSharedSupportTickets()))
    ipcMain.handle('office:checklist', trustedHandler(() => backend.buildOfficeChecklist()))
    ipcMain.handle('notes:create', trustedHandler((_event, payload) => backend.createQuickNote(payload)))
    ipcMain.handle('pdf:create-fillable', trustedHandler((_event, payload) => backend.createFillablePdf(payload)))
    ipcMain.handle('pdf:create-operational', trustedHandler((_event, payload) => backend.createOperationalDocument(payload)))
    ipcMain.handle('billing:create-receipt', trustedHandler(() => backend.createSubscriptionReceipt()))
    ipcMain.handle('compliance:create-data-request', trustedHandler((_event, payload) => backend.createDataRequest(payload)))
    ipcMain.handle('compliance:complete-data-deletion', trustedHandler((_event, payload) => backend.completeDataDeletion(payload)))
    ipcMain.handle('compliance:summary', trustedHandler(() => backend.getComplianceSummary()))
    ipcMain.handle('audit:list', trustedHandler((_event, limit) => backend.listAuditEvents(limit)))
    ipcMain.handle('settings:update', trustedHandler((_event, payload) => backend.updateSetting(payload)))
    ipcMain.handle('backup:create', trustedHandler(() => backend.createBackup()))
    ipcMain.handle('backup:list', trustedHandler(() => backend.listBackups()))
    ipcMain.handle('backup:verify', trustedHandler((_event, filePath) => backend.verifyBackup(filePath)))
    ipcMain.handle('backup:preview-restore', trustedHandler((_event, filePath) => backend.previewBackupRestore(filePath)))
    ipcMain.handle('export:create', trustedHandler(() => backend.createDataExport()))
    ipcMain.handle('export:preview', trustedHandler(() => backend.previewDataExport()))
    ipcMain.handle('restore:validate', trustedHandler((_event, filePath) => backend.validateRestorePackage(filePath)))
    ipcMain.handle('restore:execute', trustedHandler((_event, payload) => backend.restoreFromPackage(payload)))
    ipcMain.handle('support:create-bundle', trustedHandler(() => backend.createSupportBundle(integrityReport())))
    ipcMain.handle('updater:status', trustedHandler(() => updaterStatus()))
    ipcMain.handle('updater:check', trustedHandler(() => checkForUpdatesBeforeLaunch({ force: true })))
    ipcMain.handle('updater:check-github', trustedHandler(() => checkForUpdatesFromGitHub()))
    ipcMain.handle('updater:open-github-installer', trustedHandler(() => openGitHubInstaller()))
    ipcMain.handle('updater:set-auto-check', trustedHandler((_event, payload) => setAutoCheck(payload)))
    ipcMain.handle('updater:install', trustedHandler(() => installDownloadedUpdate()))
    ipcMain.handle('app:power-cycle', trustedHandler(() => powerCycle()))
    const launchBillingDirectly = process.argv.includes('--billing')
    createWindow({ initiallyHidden: launchBillingDirectly })
    createTray()
    if (checkUpdatesAfterWindowLoads && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.once('did-finish-load', () => {
        setImmediate(() => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            checkForUpdatesBeforeLaunch().catch((error) => log.error('OverHead startup update check failed', error))
          }
        })
      })
    }
    setInterval(() => {
      if (updatePreferences.autoCheck && Date.now() >= nextUpdateCheck(updatePreferences.lastAttemptAt)) checkForUpdatesBeforeLaunch()
    }, AUTO_UPDATE_CHECK_INTERVAL_MS)
    appReady = true
    if (openBillingOnReady || launchBillingDirectly) {
      try { createBillingWindow() } catch (error) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show()
        throw error
      }
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
}).catch((error) => {
  showStartupRecovery(`OverHead could not complete startup: ${error?.message || String(error)}`)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
