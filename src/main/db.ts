import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DownloadTask, EventInfo, Match, RefreshInfo, Settings } from '../shared/types'

export class Store {
  private db: DatabaseSync
  constructor(file: string) {
    mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS documents (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,id)); PRAGMA user_version=1;')
  }
  transaction(fn: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try { fn(); this.db.exec('COMMIT') }
    catch (err) { this.db.exec('ROLLBACK'); throw err }
  }
  get<T>(kind: string, id: string | number): T | undefined {
    const row = this.db.prepare('SELECT value FROM documents WHERE kind=? AND id=?').get(kind, String(id))
    return row ? JSON.parse(String(row.value)) as T : undefined
  }
  all<T>(kind: string): T[] { return this.db.prepare('SELECT value FROM documents WHERE kind=?').all(kind).map(r => JSON.parse(String(r.value)) as T) }
  put(kind: string, id: string | number, value: unknown): void { this.db.prepare('INSERT INTO documents(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value').run(kind, String(id), JSON.stringify(value)) }
  remove(kind: string, id: string | number): void { this.db.prepare('DELETE FROM documents WHERE kind=? AND id=?').run(kind, String(id)) }
  get settings(): Settings { return this.get<Settings>('settings', 'main') ?? { libraryDir: '', steamPath: '', gamePath: '', browserPath: '', followedTeams: [] } }
  set settings(s: Settings) { this.put('settings', 'main', s) }
  match(id: number): Match | undefined { return this.get<Match>('match', id) }
  saveMatch(m: Match): Match {
    const old = this.match(m.id)
    const merged = old ? { ...old, ...m, team1: m.team1.id ? m.team1 : old.team1.id ? old.team1 : m.team1, team2: m.team2.id ? m.team2 : old.team2.id ? old.team2 : m.team2, event: { ...old.event, ...m.event, id: m.event.id ?? old.event.id }, followedTeamIds: [...new Set([...old.followedTeamIds, ...m.followedTeamIds])], ...(m.detailAt ? {} : { demoStatus: old.demoStatus, maps: old.maps, demos: old.demos, detailAt: old.detailAt }) } : m
    this.put('match', m.id, merged)
    return merged
  }
  get recent(): Match[] { const cutoff = Date.now() - 168 * 3600_000; return this.all<Match>('match').filter(m => m.date >= cutoff && m.date <= Date.now()).sort((a, b) => b.date - a.date) }
  get tasks(): DownloadTask[] { return this.all<DownloadTask>('task').sort((a, b) => b.createdAt - a.createdAt) }
  get events(): EventInfo[] { return this.all<EventInfo>('event') }
  get refresh(): RefreshInfo { return this.get<RefreshInfo>('refresh', 'recent') ?? { complete: false } }
  close(): void { this.db.close() }
}
