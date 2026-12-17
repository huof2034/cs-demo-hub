import { expect, it, vi } from 'vitest'
import { resolveCodexCli } from '../src/main/ai/codex-cli'

it('respects an explicit CLI path without running PowerShell', async () => {
  const lookup = vi.fn(async () => '')
  const file = 'D:\\My Tools\\codex.exe'
  expect(await resolveCodexCli({ Path: 'C:\\Missing;"D:\\My Tools"' }, lookup, async (x) => x === file)).toBe(
    file,
  )
  expect(lookup).not.toHaveBeenCalled()
})

it('finds the Store CLI from a launcher PATH and follows Store upgrades', async () => {
  const env = { PATH: 'C:\\Windows\\System32;C:\\Users\\user\\AppData\\Local\\Microsoft\\WindowsApps' }
  for (const version of ['26.1', '26.2']) {
    const root = 'D:\\Program Files\\WindowsApps\\OpenAI.Codex_' + version
    const expected = root + '\\app\\resources\\codex.exe'
    expect(
      await resolveCodexCli(
        env,
        async () => root,
        async (x) => x === expected,
      ),
    ).toBe(expected)
  }
})

it('does not look in the working directory when no CLI is installed', async () => {
  const exists = vi.fn(async () => true)
  await expect(resolveCodexCli({ PATH: ';.;..;relative' }, async () => '', exists)).rejects.toThrow(
    '未找到 Codex',
  )
  expect(exists).not.toHaveBeenCalled()
})

it('separates broken packages from package discovery failures', async () => {
  await expect(
    resolveCodexCli(
      {},
      async () => 'C:\\Apps\\Codex',
      async () => false,
    ),
  ).rejects.toThrow('内置 CLI')
  await expect(
    resolveCodexCli({}, async () => {
      throw Error('denied')
    }),
  ).rejects.toThrow('无法查询')
})
