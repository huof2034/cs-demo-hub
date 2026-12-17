import { describe, it, expect } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { scoreDemo, assemble, makeClip, type Analysis, type AIProfile, type Edit } from '../src/shared/studio'
import { context, convert, decision, endpoint, remote, sanitize, validate } from '../src/main/ai/director'
const first = '76561198000123456'
const sample = {
  rate: 64,
  map: 'de_mirage',
  end: 9900,
  rounds: [{ from: 64, number: 1, t: 2, ct: 12, to: 4000, winner: 2 }],
  players: { [first]: { name: 'Private', id: first, slot: 7 } },
  tracks: {
    [first]: [[70, 0, 0, 0, 0, 0, 0, 0, 2]],
    a: [[70, 0, 0, 0, 0, 0, 0, 0, 2]],
    b: [[70, 0, 0, 0, 0, 0, 0, 0, 3]],
    c: [[70, 0, 0, 0, 0, 0, 0, 0, 3]],
  },
  events: [
    { id: 'b', victim: 'a', tick: 260, kind: 'kill', team: 3, victimTeam: 2 },
    ...[900, 980].map((tick, i) => ({
      tick,
      kind: 'kill',
      id: first,
      slot: 7,
      victim: i ? 'b' : 'c',
      team: 2,
      victimTeam: 3,
      hs: true,
      hp: 10,
      weapon: 'AK',
    })),
  ],
} as unknown as Analysis
const hs = scoreDemo(sample, 'abc')
const assets = [{ ...sample, id: 'abc', highlights: hs, name: 'demo' }]
const edit: Edit = { clips: hs.map(makeClip), offset: 0, game: 1, music: 0.45, grade: true }
describe('Studio decisions', () => {
  it('cuts downtime between separated kills', () => {
    const h = { ...hs[0], label: '3K', hits: [900, 980, 3100] }
    const clips = assemble([h], assets, 75)
    expect(clips.length).toBe(2)
    expect(clips[0].end).toBeLessThan(clips[1].start)
    expect(clips[1].start).toBeLessThan(3100)
  })
  it('keeps clutch buildup and end', () => {
    expect(hs[0].label).toContain('1v2')
    expect(hs[0].start).toBe(64)
    expect(hs[0].end).toBeGreaterThan(4000)
    expect(hs[0].score).toBeGreaterThan(80)
  })
  it('requires a won clutch', () =>
    expect(
      scoreDemo({ ...sample, rounds: [{ ...sample.rounds[0], winner: 3 }] }, 'a')[0].label,
    ).not.toContain('1v2'))
  it('ignores events outside the round', () =>
    expect(scoreDemo({ ...sample, events: sample.events.map((e) => ({ ...e, tick: 1 })) }, 'a')).toEqual([]))
  it('restricts POV selection', () => expect(scoreDemo({ ...sample, pov: true, slot: 3 }, 'a')).toEqual([]))
  it('rejects unknown / invalid clips', () => {
    for (const patch of [
      { ref: 'no' },
      { start: -1 },
      { speed: 0 },
      { speed: Infinity },
      { angle: 'custom' },
      { keys: [{ x: 3 }] },
    ])
      expect(() => validate({ ...edit, clips: [{ ...edit.clips[0], ...patch }] }, hs)).toThrow()
  })
  it('prevents duplicate cuts', () => expect(assemble([...hs, ...hs], assets, 180)).toHaveLength(1))
  it('removes SteamID, local paths and player names', () => {
    const text = sanitize(first + ' Private D:\\demo\\secret.dem', ['Private'])
    expect(text).not.toMatch(/Private|76561|secret/)
  })
  it('never sends raw identities in context', () => {
    const ctx = context({ edit, target: 60, assets: ['abc'] } as any, assets, hs, 'Private')
    expect(ctx).not.toMatch(/Private|76561|abc/)
  })
  it('converts seconds to ticks and blocks unknown candidates', () => {
    const d = decision.parse({
      ...edit,
      cuts: [{ i: 0, start: 1, end: 5, angle: 'pov', speed: 1 }],
      reason: 'cut',
    })
    expect(convert(d, hs, assets, edit).clips[0].start).toBe(128)
    d.cuts[0].i = 100
    expect(() => convert(d, hs, assets, edit)).toThrow()
  })
  it('restricts insecure and credentialled endpoints', () => {
    for (const url of [
      'http://remote.test',
      'https://example.com/?key=secret',
      'file:///x',
      'https://key@provider.test',
    ])
      expect(() => endpoint({ url } as any)).toThrow()
  })
  for (const protocol of ['chat', 'responses'] as const)
    it('uses ' + protocol + ' on loopback without a real key', async () => {
      let count = 0,
        body: any,
        url = ''
      const server = createServer(async (req, res) => {
        url = req.url!
        count++
        let s = ''
        for await (const c of req) s += c
        body = JSON.parse(s)
        res.end(
          JSON.stringify(
            protocol === 'chat'
              ? { choices: [{ message: { content: 'ok' } }] }
              : { output: [{ content: [{ type: 'output_text', text: 'ok' }] }] },
          ),
        )
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const addr = server.address() as any
      try {
        expect(
          await remote(
            {
              protocol,
              url: 'http://127.0.0.1:' + addr.port + '/v1',
              model: 'test',
              max: 900,
              timeout: 10,
            } as AIProfile,
            '',
            'hello',
            [],
            new AbortController().signal,
          ),
        ).toBe('ok')
        expect(url).toBe(protocol === 'chat' ? '/v1/chat/completions' : '/v1/responses')
        expect(count).toBe(1)
        expect(body.model).toBe('test')
      } finally {
        server.close()
      }
    })
})
