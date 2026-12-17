import { it, expect, afterEach } from 'vitest'
import { mkdtempSync, existsSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/main/db'
import { Library } from '../src/main/library'
import { inventory, prune, migrate, config } from '../src/main/studio/storage'
import { estimate, diagnose } from '../src/shared/production'
import { planCamera } from '../src/main/studio/camera'
import type { Asset } from '../src/main/studio/jobs'

const roots: string[] = [],
  dbs: Store[] = []
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'hub-210-'))
  roots.push(root)
  const db = new Store(join(root, 'hub.sqlite'))
  dbs.push(db)
  const directory = join(root, 'matches', '100-abcdefgh')
  mkdirSync(directory, { recursive: true })
  const files = ['a', 'b', 'c'].map((id) => ({ id, path: join(directory, id + '.dem'), bytes: 1 }))
  for (const f of files) writeFileSync(f.path, 'a')
  db.put('task', 'abcdefgh', {
    id: 'abcdefgh',
    matchId: 100,
    state: 'completed',
    directory,
    createdAt: 1,
    files,
  })
  db.put('studio', 'state', { projects: [] })
  return { root, files, db, directory, lib: new Library(db) }
}
afterEach(() => {
  for (const d of dbs.splice(0)) d.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
it('removes a whole series in one pass and leaves unrelated files alone', async () => {
  const { db, lib, directory } = fixture()
  writeFileSync(join(directory, 'notes.txt'), 'mine')
  expect(await lib.remove(['a', 'a', 'b', 'c'])).toEqual({ files: 3, records: 3, tasks: 1, bytes: 3 })
  expect(db.tasks).toEqual([])
  expect(readFileSync(join(directory, 'notes.txt'), 'utf8')).toBe('mine')
})
it('keeps favourites and protected originals during expiry', async () => {
  const { db, lib } = fixture()
  lib.favorite('c', true)
  expect(
    (
      await new Library(
        db,
        () => false,
        () => true,
      ).cleanup(15)
    ).files,
  ).toBe(0)
  expect((await new Library(db, (path) => path.endsWith('b.dem')).cleanup(15)).files).toBe(1)
  expect(db.tasks[0].files.map((f) => f.id)).toEqual(['b', 'c'])
})
it('repairs absent entries without unlinking files that reappeared', async () => {
  const { lib, files, db } = fixture()
  for (const f of files) rmSync(f.path)
  const ids = lib.missing().map((f) => f.id)
  writeFileSync(files[2].path, 'back')
  expect((await lib.remove(ids, 'missing')).bytes).toBe(0)
  expect(db.tasks[0].files.map((f) => f.id)).toEqual(['c'])
  expect(existsSync(files[2].path)).toBe(true)
})
it('counts bytes only for files that still exist', async () => {
  const { lib, files, db } = fixture()
  rmSync(files[1].path)
  expect(await lib.cleanup(15)).toEqual({ files: 2, records: 3, tasks: 1, bytes: 2 })
  expect(db.tasks.length).toBe(0)
})
it('retains the original database on a destination conflict, then verifies a retry', async () => {
  const { root, db } = fixture()
  const old = config(db, root),
    id = 'a'.repeat(64),
    dest = join(root, 'next')
  const asset = { id, source: join(root, 'external.dem'), index: join(root, 'assets', id + '.json') } as Asset
  mkdirSync(join(root, 'assets'))
  mkdirSync(join(dest, 'assets'), { recursive: true })
  db.put('studioAsset', id, asset)
  writeFileSync(asset.source, 'external')
  writeFileSync(asset.index, 'index')
  const conflict = join(dest, 'assets', id + '.json')
  writeFileSync(conflict, 'other')
  await expect(migrate(db, old, [asset], dest, 'assets', () => {})).rejects.toThrow(/冲突/)
  expect(config(db, root)).toEqual(old)
  expect(readFileSync(conflict, 'utf8')).toBe('other')
  rmSync(conflict)
  const result = await migrate(db, old, [asset], dest, 'assets', () => {})
  expect(result.updated[0].source).toBe(asset.source)
  expect(result.updated[0].index).toBe(conflict)
  expect(config(db, root).takes).toBe(root)
  expect(readFileSync(asset.index, 'utf8')).toBe('index')
})
it('limits cleanup to complete take folders and skips the shared Beta cache', async () => {
  const { root, db } = fixture()
  const c = config(db, root),
    folder = join(root, 'takes', 'd'.repeat(64))
  mkdirSync(folder, { recursive: true })
  for (const n of ['done', 'audio.wav', 'clip.mp4']) writeFileSync(join(folder, n), 'a')
  const other = join(folder, 'user.txt')
  writeFileSync(other, 'keep')
  expect((await inventory(db, c, [], false)).unused.length).toBe(0)
  rmSync(other)
  expect((await inventory(db, c, [], true)).unused.length).toBe(0)
  expect(await prune(await inventory(db, c, [], false))).toBe(3)
  expect(existsSync(folder)).toBe(false)
})
it('budgets extra high-frame-rate space and diagnoses disk failures', () => {
  const p: any = { edit: { clips: [{ ref: 'a', start: 0, end: 128, speed: 0.5 }] } }
  const assets: any = [{ rate: 64, highlights: [{ id: 'a' }] }]
  expect(estimate(p, assets, '1440p60', 'film', false).cache).toBeGreaterThan(
    estimate(p, assets, '1440p60', 'raw', false).cache,
  )
  expect(diagnose('ENOSPC')).toMatch(/存储/)
})
it('mirrors blocked lateral paths to the other shoulder', () => {
  const player = '12345678901234567'
  const analysis: any = {
    rate: 64,
    players: { [player]: {} },
    tracks: { [player]: Array.from({ length: 65 }, (_, i) => [i, 0, 0, 0, 0, 0, 100, 0, 0, 2]) },
  }
  const clip: any = { start: 0, end: 64, angle: 'side' },
    h: any = { player }
  expect(planCamera(analysis, h, clip).keys[0].y).toBeCloseTo(-planCamera(analysis, h, clip, true).keys[0].y)
})
