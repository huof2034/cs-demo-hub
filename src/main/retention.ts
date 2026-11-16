import type { DownloadTask } from '../shared/types'

export const DEFAULT_RETENTION_DAYS = 15
export const MAX_RETENTION_DAYS = 3650
const DAY = 86_400_000

/** 0 表示不自动清理；其余限制在 1–3650 天。 */
export function clampRetention(days: unknown): number {
  const value = Number(days)
  if (!Number.isFinite(value)) return DEFAULT_RETENTION_DAYS
  const integer = Math.trunc(value)
  if (integer <= 0) return 0
  return Math.min(MAX_RETENTION_DAYS, integer)
}

export function retentionCutoff(days: unknown, now = Date.now()): number | undefined {
  const value = clampRetention(days)
  return value ? now - value * DAY : undefined
}

/**
 * 找出可以自动清理的 Demo：只处理已完成任务、非收藏、且创建时间早于保留期。
 * 收藏 = 永久保存，即使超过保留期也不会被选中。
 */
export function expiredFileIds(tasks: DownloadTask[], days: unknown, now = Date.now()): string[] {
  const cutoff = retentionCutoff(days, now)
  if (cutoff === undefined) return []
  const ids: string[] = []
  for (const task of tasks) {
    if (task.state !== 'completed') continue
    for (const file of task.files ?? []) {
      if (file.favorite) continue
      const created = Number(file.createdAt ?? task.createdAt)
      if (Number.isFinite(created) && created < cutoff) ids.push(file.id)
    }
  }
  return ids
}

/** 距离自动清理还剩多少天（用于界面提示）；已收藏或不清理返回 undefined。 */
export function daysLeft(task: DownloadTask, createdAt: number | undefined, days: unknown, now = Date.now()): number | undefined {
  const value = clampRetention(days)
  if (!value) return undefined
  const created = Number(createdAt ?? task.createdAt)
  if (!Number.isFinite(created)) return undefined
  return Math.max(0, Math.ceil((created + value * DAY - now) / DAY))
}
