export type ComponentBundle = {
  name: 'hlae' | 'ff'
  file: string
  url: string
  sha256: string
}

export type ComponentManifest = {
  version: string
  bundles: ComponentBundle[]
}

const versionPattern = /^HLAE-(\d+(?:\.\d+)+)-FFmpeg-(\d+(?:\.\d+)+)$/

export function parseComponentVersion(version: string): { hlae: number[]; ffmpeg: number[] } | undefined {
  const match = versionPattern.exec(version)
  if (!match) return undefined
  return {
    hlae: match[1].split('.').map(Number),
    ffmpeg: match[2].split('.').map(Number),
  }
}

function compareParts(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

export function compareComponentVersions(a: string, b: string) {
  const va = parseComponentVersion(a)
  const vb = parseComponentVersion(b)
  if (!va || !vb) throw Error('录制组件版本格式无效')
  return compareParts(va.hlae, vb.hlae) || compareParts(va.ffmpeg, vb.ffmpeg)
}

export function validateComponentManifest(value: unknown): ComponentManifest {
  if (!value || typeof value !== 'object') throw Error('录制组件更新清单格式无效')
  const raw = value as { version?: unknown; bundles?: unknown }
  if (typeof raw.version !== 'string' || !parseComponentVersion(raw.version))
    throw Error('录制组件更新清单版本无效')
  if (!Array.isArray(raw.bundles)) throw Error('录制组件更新清单缺少文件列表')
  const names = new Set<string>()
  const bundles = raw.bundles.map((item): ComponentBundle => {
    if (!item || typeof item !== 'object') throw Error('录制组件更新清单中的文件项无效')
    const bundle = item as Record<string, unknown>
    const name = bundle.name
    if (name !== 'hlae' && name !== 'ff') throw Error('录制组件更新清单包含未知组件')
    if (names.has(name)) throw Error('录制组件更新清单包含重复组件')
    names.add(name)
    const file = bundle.file
    if (typeof file !== 'string' || !/^[^\\/]+\.zip$/i.test(file) || file.includes('..'))
      throw Error('录制组件更新清单中的文件名无效')
    const url = bundle.url
    if (typeof url !== 'string') throw Error('录制组件更新清单中的下载地址无效')
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw Error('录制组件更新清单中的下载地址无效')
    }
    if (!['https:', 'http:'].includes(parsed.protocol)) throw Error('录制组件更新清单中的下载地址协议无效')
    const sha256 = bundle.sha256
    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256))
      throw Error('录制组件更新清单中的校验值无效')
    return { name, file, url, sha256: sha256.toLowerCase() }
  })
  if (!names.has('hlae') || !names.has('ff') || bundles.length !== 2)
    throw Error('录制组件更新清单必须同时包含 HLAE 和 FFmpeg')
  return { version: raw.version, bundles }
}
