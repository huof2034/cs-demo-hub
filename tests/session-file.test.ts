import { expect, it, describe } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { scriptPaths, stageScript } from '../src/main/studio/session-file'

const id = 'a'.repeat(32)
describe('HLAE script staging', () => {
  it('avoids non-ASCII launch paths but preserves spaces and candidate order', () => {
    const clean = 'D:/Steam Library/game/csgo'
    expect(
      scriptPaths(id, ['C:/Users/玩家/AppData/Local/Temp', 'D:/cs高光', 'D:/é', clean, clean, 'D:/Hub']),
    ).toEqual([join(clean, id + '.js'), join('D:/Hub', id + '.js')])
    expect(scriptPaths(id, ['D:/a;b', 'D:/a"b', 'D:/\n', 'D:/' + 'a'.repeat(210)])).toEqual([])
    expect(() => scriptPaths('../abc', ['D:/Hub'])).toThrow()
  })

  it('fails before launching if there is no usable path', async () => {
    await expect(stageScript(id, 'test', ['D:/测试'])).rejects.toThrow('英文短路径')
  })

  it('preserves Unicode in the contents, skips missing roots and never overwrites', async () => {
    const dir = await mkdtemp('session-test-')
    try {
      const file = await stageScript(id, '高光/测试', [join(dir, 'missing'), dir])
      expect(file).toBe(join(dir, id + '.js'))
      await expect(stageScript(id, 'second', [dir])).rejects.toMatchObject({ code: 'EEXIST' })
      expect(await readFile(file, 'utf8')).toBe('高光/测试')
    } finally {
      await rm(dir, { force: true, recursive: true })
    }
  })
})
