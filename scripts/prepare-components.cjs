// Prepare the exact component archives that are bundled into the installer.
// Run automatically before npm run dist. Existing valid archives are reused.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const manifest = require('../src/shared/component-manifest.json')

const target = path.resolve('resources/studio/components')
const sha256 = async (file) => {
  const hash = createHash('sha256')
  await pipeline(fs.createReadStream(file), hash)
  return hash.digest('hex')
}

async function prepare(bundle) {
  const file = path.join(target, bundle.file)
  if (fs.existsSync(file) && (await sha256(file)) === bundle.sha256) {
    console.log(`component ${bundle.name}: cached ${bundle.file}`)
    return
  }
  const temporary = `${file}.part`
  await fsp.rm(temporary, { force: true })
  console.log(`component ${bundle.name}: downloading ${bundle.url}`)
  const response = await fetch(bundle.url, { signal: AbortSignal.timeout(10 * 60_000) })
  if (!response.ok || !response.body) throw Error(`下载失败 ${response.status}: ${bundle.url}`)
  await pipeline(response.body, fs.createWriteStream(temporary, { flags: 'wx' }))
  const actual = await sha256(temporary)
  if (actual !== bundle.sha256) {
    await fsp.rm(temporary, { force: true })
    throw Error(`组件校验失败：${bundle.file} 实际 ${actual}`)
  }
  await fsp.rm(file, { force: true })
  await fsp.rename(temporary, file)
  console.log(`component ${bundle.name}: ready ${bundle.file} (${fs.statSync(file).size} bytes)`)
}

;(async () => {
  await fsp.mkdir(target, { recursive: true })
  for (const bundle of manifest.bundles) await prepare(bundle)
  // Build inputs from older releases must not be moved into the installer.
  const keep = new Set(manifest.bundles.map((bundle) => bundle.file))
  for (const name of await fsp.readdir(target)) {
    if (name.toLowerCase().endsWith('.zip') && !keep.has(name)) {
      await fsp.rm(path.join(target, name), { force: true })
      console.log(`component: removed obsolete archive ${name}`)
    }
  }
  console.log(`components ready: ${manifest.version}`)
})().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
