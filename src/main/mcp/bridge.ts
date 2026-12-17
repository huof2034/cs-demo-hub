import { createServer, createConnection } from 'node:net'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
const pipe =
  '\\\\.\\pipe\\csdh-stable-studio-' +
  createHash('sha256')
    .update(homedir() + (process.env.CS_DEMO_TEST_DATA || ''))
    .digest('hex')
    .slice(0, 20)
export function openBridge(tool: (name: string, args: unknown) => Promise<any>) {
  const server = createServer((s) => {
    s.on('error', () => {})
    s.setTimeout(180000, () => s.destroy())
    let line = ''
    s.setEncoding('utf8')
    s.on('data', async (b) => {
      line += b
      if (line.length > 180000) return s.destroy()
      if (!line.includes('\n')) return
      s.pause()
      try {
        const { name, args } = JSON.parse(line)
        s.end(JSON.stringify({ value: await tool(name, args) }))
      } catch {
        s.end(JSON.stringify({ error: '操作被拒绝或参数无效' }))
      }
    })
  })
  server.on('error', () => {})
  return server.listen(pipe)
}
export function request(name: string, args: unknown) {
  return new Promise<string>((ok, fail) => {
    const s = createConnection(pipe)
    let text = ''
    s.setEncoding('utf8')
    s.on('connect', () => s.write(JSON.stringify({ name, args }) + '\n'))
    s.on('data', (d) => {
      text += d
    })
    s.on('error', () => fail(Error('请先打开 CS Demo Hub')))
    s.on('end', () => {
      try {
        const r = JSON.parse(text)
        r.error ? fail(Error(r.error)) : ok(JSON.stringify(r.value))
      } catch {
        fail(Error('通信失败'))
      }
    })
  })
}
