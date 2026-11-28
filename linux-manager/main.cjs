const { app, BrowserWindow, ipcMain, shell } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { Readable, Transform } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { spawn } = require('node:child_process')

const REPOSITORY = 'ghostventure/GhostVenture-Projects'
const API_ROOT = `https://api.github.com/repos/${REPOSITORY}`
const RELEASE_TAGS = { desktop: 'overhead-linux-latest', obs: 'overhead-obs-linux-latest' }
const PRODUCT_FILES = { desktop: 'OverHead.AppImage', obs: 'OBS.AppImage' }
const INSTALL_ROOT = path.join(app.getPath('home'), '.local', 'opt', 'overhead')
const ICON_SOURCE = path.join(__dirname, 'overhead-linux.png')
let windowRef
let busy = false

function sendProgress(message, percent = 0) {
  if (windowRef && !windowRef.isDestroyed()) windowRef.webContents.send('ohm:progress', { message, percent })
}

function verifyProduct(product) {
  if (!Object.hasOwn(RELEASE_TAGS, product)) throw new Error('Choose OverHead or OBS first.')
}

function productAssetPattern(product) {
  return product === 'obs'
    ? /^OBS-(\d+\.\d+\.\d+)-x86_64\.AppImage$/
    : /^OverHead-(\d+\.\d+\.\d+)-x86_64\.AppImage$/
}

