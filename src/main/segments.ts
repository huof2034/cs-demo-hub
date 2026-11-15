import type { DownloadSegment } from '../shared/types'

/** 小于此值时单连接更划算：探测和多请求的固定开销不值得。 */
export const MIN_SEGMENTED_BYTES = 4 * 1024 ** 2
export const DEFAULT_CONNECTIONS = 4
export const MAX_CONNECTIONS = 8

/** 并发连接数：默认 4，可用 CS_DEMO_DOWNLOAD_CONNECTIONS 覆盖（1–8，1 表示强制单连接）。 */
export function downloadConnections(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.CS_DEMO_DOWNLOAD_CONNECTIONS)
  const value = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_CONNECTIONS
  return Math.min(MAX_CONNECTIONS, Math.max(1, value))
}

/** 把文件切成连续区间；每段至少 1 MiB，避免大文件被切成过多小请求。 */
export function splitSegments(total: number, connections: number): DownloadSegment[] {
  if (!Number.isFinite(total) || total <= 0) return []
  const count = Math.max(1, Math.min(connections, Math.ceil(total / (1024 ** 2))))
  const size = Math.ceil(total / count)
  const segments: DownloadSegment[] = []
  for (let start = 0; start < total; start += size) segments.push({ start, end: Math.min(total, start + size) - 1, done: 0 })
  return segments
}

/** 校验续传记录是否仍覆盖整个文件且没有越界；进程崩溃后不会被不可信的进度带偏。 */
export function validSegments(segments: DownloadSegment[] | undefined, total: number): boolean {
  if (!segments?.length || total <= 0) return false
  let expected = 0
  for (const segment of segments) {
    if (segment.start !== expected || segment.end < segment.start || segment.end >= total) return false
    const length = segment.end - segment.start + 1
    if (!Number.isInteger(segment.done) || segment.done < 0 || segment.done > length) return false
    expected = segment.end + 1
  }
  return expected === total
}
