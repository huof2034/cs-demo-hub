import { describe, it, expect, vi } from 'vitest'
import { steamID, localPlayers, quarter, personalProject } from '../src/shared/players'
import type { DemoAsset, EditProject } from '../src/shared/studio'
import { playerHistory, profiles, searchPros } from '../src/main/players'
const id = '76561198012345678',
  other = '76561198012345679'
const now = Date.parse('2026-12-17T04:00:00Z'),
  from = Date.parse('2026-09-16T16:00:00Z')
function demo(asset: string, name: string, player = id, date?: number): DemoAsset {
  return {
    id: asset,
    date,
    players: { [player]: { id: player, name } },
    rate: 64,
    highlights: [
      {
        id: asset + '-1',
        asset,
        player,
        round: 1,
        start: 120,
        end: 540,
        first: 300,
        last: 380,
        label: '3K',
        score: 90,
      },
    ],
  } as unknown as DemoAsset
}
const local = [
  demo('a', 'NiKo'),
  demo('b', 'Renamed', id, from),
  demo('c', 'niko', other),
  demo('d', 'NiKo', id, from - 1),
]
const project = () => ({ edit: { clips: [] } }) as unknown as EditProject
describe('Player cuts', () => {
  it('preserves 64-bit IDs without Number conversion', () => {
    expect(steamID(id)).toBe(id)
    expect(steamID('https://steamcommunity.com/profiles/' + id + '/?l=schinese')).toBe(id)
    expect(steamID('https://bad.invalid/profiles/' + id)).toBeUndefined()
  })
  it('uses rolling calendar months with end of month clipping in UTC+8', () => {
    expect(quarter(now).from).toBe(from)
    expect(quarter(Date.parse('2024-05-31T00:00Z')).start).toBe('2024-02-29')
  })
  it('keeps namesakes separate and combines aliases by id', () => {
    const r = localPlayers(local, 'niK', now)
    expect(r.map((x) => x.id)).toEqual([id, other])
    expect(r[0].assets.map((x) => x.id)).toEqual(['a', 'b'])
    expect(localPlayers(local, 'nko', now)).toHaveLength(2)
  })
  it('rejects mixing a different identity or an expired match', () => {
    for (const bad of ['c', 'd'])
      expect(() => personalProject(project(), local, id, ['a', bad], 75, now)).toThrow()
  })
  it('only assembles selected assets', () => {
    const p = personalProject(project(), local, id, ['a'], 75, now)
    expect(p.edit.clips.map((c) => c.ref)).toEqual(['a-1'])
  })
  it('does not search Steam IDs on HLTV', async () => {
    const fetchText = vi.fn()
    await expect(searchPros({ fetchText }, id)).rejects.toThrow()
    expect(fetchText).not.toHaveBeenCalled()
  })
  it('preserves HLTV namesakes and removes duplicate profiles', () => {
    const p = profiles(
      JSON.stringify([
        {
          players: [
            { id: 1, nickName: 'Foo' },
            { id: 1, nickName: 'Foo' },
            { id: 2, nickName: 'Foo' },
          ],
        },
      ]),
    )
    expect(p.map((x) => x.id)).toEqual([1, 2])
  })
  it('filters match dates locally and follows pagination', async () => {
    const row = (i: number, date: number) =>
      '<div class="result-con" data-unix="' +
      date +
      '"><a href="/matches/' +
      i +
      '/xx"><span class="team">A</span><span class="team">B</span><span class="result-score">2 - 0</span></a></div>'
    const read = vi
      .fn()
      .mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => row(i + 1, from + i)).join(''))
      .mockResolvedValueOnce(row(101, from - 1) + row(102, now + 1) + row(103, now))
    const matches = await playerHistory({ read }, 3741, now)
    expect(matches).toHaveLength(101)
    expect(matches[0].id).toEqual(103)
    expect(read.mock.calls[1][0]).toContain('offset=100')
  })
})
