// Build with npm run dist first. Uses the user's existing gh login; no token is embedded.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const yaml = require('js-yaml')
const pkg = require('../package.json')
const repo = 'huof2034/cs-demo-hub'
const version = pkg.version
const tag = `v${version}`
const run = (file, args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }).trim()
if (run('git', ['status', '--porcelain'])) throw Error('请先提交代码，确保发布内容与 Git 一致')
if (run('git', ['rev-parse', 'HEAD']) !== run('git', ['rev-parse', 'origin/main'])) throw Error('请先把当前提交推送到 origin/main')
const installer = `CS-Demo-Hub-Setup-${version}-x64.exe`
const manifest = yaml.load(fs.readFileSync('release/latest.yml', 'utf8'))
if (manifest.version !== version || manifest.files[0].url !== installer) throw Error('更新元数据与版本不一致，请重新打包')
const hash = (file, algorithm, encoding = 'hex') => createHash(algorithm).update(fs.readFileSync(file)).digest(encoding)
if (hash(path.join('release', installer), 'sha512', 'base64') !== manifest.files[0].sha512) throw Error('安装包 SHA-512 与更新元数据不一致')
const source = `CS-Demo-Hub-Source-${version}.zip`
run('git', ['archive', '--format=zip', `--output=release/${source}`, 'HEAD'])
const assets = [installer, `${installer}.blockmap`, 'latest.yml', source]
const checksum = `SHA256SUMS-${version}.txt`
fs.writeFileSync(path.join('release', checksum), assets.map(name => `${hash(path.join('release', name), 'sha256')}  ${name}`).join('\n')+'\n')
// Upload everything to a draft first, then make the complete release visible atomically.
run('gh', ['release', 'create', tag, '--repo', repo, '--target', run('git', ['rev-parse', 'HEAD']), '--title', `CS Demo Hub ${version}`, '--notes-file', 'docs/RELEASE_NOTES.md', '--draft', ...assets.concat(checksum).map(name => path.join('release', name))])
console.log(run('gh', ['release', 'edit', tag, '--repo', repo, '--draft=false', '--latest']))
console.log(`Published https://github.com/${repo}/releases/tag/${tag}`)
