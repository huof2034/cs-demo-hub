import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  compareComponentVersions,
  parseComponentVersion,
  validateComponentManifest,
} from '../src/shared/component-channel'
import { installedVersions } from '../src/main/studio/components'
import manifest from '../src/shared/component-manifest.json'

const bundles = [
  {
    name: 'hlae',
    file: 'hlae_2_194_0.zip',
    url: 'https://github.com/advancedfx/advancedfx/releases/download/v2.194.0/hlae_2_194_0.zip',
    sha256: '82c3d4649ffcf9de93e1bc266061299280489ff465f9f2e6a38ac1877386eda1',
  },
  {
    name: 'ff',
    file: 'ffmpeg-9.1-essentials_build.zip',
    url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip',
    sha256: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
  },
]

describe('recording component versions', () => {
  it('parses and compares HLAE and FFmpeg parts', () => {
    expect(parseComponentVersion('HLAE-2.194.0-FFmpeg-9.1')).toEqual({ hlae: [2, 194, 0], ffmpeg: [9, 1] })
    expect(parseComponentVersion('HLAE-2.193.2-FFmpeg-9.1')).toBeDefined()
    expect(parseComponentVersion('hlae-2.194.0-ffmpeg-9.1')).toBeUndefined()
    expect(compareComponentVersions('HLAE-2.194.0-FFmpeg-9.1', 'HLAE-2.193.2-FFmpeg-9.1')).toBe(1)
    expect(compareComponentVersions('HLAE-2.194.0-FFmpeg-9.1', 'HLAE-2.194.0-FFmpeg-9.1')).toBe(0)
    expect(compareComponentVersions('HLAE-2.194.0-FFmpeg-9.2', 'HLAE-2.194.0-FFmpeg-9.1')).toBe(1)
    expect(compareComponentVersions('HLAE-2.194-FFmpeg-9.1.0', 'HLAE-2.194.0-FFmpeg-9.1')).toBe(0)
  })

  it('rejects unparseable version labels', () => {
    expect(() => compareComponentVersions('HLAE-2.194.0', 'HLAE-2.194.0-FFmpeg-9.1')).toThrow()
  })

  it('validates the current bundled manifest and a remote manifest', () => {
    expect(validateComponentManifest(manifest)).toEqual(manifest)
    const remote = validateComponentManifest({ version: 'HLAE-2.195.0-FFmpeg-9.1', bundles })
    expect(remote.version).toBe('HLAE-2.195.0-FFmpeg-9.1')
    expect(remote.bundles.map((bundle) => bundle.name)).toEqual(['hlae', 'ff'])
  })

  it('discovers complete installed component versions in ascending order', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'csdh-components-'))
    const make = (version: string, complete: boolean) => {
      const root = path.join(base, version)
      for (const file of [
        'hlae/HLAE.exe',
        'hlae/x64/AfxHookSource2.dll',
        'hlae/ffmpeg/bin/ffmpeg.exe',
        'ff/ffmpeg.exe',
        'ff/ffprobe.exe',
      ]) {
        if (!complete && file === 'ff/ffprobe.exe') continue
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        fs.writeFileSync(path.join(root, file), 'test')
      }
    }
    try {
      make('HLAE-2.194.0-FFmpeg-9.1', true)
      make('HLAE-2.193.2-FFmpeg-9.1', true)
      make('HLAE-2.195.0-FFmpeg-9.1', false)
      make('unrelated', true)
      expect(installedVersions(base).map((entry) => entry.version)).toEqual([
        'HLAE-2.193.2-FFmpeg-9.1',
        'HLAE-2.194.0-FFmpeg-9.1',
      ])
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  })

  it('rejects malformed or incomplete remote manifests', () => {
    expect(() => validateComponentManifest({ version: 'nope', bundles })).toThrow()
    expect(() => validateComponentManifest({ version: 'HLAE-2.195.0-FFmpeg-9.1', bundles: bundles.slice(0, 1) })).toThrow()
    expect(() =>
      validateComponentManifest({
        version: 'HLAE-2.195.0-FFmpeg-9.1',
        bundles: [{ ...bundles[0], file: '../hlae.zip' }, bundles[1]],
      }),
    ).toThrow()
    expect(() =>
      validateComponentManifest({
        version: 'HLAE-2.195.0-FFmpeg-9.1',
        bundles: [{ ...bundles[0], url: 'ftp://example.com/hlae.zip' }, bundles[1]],
      }),
    ).toThrow()
    expect(() =>
      validateComponentManifest({
        version: 'HLAE-2.195.0-FFmpeg-9.1',
        bundles: [{ ...bundles[0], sha256: 'not-a-hash' }, bundles[1]],
      }),
    ).toThrow()
  })
})
