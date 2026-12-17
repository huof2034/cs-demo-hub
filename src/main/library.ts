import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { isWithin } from './archive'
import type { Store } from './db'
import { expiredFileIds } from './retention'
import type { DemoFile, DownloadTask } from '../shared/types'

export interface RemovalResult { files: number; tasks: number; bytes: number }

/** 任务目录必须是本软件创建的 `matches/<比赛ID>-<任务ID前8位>`，防止误删用户目录。 */
export function isOwnedTask(task: DownloadTask): boolean {
  const expected = `${task.matchId}-${task.id.slice(0, 8)}`
  return task.directory.endsWith(`\\matches\\${expected}`) || task.directory.endsWith(`/matches/${expected}`)
}

export class Library {
  constructor(private db: Store, private protectedFile:(path:string)=>boolean=()=>false) {}
  private save(task: DownloadTask): void { this.db.put('task', task.id, task); }
  locate(fileId: string): { task: DownloadTask; file: DemoFile } | undefined {
    for (const task of this.db.tasks) { const file = (task.files ?? []).find(f => f.id === fileId); if (file) return { task, file } }
    return undefined
  }
  favorite(fileId: string, favorite: boolean): DownloadTask {
    const found = this.locate(fileId); if (!found) throw new Error('Demo 文件不存在，请刷新后重试')
    found.file.favorite = favorite
    found.file.createdAt = found.file.createdAt ?? found.task.createdAt
    this.save(found.task)
    return found.task
  }
  /** 只删除任务目录内的文件；文件删空后连同任务记录与空目录一起清理。 */
  async remove(ids: string[]): Promise<RemovalResult> {
    const result: RemovalResult = { files: 0, tasks: 0, bytes: 0 }
    const changed = new Map<string, DownloadTask>()
    for (const id of new Set(ids)) {
      const found = this.locate(id); if (!found || this.protectedFile(found.file.path)) continue
      const task = found.task
      if (!isOwnedTask(task)) throw new Error('无法确认目录归属，未删除文件')
      if (!isWithin(task.directory, found.file.path)) throw new Error('文件不在任务目录内，未删除')
      if (existsSync(found.file.path)) await rm(found.file.path, { force: true })
      result.files += 1; result.bytes += Number(found.file.bytes) || 0
      task.files = (task.files ?? []).filter(file => file.id !== id)
      changed.set(task.id, task)
    }
    for (const task of changed.values()) {
      if ((task.files ?? []).length === 0) {
        await rm(task.directory, { recursive: true, force: true })
        this.db.remove('task', task.id); result.tasks += 1
      } else this.save(task)
    }
    return result
  }
  /** 按保留期清理过期 Demo；收藏项不参与选择。 */
  async cleanup(days: unknown, now = Date.now()): Promise<RemovalResult> {
    const ids = expiredFileIds(this.db.tasks, days, now)
    return ids.length ? this.remove(ids) : { files: 0, tasks: 0, bytes: 0 }
  }
}
