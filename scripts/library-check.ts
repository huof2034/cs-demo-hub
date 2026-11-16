import { app } from 'electron'
import { existsSync, writeFileSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../src/main/db'
import { Library, isOwnedTask } from '../src/main/library'
import { expiredFileIds } from '../src/main/retention'
import type { DownloadTask } from '../src/shared/types'

const DAY = 86_400_000
const now = Date.now()
app.setPath('userData', resolve('.test-data/library-check-profile'))
const root = resolve('.test-data/library-check')

const makeTask = (id: string, createdAt: number, files: Array<{ name: string; bytes: number; createdAt?: number; favorite?: boolean }>): DownloadTask => {
  const dir = join(root, 'matches', `123-${id.slice(0, 8)}`, 'demos')
  const task: DownloadTask = { id, matchId: 123, matchLabel: 'FURIA vs Falcons', source: { name: 'HLTV', url: 'https://example' }, directory: join(root, 'matches', `123-${id.slice(0, 8)}`), state: 'completed', bytes: 0, total: 0, speed: 0, createdAt, files: [] }
  task.files = files.map((file, index) => ({ id: `${id}-${index}`, taskId: id, matchId: 123, name: file.name, path: join(dir, file.name), map: 'ancient', bytes: file.bytes, createdAt: file.createdAt, favorite: file.favorite }))
  return task
}

app.whenReady().then(async () => {
  await rm(root, { recursive: true, force: true }); await mkdir(root, { recursive: true })
  let db: Store | undefined
  try {
  db = new Store(join(root, 'hub.sqlite'))
  const library = new Library(db)
  const old = makeTask('aaaaaaaa-1111-2222-3333-444444444444', now - 40 * DAY, [
    { name: 'old.dem', bytes: 1000, createdAt: now - 40 * DAY },
    { name: 'pinned.dem', bytes: 2000, createdAt: now - 40 * DAY, favorite: true },
  ])
  const fresh = makeTask('bbbbbbbb-1111-2222-3333-444444444444', now - 2 * DAY, [{ name: 'fresh.dem', bytes: 3000, createdAt: now - 2 * DAY }])
  for (const task of [old, fresh]) {
    db.put('task', task.id, task)
    for (const file of task.files) { await mkdir(join(task.directory, 'demos'), { recursive: true }); writeFileSync(file.path, `demo-${file.name}`) }
  }
  assert.equal(isOwnedTask(old), true)
  assert.equal(isOwnedTask({ ...old, directory: join(root, 'user-folder') }), false)

  // 保留期只挑选过期且未收藏的 Demo
  assert.deepEqual(expiredFileIds(db.tasks, 15, now).sort(), [old.files[0].id])
  const cleaned = await library.cleanup(15, now)
  assert.equal(cleaned.files, 1)
  assert.equal(existsSync(old.files[0].path), false, 'expired demo must be removed')
  assert.equal(existsSync(old.files[1].path), true, 'favorite demo must survive cleanup')
  assert.equal(existsSync(fresh.files[0].path), true, 'fresh demo must survive cleanup')
  assert.equal(db.get<DownloadTask>('task', old.id)?.files.length, 1)
  console.log('LIBRARY_CLEANUP_PASS: only expired non-favorite demos removed')

  // 收藏 = 永久保存；取消收藏后重新进入清理范围
  library.favorite(old.files[1].id, false)
  const afterUnpin = await library.cleanup(15, now)
  assert.equal(afterUnpin.files, 1)
  assert.equal(existsSync(old.files[1].path), false)
  assert.equal(db.get('task', old.id), undefined, 'empty task record should be removed with its directory')
  assert.equal(existsSync(old.directory), false, 'empty task directory should be removed')
  console.log('LIBRARY_FAVORITE_PASS: unfavorited demo expired, empty task and directory cleaned')

  // 手动删除选中：部分删除保留任务，越界路径拒绝
  fresh.files.push({ ...fresh.files[0], id: 'copy', name: 'copy.dem', path: join(fresh.directory, 'demos', 'copy.dem') })
  writeFileSync(fresh.files[1].path, 'copy')
  db.put('task', fresh.id, fresh)
  const partial = await library.remove([fresh.files[0].id])
  assert.equal(partial.files, 1)
  assert.equal(existsSync(fresh.files[0].path), false)
  assert.equal(existsSync(fresh.files[1].path), true)
  assert.equal(db.get<DownloadTask>('task', fresh.id)?.files.length, 1)
  assert.equal((await library.remove(['missing-file-id'])).files, 0)
  const foreign = { ...fresh, directory: join(root, 'outer'), files: [{ ...fresh.files[1], path: join(root, 'outer', 'x.dem') }] }
  db.put('task', foreign.id, foreign)
  await assert.rejects(() => library.remove([foreign.files[0].id]), /目录归属|不在任务目录/)
  console.log('LIBRARY_DELETE_PASS: multi-delete keeps remaining files, foreign paths rejected')

  // 数据库结构与现有用户库保持兼容（documents 表，kind=task）
  const raw = new DatabaseSync(join(root, 'hub.sqlite'), { readOnly: true })
  assert.ok(raw.prepare("select count(*) n from documents where kind='task'").get())
  raw.close()
  console.log('LIBRARY_CHECK_PASS')
  } finally {
    try { db?.close() } catch {}
    await rm(root, { recursive: true, force: true })
    await rm(resolve('.test-data/library-check-profile'), { recursive: true, force: true })
  }
}).then(() => { app.exit(0) }).catch(error => { console.error(error); app.exit(1) })