async function latestLinuxAsset(product) {
  verifyProduct(product)
  const tag = RELEASE_TAGS[product]
  const response = await fetch(`${API_ROOT}/releases/tags/${tag}`, {
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} while checking the Linux ${product === 'obs' ? 'OBS' : 'OverHead'} release.`)
  const release = await response.json()
  if (release.draft || release.prerelease || !Array.isArray(release.assets)) throw new Error('The Linux release is not ready for installation.')
  const packagePattern = productAssetPattern(product)
  const asset = release.assets.find((entry) => packagePattern.test(entry?.name || '') && Number(entry.size) > 0)
  const feed = release.assets.find((entry) => entry?.name === 'latest-linux.yml')
  const checksums = release.assets.find((entry) => entry?.name === 'SHA256SUMS.txt')
  if (!asset || !feed || !checksums) throw new Error('The Linux release is missing its package, update feed, or checksum manifest.')
  const digest = String(asset.digest || '').match(/^sha256:([a-f0-9]{64})$/i)?.[1]
  if (!digest) throw new Error('GitHub did not provide a SHA-256 digest for the Linux package.')
  const pageUrl = new URL(release.html_url)
  const packageUrl = new URL(asset.browser_download_url)
  if (pageUrl.protocol !== 'https:' || pageUrl.hostname !== 'github.com' || pageUrl.pathname !== `/${REPOSITORY}/releases/tag/${tag}`) throw new Error('The Linux release page is outside the official OverHead repository.')
  if (packageUrl.protocol !== 'https:' || packageUrl.hostname !== 'github.com' || !packageUrl.pathname.startsWith(`/${REPOSITORY}/releases/download/${tag}/`)) throw new Error('The Linux package URL is outside the official OverHead release.')
  return { name: asset.name, size: Number(asset.size), digest: digest.toLowerCase(), url: packageUrl.href, version: asset.name.match(packagePattern)[1], pageUrl: pageUrl.href }
}

function escapeDesktopExec(value) {
  return value.replace(/[\\$`" ]/g, '\\$&')
}

function registerDesktopEntry(product, executable) {
  const applications = path.join(app.getPath('home'), '.local', 'share', 'applications')
  const icons = path.join(app.getPath('home'), '.local', 'share', 'icons', 'hicolor', '256x256', 'apps')
  fs.mkdirSync(applications, { recursive: true })
  fs.mkdirSync(icons, { recursive: true })
  const icon = path.join(icons, 'overhead-linux.png')
  fs.copyFileSync(ICON_SOURCE, icon)
  const isObs = product === 'obs'
  const entry = [
    '[Desktop Entry]', 'Type=Application',
    `Name=${isObs ? 'OverHead OBS' : 'OverHead'}`,
    `Comment=${isObs ? 'Workspace subscriptions, tiers, licenses, and billing' : 'Business operations and customer billing'}`,
    `Exec=${escapeDesktopExec(executable)} %U`, `Icon=${icon}`, 'Terminal=false',
    'Categories=Office;Finance;', `StartupWMClass=${isObs ? 'com.blacklion.overhead.obs' : 'com.blacklion.overhead'}`, '',
  ].join('\n')
  fs.writeFileSync(path.join(applications, `${isObs ? 'overhead-obs' : 'overhead'}.desktop`), entry, { mode: 0o644 })
}

function registerManagerAppImage() {
  const source = process.env.APPIMAGE
  if (!source || !fs.existsSync(source)) return
  fs.mkdirSync(INSTALL_ROOT, { recursive: true, mode: 0o755 })
  const destination = path.join(INSTALL_ROOT, 'Manager.AppImage')
  if (path.resolve(source) !== path.resolve(destination)) {
    const sourceStat = fs.statSync(source)
    const destinationStat = fs.existsSync(destination) ? fs.statSync(destination) : null
    if (!destinationStat || sourceStat.size !== destinationStat.size) {
      const temporary = `${destination}.${crypto.randomUUID()}.partial`
      fs.copyFileSync(source, temporary)
      fs.chmodSync(temporary, 0o755)
      fs.renameSync(temporary, destination)
    }
  }
  const home = app.getPath('home')
  const applications = path.join(home, '.local', 'share', 'applications')
  const icons = path.join(home, '.local', 'share', 'icons', 'hicolor', '256x256', 'apps')
  fs.mkdirSync(applications, { recursive: true })
  fs.mkdirSync(icons, { recursive: true })
  const icon = path.join(icons, 'overhead-linux.png')
  fs.copyFileSync(ICON_SOURCE, icon)
  const exec = destination.replace(/[\\$`" ]/g, '\\$&')
  fs.writeFileSync(path.join(applications, 'overhead-manager.desktop'), [
    '[Desktop Entry]', 'Type=Application', 'Name=OverHead Manager',
    'Comment=Install and update OverHead and OBS', `Exec=${exec}`, `Icon=${icon}`,
    'Terminal=false', 'Categories=Office;Finance;', '',
  ].join('\n'), { mode: 0o644 })
}

function appSnapshot(product) {
  verifyProduct(product)
  const executable = path.join(INSTALL_ROOT, PRODUCT_FILES[product])
  const manifestPath = `${executable}.json`
  let manifest = null
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) } catch {}
  const installed = fs.existsSync(executable) && Boolean(manifest?.version)
  return { product, installed, version: installed ? manifest.version : '', executable: installed ? executable : '', size: installed ? fs.statSync(executable).size : 0 }
}

function snapshot() {
  return { products: [appSnapshot('desktop'), appSnapshot('obs')], installRoot: INSTALL_ROOT }
}

async function installProduct(product) {
  verifyProduct(product)
  if (busy) throw new Error('Another Manager operation is still running.')
  busy = true
  const temporary = path.join(INSTALL_ROOT, `.${PRODUCT_FILES[product]}.${crypto.randomUUID()}.partial`)
  try {
    const release = await latestLinuxAsset(product)
    fs.mkdirSync(INSTALL_ROOT, { recursive: true, mode: 0o755 })
    sendProgress(`Downloading ${release.name} from the official Linux release…`, 0)
    const response = await fetch(release.url, { redirect: 'follow', signal: AbortSignal.timeout(600000) })
    if (!response.ok || !response.body) throw new Error(`The Linux package download failed with HTTP ${response.status}.`)
    const finalUrl = new URL(response.url)
    if (finalUrl.protocol !== 'https:' || !['github.com', 'release-assets.githubusercontent.com'].includes(finalUrl.hostname)) throw new Error('GitHub redirected the Linux package to an untrusted host.')
    const hash = crypto.createHash('sha256')
    let bytes = 0
    const source = Readable.fromWeb(response.body)
    const verifier = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length
        if (bytes > release.size) return callback(new Error('The Linux package exceeded its published size.'))
        hash.update(chunk)
        const percent = Math.min(99, Math.floor(bytes / release.size * 100))
        sendProgress(`Downloading and verifying ${release.name} · ${percent}%`, percent)
        callback(null, chunk)
      },
    })
    await pipeline(source, verifier, fs.createWriteStream(temporary, { mode: 0o755, flags: 'wx' }))
    if (bytes !== release.size || hash.digest('hex') !== release.digest) throw new Error('The Linux package failed its GitHub SHA-256 verification.')
    fs.chmodSync(temporary, 0o755)
    const destination = path.join(INSTALL_ROOT, PRODUCT_FILES[product])
    fs.renameSync(temporary, destination)
    registerDesktopEntry(product, destination)
    const manifest = { product, version: release.version, sha256: release.digest, source: release.pageUrl, installedAt: new Date().toISOString() }
    fs.writeFileSync(`${destination}.json`, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
    sendProgress(`${product === 'obs' ? 'OBS' : 'OverHead'} ${release.version} installed and verified.`, 100)
    return { ...appSnapshot(product), pageUrl: release.pageUrl }
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  } finally { busy = false }
}

function launchProduct(product) {
  const state = appSnapshot(product)
  if (!state.installed) throw new Error(`${product === 'obs' ? 'OBS' : 'OverHead'} is not installed yet.`)
  const child = spawn(state.executable, [], { detached: true, stdio: 'ignore' })
  child.once('error', (error) => sendProgress(`Could not launch ${product}: ${error.message}`))
  child.unref()
  return { launched: true }
}

function trustedSender(event) {
  return Boolean(windowRef && event.sender === windowRef.webContents && event.senderFrame?.url === pathToFileURL(path.join(__dirname, 'index.html')).href)
}

function handle(channel, action) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trustedSender(event)) throw new Error('This request did not come from the OverHead Manager window.')
    return action(...args)
  })
}

function createWindow() {
  windowRef = new BrowserWindow({
    width: 900, height: 720, minWidth: 760, minHeight: 620, title: 'OverHead Manager',
    autoHideMenuBar: true, backgroundColor: '#101923',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  windowRef.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  windowRef.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  windowRef.loadFile(path.join(__dirname, 'index.html'))
  windowRef.on('closed', () => { windowRef = null })
}

app.whenReady().then(() => {
  registerManagerAppImage()
  handle('ohm:snapshot', snapshot)
  handle('ohm:intent', () => process.argv.includes('--install-obs') ? 'obs' : '')
  handle('ohm:install', installProduct)
  handle('ohm:launch', launchProduct)
  handle('ohm:open-release', async (product) => {
    const release = await latestLinuxAsset(product)
    await shell.openExternal(release.pageUrl)
    return { opened: true }
  })
  createWindow()
}).catch((error) => { console.error('OverHead Manager startup failed:', error); app.quit() })
