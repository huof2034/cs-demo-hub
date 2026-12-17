import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { resolveCodexCli } from './codex-cli'
export async function codex(
  input?: { model: string; prompt: string; images: string[]; schema: object; effort?: string },
  signal?: AbortSignal,
) {
  const cwd = join(tmpdir(), 'csdh-director')
  await mkdir(cwd, { recursive: true })
  const env = { ...process.env }
  delete env.OPENAI_API_KEY
  delete env.CODEX_API_KEY
  const executable = await resolveCodexCli(env)
  if (signal?.aborted) throw Error('已取消模型任务')
  const proc = spawn(
    executable,
    [
      'app-server',
      '--stdio',
      '-c',
      'model_provider="openai"',
      '-c',
      'web_search="disabled"',
      '-c',
      'features.shell_tool=false',
      '-c',
      'features.multi_agent=false',
      '-c',
      'features.apps=false',
      '-c',
      'mcp_servers.cs-demo-hub.enabled=false',
    ],
    { cwd, env, windowsHide: true },
  )
  proc.stderr.resume()
  const rl = createInterface({ input: proc.stdout })
  let id = 0,
    answer = '',
    failure: Error | undefined
  const pending = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>()
  function post(msg: object) {
    proc.stdin.write(JSON.stringify(msg) + '\n')
  }
  function rpc(method: string, params: object = {}): Promise<any> {
    if (failure) return Promise.reject(failure)
    return new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject })
      post({ id, method, params })
    })
  }
  function abort(err: Error) {
    if (failure) return
    failure = err
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    proc.kill()
  }
  const onStop = () => abort(Error('已取消模型任务'))
  signal?.addEventListener('abort', onStop, { once: true })
  const timer = setTimeout(() => abort(Error('Codex 连接或生成超时')), input ? 155000 : 30000)
  proc.on('error', (error: NodeJS.ErrnoException) =>
    abort(Error('Codex CLI 启动失败（' + (error.code || '未知错误') + '），请检查安装与运行权限。')),
  )
  proc.stdin.on('error', () => abort(Error('Codex 管道已关闭')))
  proc.once('close', () => abort(Error('Codex 进程退出，请检查 CLI 版本及登录状态')))
  rl.on('line', (line) => {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.id !== undefined) {
      if (m.method)
        return post({ id: m.id, error: { code: -32601, message: 'Studio does not permit external tools' } })
      const p = pending.get(m.id)
      pending.delete(m.id)
      if (m.error) p?.reject(Error('Codex 请求失败 ' + String(m.error.message).slice(0, 180)))
      else p?.resolve(m.result)
    } else if (m.method === 'item/completed' && m.params.item?.type === 'agentMessage')
      answer = m.params.item.text
    else if (m.method === 'turn/completed') {
      const turn = m.params.turn
      if (turn.status !== 'completed') abort(Error('Codex 未完成本次请求，请检查额度和模型权限'))
      else pending.get(-1)?.resolve(answer)
    }
  })
  try {
    await rpc('initialize', {
      clientInfo: { name: 'csdh_studio', title: 'CS Demo Hub Studio', version: '2.1.0' },
    })
    post({ method: 'initialized' })
    const { account } = await rpc('account/read', { refreshToken: false })
    if (account?.type !== 'chatgpt') throw Error('需要使用 ChatGPT 登录 Codex，未调用付费 API')
    const models = (await rpc('model/list', { limit: 100 })).data.map((m: any) => ({
      id: m.model || m.id,
      default: m.isDefault,
      images: m.inputModalities?.includes('image'),
    }))
    const limits = (await rpc('account/rateLimits/read')).rateLimits
    if (!input) return { models, primary: limits?.primary, secondary: limits?.secondary }
    if (!limits?.primary || [limits?.primary, limits?.secondary].some((x) => x?.usedPercent >= 100))
      throw Error('订阅额度不足或暂时无法核实')
    const model =
      models.find((m: any) => m.id === input.model) || (!input.model && models.find((m: any) => m.default))
    if (!model || (input.images.length && !model.images)) throw Error('当前账号不支持该模型或图像输入')
    const { thread } = await rpc('thread/start', {
      model: model.id,
      modelProvider: 'openai',
      cwd,
      ephemeral: true,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      config: { web_search: 'disabled', mcp_servers: {}, 'features.shell_tool': false },
      baseInstructions:
        'Only return an edit decision JSON matching the schema. Use exclusively the submitted event data and images. Never use tools, files, memory, or external data.',
    })
    const result = new Promise<string>((resolve, reject) => pending.set(-1, { resolve, reject }))
    result.catch(() => {})
    await rpc('turn/start', {
      threadId: thread.id,
      input: [{ type: 'text', text: input.prompt }, ...input.images.map((url) => ({ type: 'image', url }))],
      effort: input.effort || 'low',
      outputSchema: input.schema,
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
    })
    return await result
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onStop)
    rl.close()
    proc.kill()
  }
}
