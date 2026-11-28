const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const pkg = require(path.join(root, 'package.json'))
const electronVersion = require(path.join(root, 'node_modules', 'electron', 'package.json')).version
const stage = path.join(root, 'build', 'linux-manager-stage')
const output = path.join(root, 'release')
fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(stage, { recursive: true })
for (const file of ['main.cjs', 'preload.cjs', 'index.html', 'manager.css', 'manager.js']) {
  fs.copyFileSync(path.join(root, 'linux-manager', file), path.join(stage, file))
}
fs.copyFileSync(path.join(root, 'public', 'overhead-linux.png'), path.join(stage, 'overhead-linux.png'))
fs.writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify({
  name: 'overhead-linux-manager', version: pkg.version, description: 'Standalone Linux installer and recovery manager for OverHead and OBS.',
  author: pkg.author, homepage: pkg.homepage || 'https://overhead-office.web.app/', desktopName: 'com.blacklion.overhead.manager',
  private: true, main: 'main.cjs', devDependencies: { electron: electronVersion },
}, null, 2)}\n`)
const configPath = path.join(root, 'build', 'linux-manager-builder.json')
const config = {
  appId: 'com.blacklion.overhead.manager', productName: 'OverHead Manager', electronVersion, asar: true,
  directories: { output }, files: ['**/*'], npmRebuild: false, forceCodeSigning: false,
  linux: {
    target: ['AppImage', 'deb'], category: 'Office', executableName: 'overhead-manager', syncDesktopName: true,
    artifactName: 'OverHead-Manager-${version}-${arch}.${ext}',
    icon: 'overhead-linux.png', maintainer: 'Black Lion Media Studio',
    desktop: { entry: { Name: 'OverHead Manager', Comment: 'Install and update OverHead and OBS' } },
  },
}
fs.mkdirSync(path.dirname(configPath), { recursive: true })
fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`)
const builderCli = path.join(root, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js')
const result = spawnSync(process.execPath, [builderCli, '--projectDir', stage, '--linux', 'AppImage', 'deb', '--x64', '--config', configPath], { cwd: root, stdio: 'inherit', env: process.env })
fs.rmSync(configPath, { force: true })
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status || 1)
console.log(`Linux Manager packages created in ${output}.`)
