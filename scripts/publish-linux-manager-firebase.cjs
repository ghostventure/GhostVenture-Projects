const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const zlib = require('node:zlib')

const root = path.resolve(__dirname, '..')
const site = 'overhead-office'
const pkg = require(path.join(root, 'package.json'))
const releaseDir = path.join(root, 'release')
const managerAppImage = path.join(releaseDir, `OverHead-Manager-${pkg.version}-x86_64.AppImage`)
const managerDeb = path.join(releaseDir, `OverHead-Manager-${pkg.version}-amd64.deb`)
const pageFile = path.join(root, 'website-next', 'public', 'downloads', 'linux-manager', 'index.html')
const planFile = path.join(releaseDir, 'manager-firebase-plan.json')

function resolveFirebaseTools() {
  const candidates = [process.env.OVERHEAD_FIREBASE_TOOLS, path.join(root, 'node_modules', 'firebase-tools'), ...[
    '/home/sniper-lion-main/.npm/_npx/211f5d87148fc84d/node_modules/firebase-tools',
  ]].filter(Boolean)
  const installed = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'lib', 'auth.js')))
  if (!installed) throw new Error('firebase-tools is not installed. Set OVERHEAD_FIREBASE_TOOLS to its package directory.')
  return installed
}

const firebaseTools = resolveFirebaseTools()
const auth = require(path.join(firebaseTools, 'lib', 'auth.js'))
const { requireAuth } = require(path.join(firebaseTools, 'lib', 'requireAuth.js'))
const { Client } = require(path.join(firebaseTools, 'lib', 'apiv2.js'))
const api = new Client({ urlPrefix: 'https://firebasehosting.googleapis.com', apiVersion: 'v1beta1', auth: true })

function compressedHash(bytes) { return crypto.createHash('sha256').update(zlib.gzipSync(bytes, { level: 9 })).digest('hex') }
function bufferHash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex') }

async function liveRelease() {
  return (await api.get(`/sites/${site}/releases`, { queryParams: { pageSize: 1 } })).body.releases?.[0]
}

async function liveFiles(versionName) {
  const files = {}
  let pageToken
  do {
    const page = (await api.get(`/${versionName}/files`, { queryParams: { pageSize: 1000, ...(pageToken ? { pageToken } : {}) } })).body
    for (const entry of page.files || []) files[entry.path] = entry.hash
    pageToken = page.nextPageToken
  } while (pageToken)
  return files
}

async function main() {
  await requireAuth({ project: site, ...auth.getGlobalDefaultAccount(), nonInteractive: true })
  for (const file of [managerAppImage, managerDeb, pageFile]) if (!fs.existsSync(file)) throw new Error(`Missing Linux Manager release file: ${file}`)
  const appImageBytes = fs.readFileSync(managerAppImage)
  const debBytes = fs.readFileSync(managerDeb)
  const manifestBytes = Buffer.from([
    `${bufferHash(appImageBytes)}  OverHead-Manager.AppImage`,
    `${bufferHash(debBytes)}  OverHead-Manager-amd64.deb`, '',
  ].join('\n'))
  const sources = new Map([
    ['/downloads/linux-manager/index.html', fs.readFileSync(pageFile)],
    ['/downloads/linux-manager/OverHead-Manager.AppImage', appImageBytes],
    ['/downloads/linux-manager/OverHead-Manager-amd64.deb', debBytes],
    ['/downloads/linux-manager/SHA256SUMS.txt', manifestBytes],
  ])
  const current = await liveRelease()
  if (!current?.version?.name) throw new Error('Firebase Hosting has no current release to preserve.')
  const releaseDetails = (await api.get(`/${current.version.name}`)).body
  const currentFiles = await liveFiles(current.version.name)
  if (!currentFiles['/index.html'] || Object.keys(currentFiles).length < 30) throw new Error('Firebase Hosting inventory is incomplete; refusing to deploy.')
  const finalFiles = { ...currentFiles }
  const compressed = new Map()
  for (const [route, bytes] of sources) {
    const packed = zlib.gzipSync(bytes, { level: 9 })
    const hash = crypto.createHash('sha256').update(packed).digest('hex')
    finalFiles[route] = hash
    compressed.set(hash, packed)
  }
  const plan = {
    project: site, sourceVersion: current.version.name, managerVersion: pkg.version,
    managerSha256: bufferHash(appImageBytes), managerSizeBytes: appImageBytes.length,
    addedOrUpdatedRoutes: [...sources.keys()], preservedLiveRouteCount: Object.keys(currentFiles).length,
    finalRouteCount: Object.keys(finalFiles).length, removedRoutes: [],
  }
  fs.writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`)
  console.log(JSON.stringify(plan, null, 2))
  if (!process.argv.includes('--publish')) { console.log(`Plan only. No Firebase release created; review ${planFile}.`); return }
  const latest = await liveRelease()
  if (latest?.version?.name !== current.version.name) throw new Error('Firebase site changed after planning; refusing to overwrite it.')
  const created = (await api.post(`/sites/${site}/versions`, { config: releaseDetails.config || {} })).body
  const populated = (await api.post(`/${created.name}:populateFiles`, { files: finalFiles })).body
  const upload = new Client({ urlPrefix: populated.uploadUrl, auth: true })
  for (const hash of populated.uploadRequiredHashes || []) {
    const content = compressed.get(hash)
    if (!content) throw new Error(`Firebase requested unexpected content ${hash}; stopping before release.`)
    const result = await upload.request({ method: 'POST', path: `/${hash}`, body: content, headers: { 'content-length': String(content.length) }, responseType: 'stream', resolveOnHTTPError: true, signal: AbortSignal.timeout(1200000), retries: 3, retryMinTimeout: 2500, retryMaxTimeout: 10000, skipLog: { body: true } })
    if (result.status >= 400) throw new Error(`Linux Manager upload failed: HTTP ${result.status}`)
    result.body.resume()
    console.log(`Uploaded ${content.length} compressed bytes for the Linux Manager.`)
  }
  await api.patch(`/${created.name}`, { status: 'FINALIZED' }, { queryParams: { updateMask: 'status' } })
  const beforeRelease = await liveRelease()
  if (beforeRelease?.version?.name !== current.version.name) throw new Error('Firebase site changed during upload; prepared Manager version remains unreleased.')
  const published = (await api.post(`/sites/${site}/releases`, { message: `Publish Linux-only OverHead Manager ${pkg.version}` }, { queryParams: { versionName: created.name } })).body
  fs.writeFileSync(path.join(releaseDir, 'manager-firebase-release.json'), `${JSON.stringify(published, null, 2)}\n`)
  console.log(`Released ${published.name}`)
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1 })
