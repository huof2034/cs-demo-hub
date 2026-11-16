import { describe, expect, it } from 'vitest'
import { eventIndex, matchScore, rank, teamIndex } from '../src/main/suggest'
import { clampRetention, daysLeft, DEFAULT_RETENTION_DAYS, expiredFileIds, retentionCutoff } from '../src/main/retention'
import type { DownloadTask, Match } from '../src/shared/types'

const DAY = 86_400_000
const now = Date.UTC(2026, 10, 15, 12)
const file = (id: string, createdAt?: number, favorite = false) => ({ id, taskId: 't', matchId: 1, name: `${id}.dem`, path: `D:\\demo\\${id}.dem`, bytes: 100, createdAt, favorite })
const task = (id: string, createdAt: number, files: ReturnType<typeof file>[], state: DownloadTask['state'] = 'completed'): DownloadTask => ({ id, matchId: 1, matchLabel: 'A vs B', source: { name: 'HLTV', url: 'https://x' }, directory: `D:\\demo\\matches\\1-${id.slice(0, 8)}`, state, bytes: 100, total: 100, speed: 0, createdAt, files })

describe('search suggestions', () => {
  it('scores exact, prefix, word-start and substring matches in that order', () => {
    expect(matchScore('Falcons', 'falcons')).toBe(0)
    expect(matchScore('Falcons', 'FAL')).toBe(1)
    expect(matchScore('BLAST Rivals 2026', 'rivals')).toBe(2)
    expect(matchScore('BLAST Rivals 2026', 'vals')).toBe(3)
    expect(matchScore('Falcons', 'zzz')).toBe(-1)
    expect(matchScore('Falcons', '  ')).toBe(-1)
  })
  it('ranks short prefix matches first and respects the limit', () => {
    const items = [{ id: 1, name: 'Team Falcons' }, { id: 2, name: 'Falcons' }, { id: 3, name: 'FaZe' }, { id: 4, name: 'Falcons Academy' }]
    expect(rank(items, 'falc').map(item => item.id)).toEqual([2, 4, 1])
    expect(rank(items, 'fa', 2)).toHaveLength(2)
    expect(rank(items, '')).toEqual([])
  })
  it('builds a deduplicated team index from matches and followed teams, keeping logos', () => {
    const match = { team1: { id: 11283, name: 'Falcons' }, team2: { id: 8297, name: 'FURIA' } } as Match
    const index = teamIndex([match, match], [{ id: 11283, name: 'Falcons', logo: 'https://logo' }])
    expect(index).toHaveLength(2)
    expect(index.find(item => item.id === 11283)?.logo).toBe('https://logo')
    expect(rank(index, 'fur').map(item => item.name)).toEqual(['FURIA'])
  })
  it('builds an event index from cached events and match metadata', () => {
    const index = eventIndex([{ event: { id: 8245, name: 'IEM Beijing 2026' } } as Match], [{ id: 8251, name: 'BLAST Rivals 2026 Season 2', status: 'past' }])
    expect(index.map(item => item.id).sort()).toEqual([8245, 8251])
    expect(rank(index, 'blast').map(item => item.id)).toEqual([8251])
  })
})

describe('demo retention', () => {
  it('clamps retention days with a 15 day default and 0 meaning never', () => {
    expect(clampRetention(undefined)).toBe(DEFAULT_RETENTION_DAYS)
    expect(clampRetention(0)).toBe(0)
    expect(clampRetention(-3)).toBe(0)
    expect(clampRetention(3.9)).toBe(3)
    expect(clampRetention(99999)).toBe(3650)
    expect(retentionCutoff(0)).toBeUndefined()
    expect(retentionCutoff(15, now)).toBe(now - 15 * DAY)
  })
  it('selects only expired non-favorite files from completed tasks', () => {
    const tasks = [
      task('aaaaaaaa-1', now - 20 * DAY, [file('old', now - 20 * DAY), file('pinned', now - 20 * DAY, true)]),
      task('bbbbbbbb-2', now - 2 * DAY, [file('fresh', now - 2 * DAY)]),
      task('cccccccc-3', now - 30 * DAY, [file('active', now - 30 * DAY)], 'downloading'),
      task('dddddddd-4', now - 30 * DAY, [{ ...file('legacy', 0), createdAt: undefined }]),
    ]
    expect(expiredFileIds(tasks, 15, now).sort()).toEqual(['legacy', 'old'])
    expect(expiredFileIds(tasks, 0, now)).toEqual([])
    expect(expiredFileIds(tasks, 365, now)).toEqual([])
  })
  it('reports days left for the library hint', () => {
    const t = task('aaaaaaaa-1', now, [])
    expect(daysLeft(t, now - 10 * DAY, 15, now)).toBe(5)
    expect(daysLeft(t, now - 20 * DAY, 15, now)).toBe(0)
    expect(daysLeft(t, now - 20 * DAY, 0, now)).toBeUndefined()
  })
})
