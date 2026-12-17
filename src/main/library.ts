import { existsSync } from 'node:fs'
import { unlink, rmdir, realpath } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isWithin } from './archive'
import type { Store } from './db'
import { expiredFileIds } from './retention'
import type { DemoFile, DownloadTask } from '../shared/types'

export interface RemovalResult {
  files: number
  records: number
  tasks: number
  bytes: number
}

/** 任务目录必须是本软件创建的 `matches/<比赛ID>-<任务ID前8位>`，防止误删用户目录。 */
export function isOwnedTask(task: DownloadTask): boolean {
  const expected = `${task.matchId}-${task.id.slice(0, 8)}`
  return task.directory.endsWith(`\\matches\\${expected}`) || task.directory.endsWith(`/matches/${expected}`)
}

export class Library {
  constructor(
    private db: Store,
    private protectedFile: (path: string) => boolean = () => false,
    private keepMatch: (id: number) => boolean = () => false,
  ) {}
  private save(task: DownloadTask): void {
    this.db.put('task', task.id, task)
  }
  locate(fileId: string): { task: DownloadTask; file: DemoFile } | undefined {
    for (const task of this.db.tasks) {
      const file = (task.files ?? []).find((f) => f.id === fileId)
      if (file) return { task, file }
    }
    return undefined
  }
  favorite(fileId: string, favorite: boolean): DownloadTask {
    const found = this.locate(fileId)
    if (!found) throw new Error('Demo 文件不存在，请刷新后重试')
    found.file.favorite = favorite
    found.file.createdAt = found.file.createdAt ?? found.task.createdAt
    this.save(found.task)
    return found.task
  }

  // Never recurse into a task directory. Other files may have been added by the user.
  private removing = false
  missing() {
    return this.db.tasks
      .filter((t) => t.state === 'completed' && existsSync(dirname(t.directory)))
      .flatMap((t) => t.files.filter((f) => !existsSync(f.path) && !this.protectedFile(f.path)))
  }
  async remove(ids: string[], mode: 'manual' | 'expired' | 'missing' = 'manual'): Promise<RemovalResult> {
    if (this.removing) throw Error('本地库正在清理，请稍后再试')
    this.removing = true
    const result = { files: 0, records: 0, tasks: 0, bytes: 0 }
    try {
      const selected = new Set(ids)
      for (const task of this.db.tasks) {
        const files = task.files.filter((f) => selected.has(f.id))
        if (!files.length || task.state !== 'completed') continue
        if (!isOwnedTask(task)) throw Error('无法确认目录归属，未删除文件')
        const removed = new Set<string>()
        try {
          for (const f of files) {
            if (!isWithin(task.directory, f.path)) throw Error('文件不在任务目录内，未删除')
            if (this.protectedFile(f.path)) continue
            if (mode === 'missing') {
              if (existsSync(dirname(task.directory)) && !existsSync(f.path)) removed.add(f.id)
              continue
            }
            try {
              const parent = await realpath(dirname(f.path))
              if (parent.toLowerCase() !== dirname(f.path).toLowerCase())
                throw Error('路径经过链接，未删除文件')
              if (this.protectedFile(f.path)) continue
              if (mode === 'expired' && this.locate(f.id)?.file.favorite) continue
              await unlink(f.path)
              result.files++
              result.bytes += Number(f.bytes) || 0
            } catch (e: any) {
              if (e.code !== 'ENOENT') throw e
              if (mode === 'expired' && !existsSync(dirname(task.directory))) continue
            }
            removed.add(f.id)
          }
        } finally {
          // Re-read to preserve concurrent changes to favourites and commit all successful removals together.
          const current = this.db.get<DownloadTask>('task', task.id)
          if (current && removed.size) {
            result.records += removed.size
            current.files = current.files.filter((f) => !removed.has(f.id))
            if (current.files.length) this.save(current)
            else {
              this.db.remove('task', current.id)
              result.tasks++
              if (mode !== 'missing') {
                for (const dir of new Set([...files.map((f) => dirname(f.path)), task.directory])) {
                  if (dir === task.directory || isWithin(task.directory, dir))
                    await rmdir(dir).catch(() => {})
                }
              }
            }
          }
        }
      }
      return result
    } finally {
      this.removing = false
    }
  }
  /** 按保留期清理过期 Demo；收藏项不参与选择。 */
  async cleanup(days: unknown, now = Date.now()): Promise<RemovalResult> {
    const ids = expiredFileIds(
      this.db.tasks.filter((t) => !this.keepMatch(t.matchId)),
      days,
      now,
    )
    return ids.length ? this.remove(ids, 'expired') : { files: 0, records: 0, tasks: 0, bytes: 0 }
  }
}
