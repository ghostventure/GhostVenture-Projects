const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const releaseDir = path.join(root, 'release')
const { version } = require(path.join(root, 'package.json'))
const matches = fs.readdirSync(releaseDir).filter((name) => name.startsWith(`OverHead-Manager-${version}-`) && (name.endsWith('.AppImage') || name.endsWith('.deb'))).sort()
if (matches.length !== 2 || !matches.some((name) => name.endsWith('.AppImage')) || !matches.some((name) => name.endsWith('.deb'))) {
  throw new Error(`Expected the Linux Manager AppImage and Debian package for ${version}; found: ${matches.join(', ') || 'none'}`)
}
const sums = matches.map((name) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(releaseDir, name))).digest('hex')}  ${name}`)
fs.writeFileSync(path.join(releaseDir, 'MANAGER-SHA256SUMS.txt'), `${sums.join('\n')}\n`)
console.log(`Wrote Manager package checksums for Linux ${version}.`)
